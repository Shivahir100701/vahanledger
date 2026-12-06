import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  accounts,
  auditLogs,
  companies,
  consignorsConsignees,
  customers,
  dieselEntries,
  drivers,
  formConfigs,
  freightRates,
  lrs,
  purchaseBillItems,
  purchaseBillPayments,
  purchaseBills,
  referenceMasters,
  suppliers,
  userCompanyRoles,
  users,
  vehicleExpenses,
  vehicles,
  voucherLines,
  vouchers,
  workflowConfigs,
} from './src/db/schema.ts';
import {
  ConflictError,
  createCompanyWithDefaults,
  getDashboardAnalytics,
  logAudit,
  normalizeCode,
  seedSampleTransportData,
} from './src/db/erp-repo.ts';
import { AuthRequest, requireAuth, requirePermission } from './src/middleware/auth.ts';
import { mastersRouter } from './src/server/routes-masters.ts';
import { opsRouter } from './src/server/routes-ops.ts';
import { accountingRouter } from './src/server/routes-accounting.ts';
import { formConfigRouter } from './src/server/routes-form-configs.ts';
import { devToolsRouter } from './src/server/routes-dev-tools.ts';
import { customModulesRouter } from './src/server/routes-custom-modules.ts';
import { runErpBusinessAssistant } from './src/server/ai-analyst.ts';
import { extractDocumentsWithOcr, GeminiUpstreamError, recordOcrMasterMapping } from './src/server/ai-ocr.ts';
import { ROLE_DEFINITIONS, RoleKey } from './src/shared/erp-types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'vahanledger-erp' });
});

// ==================== SESSION & MULTI-COMPANY CONTEXT ====================
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const memberships = user.isSuperAdmin
      ? (await db.select().from(companies).orderBy(asc(companies.id))).map((c) => ({
          company: c,
          role: 'company_owner' as RoleKey,
          permissions: ROLE_DEFINITIONS.company_owner.permissions,
        }))
      : (
          await db
            .select({
              company: companies,
              role: userCompanyRoles.role,
              permissions: userCompanyRoles.permissions,
            })
            .from(userCompanyRoles)
            .innerJoin(companies, eq(userCompanyRoles.companyId, companies.id))
            .where(
              and(
                eq(userCompanyRoles.userId, user.id),
                eq(userCompanyRoles.status, 'active')
              )
            )
            .orderBy(desc(userCompanyRoles.isDefault), asc(companies.id))
        ).map((m) => ({
          company: m.company,
          role: m.role as RoleKey,
          permissions: m.permissions,
        }));

    const workflow = await db
      .select()
      .from(workflowConfigs)
      .where(eq(workflowConfigs.companyId, req.companyId!))
      .orderBy(asc(workflowConfigs.stepOrder));

    res.json({
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        isSuperAdmin: user.isSuperAdmin,
        status: user.status,
      },
      activeCompany: req.activeCompany,
      activeRole: req.activeRole,
      permissions: req.permissions,
      companies: memberships,
      workflow,
    });
  } catch (error) {
    console.error('[API /me] Error:', error);
    res.status(500).json({ error: 'Failed to load user workspace context' });
  }
});

// ==================== COMPANIES (MULTI-TENANT SETUP) ====================
const companySchema = z.object({
  code: z.string().trim().min(2, 'Company code is required').max(24),
  name: z.string().trim().min(2, 'Company name is required').max(140),
  legalName: z.string().trim().min(2, 'Legal name is required').max(180),
  gstin: z.string().trim().max(20).optional().nullable(),
  pan: z.string().trim().max(15).optional().nullable(),
  address: z.string().trim().max(400).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  pincode: z.string().trim().max(12).optional().nullable(),
  phone: z.string().trim().max(24).optional().nullable(),
  email: z.string().trim().email().optional().or(z.literal('')).nullable(),
  lrPrefix: z.string().trim().min(1).max(16).default('LR'),
  lrNextNumber: z.coerce.number().int().min(1).default(1001),
  invoicePrefix: z.string().trim().min(1).max(24).default('INV'),
  invoiceNextNumber: z.coerce.number().int().min(1).default(1001),
  purchasePrefix: z.string().trim().min(1).max(24).default('PUR'),
  purchaseNextNumber: z.coerce.number().int().min(1).default(101),
  defaultGstRate: z.coerce.number().min(0).max(28).default(5),
  fastagCorporateId: z.string().trim().max(64).optional().nullable(),
  fastagWalletThreshold: z.coerce.number().min(0).default(50000),
  financialYear: z.string().trim().min(4).max(16).default('2026-27'),
  subscriptionPlan: z.enum(['starter', 'growth', 'enterprise', 'managed_backoffice']).default('enterprise'),
  operatingModel: z.enum(['self_managed', 'centralized_backoffice', 'super_erp_expert']).default('self_managed'),
});

app.post('/api/companies', requireAuth, async (req: AuthRequest, res) => {
  try {
    const data = companySchema.parse(req.body);
    const created = await createCompanyWithDefaults(data, req.dbUser!);
    res.status(201).json(created.company);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid company details' });
    }
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[API /companies POST] Error:', error);
    res.status(500).json({ error: 'Failed to create company' });
  }
});

app.put('/api/companies/:id', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id !== req.companyId) {
      return res.status(403).json({ error: 'You can only update your active company configuration.' });
    }
    const data = companySchema.partial().parse(req.body);
    const [updated] = await db
      .update(companies)
      .set({
        ...data,
        code: data.code ? normalizeCode(data.code) : undefined,
        gstin: data.gstin !== undefined ? (data.gstin ? normalizeCode(data.gstin) : null) : undefined,
        pan: data.pan !== undefined ? (data.pan ? normalizeCode(data.pan) : null) : undefined,
        defaultGstRate:
          data.defaultGstRate !== undefined ? data.defaultGstRate.toFixed(2) : undefined,
        fastagWalletThreshold:
          data.fastagWalletThreshold !== undefined
            ? data.fastagWalletThreshold.toFixed(2)
            : undefined,
        updatedAt: new Date(),
      })
      .where(eq(companies.id, id))
      .returning();

    await logAudit({
      companyId: id,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'company',
      entityId: id,
      summary: `Updated company profile and numbering settings for "${updated.name}"`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Validation failed' });
    }
    console.error('[API /companies PUT] Error:', error);
    res.status(500).json({ error: 'Failed to update company' });
  }
});

app.post('/api/companies/seed-sample', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const result = await seedSampleTransportData(req.companyId!, {
      id: req.dbUser!.id,
      email: req.dbUser!.email,
    });
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof ConflictError) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[API /companies/seed-sample] Error:', error);
    res.status(500).json({ error: 'Failed to initialize sample fleet dataset' });
  }
});

// ==================== COMPANY JSON BACKUP & RECOVERY (TENANT-ISOLATED) ====================
app.get('/api/companies/backup/export', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [
      compRows,
      wfRows,
      custRows,
      ccRows,
      supRows,
      vehRows,
      drvRows,
      refRows,
      rateRows,
      lrRows,
      dslRows,
      expRows,
      acctRows,
      vchRows,
      vlineRows,
      pbRows,
      pbItemRows,
      pbPayRows,
      fcRows,
    ] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, cid)).limit(1),
      db.select().from(workflowConfigs).where(eq(workflowConfigs.companyId, cid)),
      db.select().from(customers).where(eq(customers.companyId, cid)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)),
      db.select().from(suppliers).where(eq(suppliers.companyId, cid)),
      db.select().from(vehicles).where(eq(vehicles.companyId, cid)),
      db.select().from(drivers).where(eq(drivers.companyId, cid)),
      db.select().from(referenceMasters).where(eq(referenceMasters.companyId, cid)),
      db.select().from(freightRates).where(eq(freightRates.companyId, cid)),
      db.select().from(lrs).where(eq(lrs.companyId, cid)),
      db.select().from(dieselEntries).where(eq(dieselEntries.companyId, cid)),
      db.select().from(vehicleExpenses).where(eq(vehicleExpenses.companyId, cid)),
      db.select().from(accounts).where(eq(accounts.companyId, cid)),
      db.select().from(vouchers).where(eq(vouchers.companyId, cid)),
      db.select().from(voucherLines).where(eq(voucherLines.companyId, cid)),
      db.select().from(purchaseBills).where(eq(purchaseBills.companyId, cid)),
      db.select().from(purchaseBillItems).where(eq(purchaseBillItems.companyId, cid)),
      db.select().from(purchaseBillPayments).where(eq(purchaseBillPayments.companyId, cid)),
      db.select().from(formConfigs).where(eq(formConfigs.companyId, cid)),
    ]);

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'EXPORT',
      entityType: 'company_backup',
      entityId: cid,
      summary: `Exported isolated JSON database backup for "${req.activeCompany!.name}"`,
    });

    res.json({
      format: 'vahanledger-erp-backup-v1',
      exportedAt: new Date().toISOString(),
      company: compRows[0] || null,
      workflowConfigs: wfRows,
      customers: custRows,
      consignorsConsignees: ccRows,
      suppliers: supRows,
      vehicles: vehRows,
      drivers: drvRows,
      referenceMasters: refRows,
      freightRates: rateRows,
      lrs: lrRows,
      dieselEntries: dslRows,
      vehicleExpenses: expRows,
      accounts: acctRows,
      vouchers: vchRows,
      voucherLines: vlineRows,
      purchaseBills: pbRows,
      purchaseBillItems: pbItemRows,
      purchaseBillPayments: pbPayRows,
      formConfigs: fcRows,
    });
  } catch (error) {
    console.error('[API /companies/backup/export] Error:', error);
    res.status(500).json({ error: 'Failed to generate company backup' });
  }
});

app.post('/api/companies/backup/restore', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const backupSchema = z.object({
      format: z.string().optional(),
      company: z
        .object({
          name: z.string().optional(),
          legalName: z.string().optional(),
          gstin: z.string().nullable().optional(),
          pan: z.string().nullable().optional(),
          address: z.string().nullable().optional(),
          city: z.string().nullable().optional(),
          state: z.string().nullable().optional(),
          pincode: z.string().nullable().optional(),
          phone: z.string().nullable().optional(),
          email: z.string().nullable().optional(),
          lrPrefix: z.string().optional(),
          invoicePrefix: z.string().optional(),
          purchasePrefix: z.string().optional(),
          financialYear: z.string().optional(),
          fastagCorporateId: z.string().nullable().optional(),
        })
        .optional(),
      accounts: z
        .array(
          z.object({
            code: z.string().min(1),
            accountName: z.string().min(1),
            accountGroup: z.string().min(1),
            subType: z.string().optional(),
            openingBalance: z.union([z.string(), z.number()]).optional(),
            openingSide: z.string().optional(),
          })
        )
        .optional(),
      referenceMasters: z
        .array(
          z.object({
            masterType: z.string().min(1),
            name: z.string().min(1),
            code: z.string().nullable().optional(),
            meta: z.record(z.string(), z.unknown()).optional(),
          })
        )
        .optional(),
    });

    const parsed = backupSchema.parse(req.body);
    let restoredAccounts = 0;
    let restoredRefs = 0;

    await db.transaction(async (tx) => {
      if (parsed.company) {
        await tx
          .update(companies)
          .set({
            name: parsed.company.name || undefined,
            legalName: parsed.company.legalName || undefined,
            gstin: parsed.company.gstin ?? undefined,
            pan: parsed.company.pan ?? undefined,
            address: parsed.company.address ?? undefined,
            city: parsed.company.city ?? undefined,
            state: parsed.company.state ?? undefined,
            pincode: parsed.company.pincode ?? undefined,
            phone: parsed.company.phone ?? undefined,
            email: parsed.company.email ?? undefined,
            lrPrefix: parsed.company.lrPrefix || undefined,
            invoicePrefix: parsed.company.invoicePrefix || undefined,
            purchasePrefix: parsed.company.purchasePrefix || undefined,
            financialYear: parsed.company.financialYear || undefined,
            fastagCorporateId: parsed.company.fastagCorporateId ?? undefined,
            updatedAt: new Date(),
          })
          .where(eq(companies.id, cid));
      }

      if (parsed.accounts && parsed.accounts.length > 0) {
        for (const a of parsed.accounts.slice(0, 200)) {
          const inserted = await tx
            .insert(accounts)
            .values({
              companyId: cid,
              code: a.code.trim().toUpperCase(),
              accountName: a.accountName.trim(),
              accountGroup: a.accountGroup,
              subType: a.subType || 'General',
              openingBalance: Number(a.openingBalance || 0).toFixed(2),
              openingSide: a.openingSide === 'Cr' ? 'Cr' : 'Dr',
              isSystem: false,
            })
            .onConflictDoNothing()
            .returning({ id: accounts.id });
          if (inserted.length > 0) restoredAccounts++;
        }
      }

      if (parsed.referenceMasters && parsed.referenceMasters.length > 0) {
        const existingRefs = await tx
          .select({ masterType: referenceMasters.masterType, name: referenceMasters.name })
          .from(referenceMasters)
          .where(eq(referenceMasters.companyId, cid));
        const refSet = new Set(existingRefs.map((r) => `${r.masterType}::${r.name.toLowerCase()}`));

        for (const r of parsed.referenceMasters.slice(0, 300)) {
          const key = `${r.masterType}::${r.name.trim().toLowerCase()}`;
          if (!refSet.has(key)) {
            await tx.insert(referenceMasters).values({
              companyId: cid,
              masterType: r.masterType,
              name: r.name.trim(),
              code: r.code || null,
              meta: r.meta || {},
              status: 'active',
            });
            refSet.add(key);
            restoredRefs++;
          }
        }
      }
    });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'RESTORE',
      entityType: 'company_backup',
      entityId: cid,
      summary: `Restored company backup snapshot (${restoredAccounts} new ledgers, ${restoredRefs} new reference masters)`,
    });

    res.json({ ok: true, restoredAccounts, restoredRefs });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid backup JSON file format.' });
    }
    console.error('[API /companies/backup/restore] Error:', error);
    res.status(500).json({ error: 'Failed to restore company backup' });
  }
});

// ==================== WORKFLOW CONFIGURATION ====================
app.put('/api/workflow/:id', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid workflow step ID' });
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      requiresApproval: z.boolean().optional(),
    });
    const data = schema.parse(req.body);

    const [updated] = await db
      .update(workflowConfigs)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(workflowConfigs.id, id), eq(workflowConfigs.companyId, req.companyId!)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Workflow step not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'workflow_config',
      entityId: updated.id,
      summary: `Updated workflow step "${updated.stepName}" (enabled=${updated.isEnabled}, approval=${updated.requiresApproval})`,
    });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update workflow configuration' });
  }
});

// ==================== USER MANAGEMENT & RBAC ====================
app.get('/api/users', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        assignmentId: userCompanyRoles.id,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        isSuperAdmin: users.isSuperAdmin,
        userStatus: users.status,
        lastLoginAt: users.lastLoginAt,
        role: userCompanyRoles.role,
        permissions: userCompanyRoles.permissions,
        assignmentStatus: userCompanyRoles.status,
      })
      .from(userCompanyRoles)
      .innerJoin(users, eq(userCompanyRoles.userId, users.id))
      .where(eq(userCompanyRoles.companyId, req.companyId!))
      .orderBy(asc(users.fullName));
    res.json(rows);
  } catch (error) {
    console.error('[API /users GET] Error:', error);
    res.status(500).json({ error: 'Failed to load company team members' });
  }
});

app.post('/api/users/invite', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      email: z.string().trim().email('Valid email is required'),
      fullName: z.string().trim().min(2, 'Full name is required').max(120),
      phone: z.string().trim().max(20).optional().nullable(),
      role: z.enum([
        'company_owner',
        'super_erp_expert',
        'central_billing_specialist',
        'dispatcher',
        'accountant',
        'fleet_manager',
        'viewer',
      ]),
    });
    const data = schema.parse(req.body);
    const emailLower = data.email.toLowerCase();

    let [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (!targetUser) {
      [targetUser] = await db
        .insert(users)
        .values({
          uid: `invited:${emailLower}`,
          email: emailLower,
          fullName: data.fullName,
          phone: data.phone || null,
          isSuperAdmin: false,
          status: 'active',
        })
        .returning();
    }

    const perms = ROLE_DEFINITIONS[data.role].permissions;
    const [assignment] = await db
      .insert(userCompanyRoles)
      .values({
        userId: targetUser.id,
        companyId: req.companyId!,
        role: data.role,
        permissions: perms,
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [userCompanyRoles.userId, userCompanyRoles.companyId],
        set: { role: data.role, permissions: perms, status: 'active' },
      })
      .returning();

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'ROLE_CHANGE',
      entityType: 'user_role',
      entityId: assignment.id,
      summary: `Assigned ${ROLE_DEFINITIONS[data.role].label} role to ${emailLower}`,
    });

    res.status(201).json({ user: targetUser, assignment });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid user details' });
    }
    console.error('[API /users/invite] Error:', error);
    res.status(500).json({ error: 'Failed to add team member' });
  }
});

app.put('/api/users/:assignmentId/role', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    if (!Number.isInteger(assignmentId)) return res.status(400).json({ error: 'Invalid ID' });
    const schema = z.object({
      role: z.enum([
        'company_owner',
        'super_erp_expert',
        'central_billing_specialist',
        'dispatcher',
        'accountant',
        'fleet_manager',
        'viewer',
      ]),
      status: z.enum(['active', 'inactive']).default('active'),
    });
    const data = schema.parse(req.body);
    const perms = ROLE_DEFINITIONS[data.role].permissions;

    const [updated] = await db
      .update(userCompanyRoles)
      .set({ role: data.role, permissions: perms, status: data.status })
      .where(
        and(
          eq(userCompanyRoles.id, assignmentId),
          eq(userCompanyRoles.companyId, req.companyId!)
        )
      )
      .returning();

    if (!updated) return res.status(404).json({ error: 'Team role assignment not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'ROLE_CHANGE',
      entityType: 'user_role',
      entityId: updated.id,
      summary: `Updated role assignment #${updated.id} to ${data.role} (${data.status})`,
    });

    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// ==================== DASHBOARD & AI BUSINESS ASSISTANT ====================
app.get('/api/dashboard', requireAuth, requirePermission('dashboard.view'), async (req: AuthRequest, res) => {
  try {
    const analytics = await getDashboardAnalytics(req.companyId!);
    res.json(analytics);
  } catch (error) {
    console.error('[API /dashboard] Error:', error);
    res.status(500).json({ error: 'Failed to load dashboard metrics' });
  }
});

app.post('/api/ai/assistant', requireAuth, requirePermission('ai.use'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      question: z.string().trim().min(3, 'Enter a business question').max(500),
    });
    const { question } = schema.parse(req.body);
    const snapshot = await getDashboardAnalytics(req.companyId!);
    const result = await runErpBusinessAssistant({
      companyName: req.activeCompany!.name,
      question,
      erpSnapshot: snapshot,
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'AI_QUERY',
      entityType: 'ai_assistant',
      summary: `AI Business Analyst query: "${question.slice(0, 120)}"`,
    });

    res.json(result);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message });
    }
    console.error('[API /ai/assistant] Error:', error);
    res.status(500).json({
      error: error?.message || 'AI Business Assistant could not process this query.',
    });
  }
});

const OCR_ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

app.post('/api/ai/ocr', requireAuth, requirePermission('ai.use'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      module: z.enum([
        'lr',
        'purchase_bill',
        'diesel',
        'expense',
        'vehicle',
        'driver',
        'customer',
        'supplier',
      ]),
      files: z
        .array(
          z.object({
            fileName: z.string().trim().min(1).max(180),
            mimeType: z.string().trim().min(3).max(80),
            dataBase64: z.string().min(16),
          })
        )
        .min(1, 'Upload at least one image or PDF document')
        .max(8, 'You can scan up to 8 documents in a single batch'),
    });

    const data = schema.parse(req.body);
    for (const f of data.files) {
      if (!OCR_ALLOWED_MIME.has(f.mimeType)) {
        return res.status(400).json({
          error: `Unsupported file type "${f.mimeType}" for ${f.fileName}. Use PNG, JPEG, WebP, or PDF.`,
        });
      }
      const clean = f.dataBase64.includes(',') ? f.dataBase64.split(',')[1] : f.dataBase64;
      const bytes = Math.floor((clean.length * 3) / 4);
      if (bytes > 4 * 1024 * 1024) {
        return res.status(400).json({
          error: `File "${f.fileName}" exceeds the 4 MB per-file OCR limit.`,
        });
      }
    }

    const result = await extractDocumentsWithOcr({
      companyId: req.companyId!,
      companyName: req.activeCompany!.name,
      module: data.module,
      files: data.files,
    });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'AI_OCR',
      entityType: `ocr_${data.module}`,
      summary: `AI OCR (${result.model}) scanned ${result.filesProcessed} file(s) for ${data.module}, extracted ${result.records.length} record(s)`,
    });

    res.json(result);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid OCR request' });
    }
    if (error instanceof GeminiUpstreamError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[API /ai/ocr] Error:', error);
    res.status(500).json({
      error: error?.message || 'AI OCR extraction failed. Please try again with clearer images.',
    });
  }
});

app.post('/api/ai/ocr/learn-mapping', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      mappings: z
        .array(
          z.object({
            masterType: z.string().trim().min(1).max(40),
            rawText: z.string().trim().min(2).max(200),
            masterId: z.coerce.number().int().positive().optional().nullable(),
            masterLabel: z.string().trim().min(1).max(200),
          })
        )
        .min(1)
        .max(20),
    });
    const data = schema.parse(req.body);
    for (const m of data.mappings) {
      await recordOcrMasterMapping({
        companyId: req.companyId!,
        masterType: m.masterType,
        rawText: m.rawText,
        masterId: m.masterId ?? null,
        masterLabel: m.masterLabel,
      });
    }
    res.json({ ok: true, learned: data.mappings.length });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid OCR mapping payload' });
    }
    console.error('[API /ai/ocr/learn-mapping] Error:', error);
    res.status(500).json({ error: 'Failed to save OCR mapping memory' });
  }
});

// ==================== GLOBAL ERP SEARCH ====================
app.get('/api/search', requireAuth, async (req: AuthRequest, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      return res.json({ customers: [], vehicles: [], drivers: [], suppliers: [], lrs: [] });
    }
    const pattern = `%${q}%`;
    const cid = req.companyId!;

    const [cRows, vRows, dRows, sRows, lrRows] = await Promise.all([
      db
        .select({ id: customers.id, title: customers.customerName, subtitle: customers.gstin, extra: customers.mobile })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, cid),
            or(ilike(customers.customerName, pattern), ilike(customers.companyName, pattern), ilike(customers.gstin, pattern), ilike(customers.mobile, pattern))
          )
        )
        .limit(6),
      db
        .select({ id: vehicles.id, title: vehicles.registrationNumber, subtitle: vehicles.vehicleType, extra: vehicles.status })
        .from(vehicles)
        .where(
          and(
            eq(vehicles.companyId, cid),
            or(ilike(vehicles.registrationNumber, pattern), ilike(vehicles.ownerName, pattern), ilike(vehicles.fastagId, pattern))
          )
        )
        .limit(6),
      db
        .select({ id: drivers.id, title: drivers.fullName, subtitle: drivers.fatherName, extra: drivers.licenceNumber })
        .from(drivers)
        .where(
          and(
            eq(drivers.companyId, cid),
            or(ilike(drivers.fullName, pattern), ilike(drivers.fatherName, pattern), ilike(drivers.mobile, pattern), ilike(drivers.licenceNumber, pattern))
          )
        )
        .limit(6),
      db
        .select({ id: suppliers.id, title: suppliers.supplierName, subtitle: suppliers.supplierType, extra: suppliers.mobile })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.companyId, cid),
            or(ilike(suppliers.supplierName, pattern), ilike(suppliers.gstin, pattern), ilike(suppliers.mobile, pattern))
          )
        )
        .limit(5),
      db
        .select({ id: lrs.id, title: lrs.lrNumber, subtitle: lrs.loadingStation, extra: lrs.destinationStation })
        .from(lrs)
        .where(
          and(
            eq(lrs.companyId, cid),
            or(ilike(lrs.lrNumber, pattern), ilike(lrs.productName, pattern), ilike(lrs.poNumber, pattern))
          )
        )
        .limit(6),
    ]);

    res.json({ customers: cRows, vehicles: vRows, drivers: dRows, suppliers: sRows, lrs: lrRows });
  } catch (error) {
    console.error('[API /search] Error:', error);
    res.status(500).json({ error: 'Global search failed' });
  }
});

// ==================== AUDIT LOGS ====================
app.get('/api/audit-logs', requireAuth, requirePermission('audit.view'), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.companyId, req.companyId!))
      .orderBy(desc(auditLogs.createdAt))
      .limit(150);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to load audit logs' });
  }
});

// Mount modular domain routers
app.use('/api/masters', requireAuth, mastersRouter);
app.use('/api/operations', requireAuth, opsRouter);
app.use('/api/accounting', requireAuth, accountingRouter);
app.use('/api/form-configs', requireAuth, formConfigRouter);
app.use('/api/dev-tools', requireAuth, devToolsRouter);
app.use('/api/custom-modules', requireAuth, customModulesRouter);

// API 404 fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Serve frontend via Vite middleware (dev) or built dist/ (prod)
async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VahanLedger Transport ERP running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
