import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, isTransientDbError, withDbRetry } from './src/db/index.ts';
import {
  accounts,
  approvalRequests,
  approvalRules,
  auditLogs,
  automationRules,
  bpclTransactions,
  builtinModuleCustomDrafts,
  builtinModuleCustomVersions,
  companies,
  consignorsConsignees,
  customModuleChildRows,
  customModuleChildTables,
  customModuleFields,
  customModulePermissions,
  customModuleRecords,
  customModules,
  customers,
  dieselEntries,
  driverSalarySettlementLines,
  driverSalarySettlements,
  driverVehicleAssignments,
  drivers,
  fastagTransactions,
  formConfigs,
  freightBillItems,
  freightBills,
  freightRates,
  gpsDailyRollups,
  gpsPositions,
  integrationConfigs,
  lrs,
  orderVehiclePlans,
  ownerStatementTrips,
  ownerStatements,
  partyOrders,
  purchaseBillItems,
  purchaseBillPayments,
  purchaseBills,
  referenceMasters,
  savedReports,
  shortageToleranceRules,
  stationDriverAdvances,
  suppliers,
  tripAnomalies,
  userCompanyRoles,
  users,
  vehicleDocuments,
  vehicleExpenses,
  vehicleOwnerDetails,
  vehicleOwners,
  vehicleSalaryRates,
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
import { ordersRouter } from './src/server/routes-orders.ts';
import { accountingRouter } from './src/server/routes-accounting.ts';
import { financeExtensionRouter, mastersExtensionRouter } from './src/server/routes-new-modules.ts';
import { formConfigRouter } from './src/server/routes-form-configs.ts';
import { devToolsRouter } from './src/server/routes-dev-tools.ts';
import { customModulesRouter } from './src/server/routes-custom-modules.ts';
import {
  approvalsRouter,
  automationsRouter,
  notificationsRouter,
} from './src/server/routes-approvals-automations.ts';
import { reportsRouter } from './src/server/routes-reports.ts';
import { legacySqlImportRouter } from './src/server/routes-legacy-import.ts';
import { routeIntelRouter } from './src/server/routes-route-intel.ts';
import { vehicleDocsRouter } from './src/server/routes-vehicle-docs.ts';
import { vehicleLoansRouter } from './src/server/routes-vehicle-loans.ts';
import { osmRoutingRouter } from './src/server/routes-osm-routing.ts';
import { integrationsRouter } from './src/server/routes-integrations.ts';
import { reconciliationRouter } from './src/server/routes-reconciliation.ts';
import { startGpsPollingScheduler } from './src/server/connectors/gps-connector.ts';
import { logger } from './src/server/logger.ts';
import {
  runAutoDebitCatchupForCompany,
  startVehicleLoanAutoDebitScheduler,
} from './src/server/vehicle-loan-engine.ts';
import { runErpBusinessAssistant } from './src/server/ai-analyst.ts';
import { extractDocumentsWithOcr, GeminiUpstreamError, recordOcrMasterMapping } from './src/server/ai-ocr.ts';
import { ROLE_DEFINITIONS, RoleKey } from './src/shared/erp-types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(
  '/api/companies/legacy-sql-import',
  express.json({ limit: '60mb' }),
  requireAuth,
  requirePermission('company.manage'),
  legacySqlImportRouter
);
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
      ? (await withDbRetry(() => db.select().from(companies).orderBy(asc(companies.id)))).map(
          (c) => ({
            company: c,
            role: 'company_owner' as RoleKey,
            permissions: ROLE_DEFINITIONS.company_owner.permissions,
          })
        )
      : (
          await withDbRetry(() =>
            db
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
          )
        ).map((m) => ({
          company: m.company,
          role: m.role as RoleKey,
          permissions: m.permissions,
        }));

    const workflow = await withDbRetry(() =>
      db
        .select()
        .from(workflowConfigs)
        .where(eq(workflowConfigs.companyId, req.companyId!))
        .orderBy(asc(workflowConfigs.stepOrder))
    );

    // Trigger safe idempotent auto-debit EMI catch-up on login/session load
    if (req.companyId) {
      void runAutoDebitCatchupForCompany(req.companyId, {
        userId: user.id,
        userEmail: user.email,
      }).catch((err) => {
        console.error('[API /me] Auto-debit EMI catch-up error:', err);
      });
    }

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
    const status = isTransientDbError(error) ? 503 : 500;
    res.status(status).json({
      error:
        status === 503
          ? 'Database connection is waking up. Please retry in a moment.'
          : 'Failed to load user workspace context',
    });
  }
});

// ==================== COMPANIES (MULTI-TENANT SETUP) ====================
const brandingImageSchema = z
  .string()
  .max(3_000_000, 'Branding image exceeds 2 MB limit')
  .refine(
    (val) =>
      val === '' ||
      /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(val) ||
      /^https:\/\/[^\s"'<>]+$/.test(val),
    'Branding image must be a PNG, JPEG, WebP, GIF, or HTTPS URL'
  )
  .optional()
  .nullable();

const brandingAssetsSchema = z
  .object({
    logoUrl: brandingImageSchema,
    letterheadHeaderUrl: brandingImageSchema,
    letterheadLrUrl: brandingImageSchema,
    letterheadFooterUrl: brandingImageSchema,
    signatureUrl: brandingImageSchema,
    signatureLrUrl: brandingImageSchema,
    watermarkUrl: brandingImageSchema,
    bankName: z.string().trim().max(120).optional().nullable(),
    bankAccountNo: z.string().trim().max(48).optional().nullable(),
    bankIfsc: z.string().trim().max(20).optional().nullable(),
    bankBranch: z.string().trim().max(120).optional().nullable(),
  })
  .optional();

function sanitizeBrandingAssets(raw: Record<string, unknown> | undefined | null): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, string> = {};
  const allowedKeys = [
    'logoUrl',
    'letterheadHeaderUrl',
    'letterheadLrUrl',
    'letterheadFooterUrl',
    'signatureUrl',
    'signatureLrUrl',
    'watermarkUrl',
    'bankName',
    'bankAccountNo',
    'bankIfsc',
    'bankBranch',
  ];
  for (const key of allowedKeys) {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      clean[key] = val.trim();
    }
  }
  return clean;
}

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
  defaultGstRate: z.coerce.number().min(0).max(28).default(18),
  marketTdsRate: z.coerce.number().min(0).max(20).default(2),
  driverBhathaRate: z.coerce.number().min(0).max(10000).default(400),
  billingCycleDays: z.array(z.coerce.number().int().min(1).max(31)).min(1).max(10).optional(),
  remainingSalaryAdjustmentMode: z
    .enum(['vehicle_monthly_pnl', 'adjust_by_average', 'adjust_by_lr_receive_date'])
    .optional(),
  businessRules: z.record(z.string(), z.unknown()).optional(),
  fastagCorporateId: z.string().trim().max(64).optional().nullable(),
  fastagWalletThreshold: z.coerce.number().min(0).default(50000),
  financialYear: z.string().trim().min(4).max(16).default('2026-27'),
  subscriptionPlan: z.enum(['starter', 'growth', 'enterprise', 'managed_backoffice']).default('enterprise'),
  operatingModel: z.enum(['self_managed', 'centralized_backoffice', 'super_erp_expert']).default('self_managed'),
  brandingAssets: brandingAssetsSchema,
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
    const { brandingAssets, ...rest } = data;
    const [updated] = await db
      .update(companies)
      .set({
        ...rest,
        code: rest.code ? normalizeCode(rest.code) : undefined,
        gstin: rest.gstin !== undefined ? (rest.gstin ? normalizeCode(rest.gstin) : null) : undefined,
        pan: rest.pan !== undefined ? (rest.pan ? normalizeCode(rest.pan) : null) : undefined,
        defaultGstRate:
          rest.defaultGstRate !== undefined ? rest.defaultGstRate.toFixed(2) : undefined,
        marketTdsRate:
          rest.marketTdsRate !== undefined ? rest.marketTdsRate.toFixed(2) : undefined,
        driverBhathaRate:
          rest.driverBhathaRate !== undefined ? rest.driverBhathaRate.toFixed(2) : undefined,
        billingCycleDays: rest.billingCycleDays,
        remainingSalaryAdjustmentMode: rest.remainingSalaryAdjustmentMode,
        businessRules: rest.businessRules,
        fastagWalletThreshold:
          rest.fastagWalletThreshold !== undefined
            ? rest.fastagWalletThreshold.toFixed(2)
            : undefined,
        brandingAssets:
          brandingAssets !== undefined ? sanitizeBrandingAssets(brandingAssets) : undefined,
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
      summary: `Updated company profile, numbering, and branding settings for "${updated.name}"`,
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

app.put('/api/companies/:id/branding', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id !== req.companyId) {
      return res.status(403).json({ error: 'You can only update branding for your active company.' });
    }
    const parsed = brandingAssetsSchema.parse(req.body?.brandingAssets ?? req.body);
    const sanitized = sanitizeBrandingAssets(parsed);

    const [updated] = await db
      .update(companies)
      .set({
        brandingAssets: sanitized,
        updatedAt: new Date(),
      })
      .where(eq(companies.id, id))
      .returning({ id: companies.id, name: companies.name, brandingAssets: companies.brandingAssets });

    if (!updated) return res.status(404).json({ error: 'Company not found' });

    await logAudit({
      companyId: id,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'company_branding',
      entityId: id,
      summary: `Saved company branding assets (${Object.keys(sanitized).length} fields) to cloud database for "${updated.name}"`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid branding asset payload' });
    }
    console.error('[API /companies/:id/branding PUT] Error:', error);
    res.status(500).json({ error: 'Failed to save company branding assets' });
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

// ==================== COMPANY JSON BACKUP & RECOVERY v2 (TENANT-ISOLATED) ====================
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
      vehOwnerRows,
      vehOwnerDetailRows,
      vehDocRows,
      drvRows,
      drvAssignRows,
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
      builtinDraftRows,
      builtinVerRows,
      cmRows,
      cmFieldRows,
      cmChildTableRows,
      cmRecordRows,
      cmChildRowRows,
      cmPermRows,
      apprRuleRows,
      apprReqRows,
      autoRuleRows,
      savedRepRows,
      stationAdvRows,
    ] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, cid)).limit(1),
      db.select().from(workflowConfigs).where(eq(workflowConfigs.companyId, cid)),
      db.select().from(customers).where(eq(customers.companyId, cid)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)),
      db.select().from(suppliers).where(eq(suppliers.companyId, cid)),
      db.select().from(vehicles).where(eq(vehicles.companyId, cid)),
      db.select().from(vehicleOwners).where(eq(vehicleOwners.companyId, cid)),
      db.select().from(vehicleOwnerDetails).where(eq(vehicleOwnerDetails.companyId, cid)),
      db.select().from(vehicleDocuments).where(eq(vehicleDocuments.companyId, cid)),
      db.select().from(drivers).where(eq(drivers.companyId, cid)),
      db.select().from(driverVehicleAssignments).where(eq(driverVehicleAssignments.companyId, cid)),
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
      db.select().from(builtinModuleCustomDrafts).where(eq(builtinModuleCustomDrafts.companyId, cid)),
      db.select().from(builtinModuleCustomVersions).where(eq(builtinModuleCustomVersions.companyId, cid)),
      db.select().from(customModules).where(eq(customModules.companyId, cid)),
      db.select().from(customModuleFields).where(eq(customModuleFields.companyId, cid)),
      db.select().from(customModuleChildTables).where(eq(customModuleChildTables.companyId, cid)),
      db.select().from(customModuleRecords).where(eq(customModuleRecords.companyId, cid)),
      db.select().from(customModuleChildRows).where(eq(customModuleChildRows.companyId, cid)),
      db.select().from(customModulePermissions).where(eq(customModulePermissions.companyId, cid)),
      db.select().from(approvalRules).where(eq(approvalRules.companyId, cid)),
      db.select().from(approvalRequests).where(eq(approvalRequests.companyId, cid)),
      db.select().from(automationRules).where(eq(automationRules.companyId, cid)),
      db.select().from(savedReports).where(eq(savedReports.companyId, cid)),
      db.select().from(stationDriverAdvances).where(eq(stationDriverAdvances.companyId, cid)),
    ]);

    const companyRow = compRows[0] || null;

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'EXPORT',
      entityType: 'company_backup',
      entityId: cid,
      summary: `Exported complete v2 JSON backup for "${req.activeCompany!.name}" (${cmRows.length} custom modules, ${cmRecordRows.length} custom records, ${apprRuleRows.length} approval rules, ${autoRuleRows.length} automation rules, ${savedRepRows.length} reports)`,
    });

    res.json({
      format: 'vahanledger-erp-backup-v2',
      exportedAt: new Date().toISOString(),
      company: companyRow,
      brandingAssets: (companyRow?.brandingAssets as Record<string, unknown>) || {},
      workflowConfigs: wfRows,
      customers: custRows,
      consignorsConsignees: ccRows,
      suppliers: supRows,
      vehicles: vehRows,
      vehicleOwners: vehOwnerRows,
      vehicleOwnerDetails: vehOwnerDetailRows,
      vehicleDocuments: vehDocRows,
      drivers: drvRows,
      driverVehicleAssignments: drvAssignRows,
      referenceMasters: refRows,
      freightRates: rateRows,
      stationDriverAdvances: stationAdvRows,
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
      builtinModuleCustomDrafts: builtinDraftRows,
      builtinModuleCustomVersions: builtinVerRows,
      customModules: cmRows,
      customModuleFields: cmFieldRows,
      customModuleChildTables: cmChildTableRows,
      customModuleRecords: cmRecordRows,
      customModuleChildRows: cmChildRowRows,
      customModulePermissions: cmPermRows,
      approvalRules: apprRuleRows,
      approvalRequests: apprReqRows,
      automationRules: autoRuleRows,
      savedReports: savedRepRows,
      freightBills: await db.select().from(freightBills).where(eq(freightBills.companyId, cid)),
      freightBillItems: await db.select().from(freightBillItems).where(eq(freightBillItems.companyId, cid)),
      shortageToleranceRules: await db.select().from(shortageToleranceRules).where(eq(shortageToleranceRules.companyId, cid)),
      vehicleSalaryRates: await db.select().from(vehicleSalaryRates).where(eq(vehicleSalaryRates.companyId, cid)),
      driverSalarySettlements: await db.select().from(driverSalarySettlements).where(eq(driverSalarySettlements.companyId, cid)),
      driverSalarySettlementLines: await db.select().from(driverSalarySettlementLines).where(eq(driverSalarySettlementLines.companyId, cid)),
      ownerStatements: await db.select().from(ownerStatements).where(eq(ownerStatements.companyId, cid)),
      ownerStatementTrips: await db.select().from(ownerStatementTrips).where(eq(ownerStatementTrips.companyId, cid)),
      partyOrders: await db.select().from(partyOrders).where(eq(partyOrders.companyId, cid)),
      orderVehiclePlans: await db.select().from(orderVehiclePlans).where(eq(orderVehiclePlans.companyId, cid)),
      integrationConfigs: await db
        .select({
          providerType: integrationConfigs.providerType,
          providerLabel: integrationConfigs.providerLabel,
          mode: integrationConfigs.mode,
          enabled: integrationConfigs.enabled,
          pollingIntervalSec: integrationConfigs.pollingIntervalSec,
          configMeta: integrationConfigs.configMeta,
        })
        .from(integrationConfigs)
        .where(eq(integrationConfigs.companyId, cid)),
      gpsDailyRollups: await db.select().from(gpsDailyRollups).where(eq(gpsDailyRollups.companyId, cid)),
      gpsPositions: await db
        .select()
        .from(gpsPositions)
        .where(eq(gpsPositions.companyId, cid))
        .orderBy(desc(gpsPositions.recordedAt))
        .limit(5000),
      fastagTransactions: await db.select().from(fastagTransactions).where(eq(fastagTransactions.companyId, cid)),
      bpclTransactions: await db.select().from(bpclTransactions).where(eq(bpclTransactions.companyId, cid)),
      tripAnomalies: await db.select().from(tripAnomalies).where(eq(tripAnomalies.companyId, cid)),
    });
  } catch (error) {
    logger.error('Failed to generate company backup', { error: String(error) });
    res.status(500).json({ error: 'Failed to generate company backup' });
  }
});

app.post('/api/companies/backup/restore', requireAuth, requirePermission('company.manage'), async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const backupSchema = z.object({
      format: z.string().optional(),
      brandingAssets: brandingAssetsSchema,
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
          brandingAssets: brandingAssetsSchema,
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
      formConfigs: z
        .array(
          z.object({
            moduleKey: z.string().min(1),
            templateKey: z.string().min(1),
            name: z.string().min(1),
            description: z.string().nullable().optional(),
            isSystemPreset: z.boolean().optional(),
            isActive: z.boolean().optional(),
            syncEditWithEntry: z.boolean().optional(),
            entryConfig: z.record(z.string(), z.unknown()),
            editConfig: z.record(z.string(), z.unknown()),
            printConfig: z.record(z.string(), z.unknown()),
            listConfig: z.record(z.string(), z.unknown()).nullable().optional(),
          })
        )
        .optional(),
      builtinModuleCustomDrafts: z
        .array(
          z.object({
            moduleKey: z.string().min(1),
            syncEditWithEntry: z.boolean().optional(),
            entryConfig: z.record(z.string(), z.unknown()),
            editConfig: z.record(z.string(), z.unknown()),
            printConfig: z.record(z.string(), z.unknown()),
            listConfig: z.record(z.string(), z.unknown()),
            autoFillConfig: z.record(z.string(), z.unknown()).optional(),
          })
        )
        .optional(),
      builtinModuleCustomVersions: z
        .array(
          z.object({
            moduleKey: z.string().min(1),
            versionNumber: z.coerce.number().int().min(1),
            actionType: z.string().optional(),
            summary: z.string().min(1),
            syncEditWithEntry: z.boolean().optional(),
            entryConfig: z.record(z.string(), z.unknown()),
            editConfig: z.record(z.string(), z.unknown()),
            printConfig: z.record(z.string(), z.unknown()),
            listConfig: z.record(z.string(), z.unknown()),
            autoFillConfig: z.record(z.string(), z.unknown()).optional(),
          })
        )
        .optional(),
      customModules: z
        .array(
          z.object({
            id: z.coerce.number().int().optional(),
            moduleKey: z.string().min(1),
            name: z.string().min(1),
            pluralName: z.string().min(1),
            description: z.string().nullable().optional(),
            icon: z.string().optional(),
            sidebarGroup: z.string().optional(),
            numberPrefix: z.string().optional(),
            nextNumber: z.coerce.number().int().optional(),
            status: z.string().optional(),
            listConfig: z.record(z.string(), z.unknown()).nullable().optional(),
            printConfig: z.record(z.string(), z.unknown()).nullable().optional(),
          })
        )
        .optional(),
      customModuleFields: z
        .array(
          z.object({
            moduleId: z.coerce.number().int().optional(),
            moduleKey: z.string().optional(),
            fieldKey: z.string().min(1),
            label: z.string().min(1),
            fieldType: z.string().min(1),
            placeholder: z.string().nullable().optional(),
            defaultValue: z.string().nullable().optional(),
            required: z.boolean().optional(),
            isUnique: z.boolean().optional(),
            formulaExpression: z.string().nullable().optional(),
            visibilityRules: z.record(z.string(), z.unknown()).nullable().optional(),
            sortOrder: z.coerce.number().int().optional(),
            colSpan: z.coerce.number().int().optional(),
            align: z.string().optional(),
            options: z.array(z.string()).optional(),
            lookupConfig: z.record(z.string(), z.unknown()).nullable().optional(),
            showInEntry: z.boolean().optional(),
            showInList: z.boolean().optional(),
            showInPrint: z.boolean().optional(),
            showInCsv: z.boolean().optional(),
            status: z.string().optional(),
          })
        )
        .optional(),
      customModuleChildTables: z
        .array(
          z.object({
            id: z.coerce.number().int().optional(),
            moduleId: z.coerce.number().int().optional(),
            tableKey: z.string().min(1),
            title: z.string().min(1),
            description: z.string().nullable().optional(),
            sortOrder: z.coerce.number().int().optional(),
            minRows: z.coerce.number().int().optional(),
            maxRows: z.coerce.number().int().optional(),
            columns: z.array(z.record(z.string(), z.unknown())).optional(),
            showInEntry: z.boolean().optional(),
            showInPrint: z.boolean().optional(),
            status: z.string().optional(),
          })
        )
        .optional(),
      customModuleRecords: z
        .array(
          z.object({
            id: z.coerce.number().int().optional(),
            moduleId: z.coerce.number().int().optional(),
            recordNumber: z.string().min(1),
            data: z.record(z.string(), z.unknown()).optional(),
            status: z.string().optional(),
            approvalStatus: z.string().optional(),
          })
        )
        .optional(),
      customModuleChildRows: z
        .array(
          z.object({
            moduleId: z.coerce.number().int().optional(),
            recordId: z.coerce.number().int().optional(),
            childTableId: z.coerce.number().int().optional(),
            tableKey: z.string().min(1),
            rowOrder: z.coerce.number().int().optional(),
            data: z.record(z.string(), z.unknown()).optional(),
          })
        )
        .optional(),
      approvalRules: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().nullable().optional(),
            targetType: z.string().optional(),
            targetModuleKey: z.string().min(1),
            conditionMode: z.string().optional(),
            conditionMatch: z.string().optional(),
            conditions: z.array(z.record(z.string(), z.unknown())).optional(),
            approverType: z.string().optional(),
            approverRole: z.string().nullable().optional(),
            lockOnPending: z.boolean().optional(),
            isActive: z.boolean().optional(),
          })
        )
        .optional(),
      automationRules: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().nullable().optional(),
            moduleKey: z.string().min(1),
            triggerEvent: z.string().min(1),
            conditionMatch: z.string().optional(),
            conditions: z.array(z.record(z.string(), z.unknown())).optional(),
            actions: z.array(z.record(z.string(), z.unknown())).optional(),
            isActive: z.boolean().optional(),
          })
        )
        .optional(),
      savedReports: z
        .array(
          z.object({
            name: z.string().min(1),
            description: z.string().nullable().optional(),
            primaryModule: z.string().min(1),
            config: z.record(z.string(), z.unknown()).optional(),
            isSharedWithCompany: z.boolean().optional(),
          })
        )
        .optional(),
      integrationConfigs: z
        .array(
          z.object({
            providerType: z.enum(['gps', 'hdfc_fastag', 'bpcl_smartfleet']),
            providerLabel: z.string().min(1),
            mode: z.enum(['MOCK', 'LIVE', 'CSV_ONLY']).optional(),
            enabled: z.boolean().optional(),
            pollingIntervalSec: z.number().int().min(30).max(86400).optional(),
            configMeta: z.record(z.string(), z.unknown()).optional(),
          })
        )
        .optional(),
    });

    const parsed = backupSchema.parse(req.body);
    let restoredAccounts = 0;
    let restoredRefs = 0;
    let restoredFormConfigs = 0;
    let restoredBuiltinCustomizations = 0;
    let restoredCustomModules = 0;
    let restoredCustomRecords = 0;
    let restoredApprovalRules = 0;
    let restoredAutomationRules = 0;
    let restoredReports = 0;
    let restoredIntegrationConfigs = 0;
    let restoredBranding = false;

    await db.transaction(async (tx) => {
      const incomingBranding = parsed.brandingAssets ?? parsed.company?.brandingAssets;
      const sanitizedBranding = incomingBranding ? sanitizeBrandingAssets(incomingBranding) : undefined;
      if (sanitizedBranding && Object.keys(sanitizedBranding).length > 0) {
        restoredBranding = true;
      }

      if (parsed.company || sanitizedBranding) {
        await tx
          .update(companies)
          .set({
            name: parsed.company?.name || undefined,
            legalName: parsed.company?.legalName || undefined,
            gstin: parsed.company?.gstin ?? undefined,
            pan: parsed.company?.pan ?? undefined,
            address: parsed.company?.address ?? undefined,
            city: parsed.company?.city ?? undefined,
            state: parsed.company?.state ?? undefined,
            pincode: parsed.company?.pincode ?? undefined,
            phone: parsed.company?.phone ?? undefined,
            email: parsed.company?.email ?? undefined,
            lrPrefix: parsed.company?.lrPrefix || undefined,
            invoicePrefix: parsed.company?.invoicePrefix || undefined,
            purchasePrefix: parsed.company?.purchasePrefix || undefined,
            financialYear: parsed.company?.financialYear || undefined,
            fastagCorporateId: parsed.company?.fastagCorporateId ?? undefined,
            brandingAssets: sanitizedBranding,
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

      if (parsed.formConfigs && parsed.formConfigs.length > 0) {
        for (const fc of parsed.formConfigs.slice(0, 100)) {
          await tx
            .insert(formConfigs)
            .values({
              companyId: cid,
              moduleKey: fc.moduleKey,
              templateKey: fc.templateKey,
              name: fc.name,
              description: fc.description || null,
              isSystemPreset: Boolean(fc.isSystemPreset),
              isActive: Boolean(fc.isActive),
              syncEditWithEntry: fc.syncEditWithEntry ?? true,
              entryConfig: fc.entryConfig,
              editConfig: fc.editConfig,
              printConfig: fc.printConfig,
              listConfig: fc.listConfig ?? null,
              createdBy: req.dbUser!.id,
            })
            .onConflictDoUpdate({
              target: [formConfigs.companyId, formConfigs.moduleKey, formConfigs.templateKey],
              set: {
                name: fc.name,
                description: fc.description || null,
                isActive: Boolean(fc.isActive),
                syncEditWithEntry: fc.syncEditWithEntry ?? true,
                entryConfig: fc.entryConfig,
                editConfig: fc.editConfig,
                printConfig: fc.printConfig,
                listConfig: fc.listConfig ?? null,
                updatedAt: new Date(),
              },
            });
          restoredFormConfigs++;
        }
      }

      if (parsed.builtinModuleCustomDrafts && parsed.builtinModuleCustomDrafts.length > 0) {
        for (const d of parsed.builtinModuleCustomDrafts.slice(0, 50)) {
          await tx
            .insert(builtinModuleCustomDrafts)
            .values({
              companyId: cid,
              moduleKey: d.moduleKey,
              syncEditWithEntry: d.syncEditWithEntry ?? true,
              entryConfig: d.entryConfig,
              editConfig: d.editConfig,
              printConfig: d.printConfig,
              listConfig: d.listConfig,
              autoFillConfig: d.autoFillConfig || {},
              updatedBy: req.dbUser!.id,
            })
            .onConflictDoUpdate({
              target: [builtinModuleCustomDrafts.companyId, builtinModuleCustomDrafts.moduleKey],
              set: {
                syncEditWithEntry: d.syncEditWithEntry ?? true,
                entryConfig: d.entryConfig,
                editConfig: d.editConfig,
                printConfig: d.printConfig,
                listConfig: d.listConfig,
                autoFillConfig: d.autoFillConfig || {},
                updatedBy: req.dbUser!.id,
                updatedAt: new Date(),
              },
            });
          restoredBuiltinCustomizations++;
        }
      }

      if (parsed.builtinModuleCustomVersions && parsed.builtinModuleCustomVersions.length > 0) {
        for (const v of parsed.builtinModuleCustomVersions.slice(0, 200)) {
          const inserted = await tx
            .insert(builtinModuleCustomVersions)
            .values({
              companyId: cid,
              moduleKey: v.moduleKey,
              versionNumber: v.versionNumber,
              actionType: v.actionType || 'publish',
              summary: v.summary,
              syncEditWithEntry: v.syncEditWithEntry ?? true,
              entryConfig: v.entryConfig,
              editConfig: v.editConfig,
              printConfig: v.printConfig,
              listConfig: v.listConfig,
              autoFillConfig: v.autoFillConfig || {},
              publishedBy: req.dbUser!.id,
            })
            .onConflictDoNothing()
            .returning({ id: builtinModuleCustomVersions.id });
          if (inserted.length > 0) restoredBuiltinCustomizations++;
        }
      }

      // Restore Custom Modules, Fields, Child Tables, Records & Child Rows with safe ID remapping
      const oldToNewModuleId = new Map<number, number>();
      const moduleKeyToNewId = new Map<string, number>();

      if (parsed.customModules && parsed.customModules.length > 0) {
        const existingMods = await tx
          .select()
          .from(customModules)
          .where(eq(customModules.companyId, cid));
        for (const em of existingMods) {
          moduleKeyToNewId.set(em.moduleKey, em.id);
        }

        for (const cm of parsed.customModules.slice(0, 60)) {
          let targetId = moduleKeyToNewId.get(cm.moduleKey);
          if (!targetId) {
            const [created] = await tx
              .insert(customModules)
              .values({
                companyId: cid,
                moduleKey: cm.moduleKey,
                name: cm.name,
                pluralName: cm.pluralName,
                description: cm.description || null,
                icon: cm.icon || 'Layers',
                sidebarGroup: cm.sidebarGroup || 'Custom Modules',
                numberPrefix: cm.numberPrefix || 'MOD',
                nextNumber: cm.nextNumber || 1,
                status: cm.status || 'active',
                listConfig: cm.listConfig ?? null,
                printConfig: cm.printConfig ?? null,
                createdBy: req.dbUser!.id,
              })
              .returning({ id: customModules.id });
            targetId = created.id;
            moduleKeyToNewId.set(cm.moduleKey, targetId);
            restoredCustomModules++;
          }
          if (cm.id) oldToNewModuleId.set(cm.id, targetId);
        }
      }

      if (parsed.customModuleFields && parsed.customModuleFields.length > 0) {
        for (const f of parsed.customModuleFields.slice(0, 600)) {
          const newModId =
            (f.moduleId ? oldToNewModuleId.get(f.moduleId) : undefined) ||
            (f.moduleKey ? moduleKeyToNewId.get(f.moduleKey) : undefined);
          if (!newModId) continue;
          await tx
            .insert(customModuleFields)
            .values({
              companyId: cid,
              moduleId: newModId,
              fieldKey: f.fieldKey,
              label: f.label,
              fieldType: f.fieldType,
              placeholder: f.placeholder || null,
              defaultValue: f.defaultValue || null,
              required: Boolean(f.required),
              isUnique: Boolean(f.isUnique),
              formulaExpression: f.formulaExpression || null,
              visibilityRules: f.visibilityRules ?? null,
              sortOrder: f.sortOrder ?? 1,
              colSpan: f.colSpan ?? 6,
              align: f.align || 'left',
              options: f.options || [],
              lookupConfig: f.lookupConfig ?? null,
              showInEntry: f.showInEntry ?? true,
              showInList: f.showInList ?? true,
              showInPrint: f.showInPrint ?? true,
              showInCsv: f.showInCsv ?? true,
              status: f.status || 'active',
            })
            .onConflictDoNothing();
        }
      }

      const oldToNewChildTableId = new Map<number, number>();
      if (parsed.customModuleChildTables && parsed.customModuleChildTables.length > 0) {
        for (const ct of parsed.customModuleChildTables.slice(0, 120)) {
          const newModId = ct.moduleId ? oldToNewModuleId.get(ct.moduleId) : undefined;
          if (!newModId) continue;
          const existingCt = await tx
            .select({ id: customModuleChildTables.id })
            .from(customModuleChildTables)
            .where(
              and(
                eq(customModuleChildTables.moduleId, newModId),
                eq(customModuleChildTables.tableKey, ct.tableKey)
              )
            )
            .limit(1);
          let newCtId = existingCt[0]?.id;
          if (!newCtId) {
            const [inserted] = await tx
              .insert(customModuleChildTables)
              .values({
                companyId: cid,
                moduleId: newModId,
                tableKey: ct.tableKey,
                title: ct.title,
                description: ct.description || null,
                sortOrder: ct.sortOrder ?? 1,
                minRows: ct.minRows ?? 0,
                maxRows: ct.maxRows ?? 100,
                columns: ct.columns || [],
                showInEntry: ct.showInEntry ?? true,
                showInPrint: ct.showInPrint ?? true,
                status: ct.status || 'active',
              })
              .returning({ id: customModuleChildTables.id });
            newCtId = inserted.id;
          }
          if (ct.id) oldToNewChildTableId.set(ct.id, newCtId);
        }
      }

      const oldToNewRecordId = new Map<number, number>();
      if (parsed.customModuleRecords && parsed.customModuleRecords.length > 0) {
        for (const rec of parsed.customModuleRecords.slice(0, 2000)) {
          const newModId = rec.moduleId ? oldToNewModuleId.get(rec.moduleId) : undefined;
          if (!newModId) continue;
          const inserted = await tx
            .insert(customModuleRecords)
            .values({
              companyId: cid,
              moduleId: newModId,
              recordNumber: rec.recordNumber,
              data: rec.data || {},
              status: rec.status || 'active',
              approvalStatus: rec.approvalStatus || 'none',
              createdBy: req.dbUser!.id,
              updatedBy: req.dbUser!.id,
            })
            .onConflictDoNothing()
            .returning({ id: customModuleRecords.id });
          if (inserted.length > 0) {
            restoredCustomRecords++;
            if (rec.id) oldToNewRecordId.set(rec.id, inserted[0].id);
          }
        }
      }

      if (parsed.customModuleChildRows && parsed.customModuleChildRows.length > 0) {
        for (const cr of parsed.customModuleChildRows.slice(0, 5000)) {
          const newModId = cr.moduleId ? oldToNewModuleId.get(cr.moduleId) : undefined;
          const newRecId = cr.recordId ? oldToNewRecordId.get(cr.recordId) : undefined;
          const newCtId = cr.childTableId ? oldToNewChildTableId.get(cr.childTableId) : undefined;
          if (!newModId || !newRecId || !newCtId) continue;
          await tx.insert(customModuleChildRows).values({
            companyId: cid,
            moduleId: newModId,
            recordId: newRecId,
            childTableId: newCtId,
            tableKey: cr.tableKey,
            rowOrder: cr.rowOrder ?? 1,
            data: cr.data || {},
          });
        }
      }

      if (parsed.approvalRules && parsed.approvalRules.length > 0) {
        const existingAppr = await tx
          .select({ targetModuleKey: approvalRules.targetModuleKey, name: approvalRules.name })
          .from(approvalRules)
          .where(eq(approvalRules.companyId, cid));
        const apprSet = new Set(existingAppr.map((r) => `${r.targetModuleKey}::${r.name.toLowerCase()}`));
        for (const rule of parsed.approvalRules.slice(0, 100)) {
          const key = `${rule.targetModuleKey}::${rule.name.trim().toLowerCase()}`;
          if (apprSet.has(key)) continue;
          await tx.insert(approvalRules).values({
            companyId: cid,
            name: rule.name.trim(),
            description: rule.description || null,
            targetType: rule.targetType || 'custom_module',
            targetModuleKey: rule.targetModuleKey,
            conditionMode: rule.conditionMode || 'always',
            conditionMatch: rule.conditionMatch || 'all',
            conditions: rule.conditions || [],
            approverType: 'role',
            approverRole: rule.approverRole || 'company_owner',
            approverUserId: null,
            lockOnPending: rule.lockOnPending ?? true,
            isActive: rule.isActive ?? true,
            createdBy: req.dbUser!.id,
          });
          apprSet.add(key);
          restoredApprovalRules++;
        }
      }

      if (parsed.automationRules && parsed.automationRules.length > 0) {
        const existingAuto = await tx
          .select({ moduleKey: automationRules.moduleKey, name: automationRules.name })
          .from(automationRules)
          .where(eq(automationRules.companyId, cid));
        const autoSet = new Set(existingAuto.map((r) => `${r.moduleKey}::${r.name.toLowerCase()}`));
        for (const rule of parsed.automationRules.slice(0, 100)) {
          const key = `${rule.moduleKey}::${rule.name.trim().toLowerCase()}`;
          if (autoSet.has(key)) continue;
          await tx.insert(automationRules).values({
            companyId: cid,
            name: rule.name.trim(),
            description: rule.description || null,
            moduleKey: rule.moduleKey,
            triggerEvent: rule.triggerEvent,
            conditionMatch: rule.conditionMatch || 'all',
            conditions: rule.conditions || [],
            actions: rule.actions || [],
            isActive: rule.isActive ?? true,
            createdBy: req.dbUser!.id,
          });
          autoSet.add(key);
          restoredAutomationRules++;
        }
      }

      if (parsed.savedReports && parsed.savedReports.length > 0) {
        const existingRep = await tx
          .select({ primaryModule: savedReports.primaryModule, name: savedReports.name })
          .from(savedReports)
          .where(eq(savedReports.companyId, cid));
        const repSet = new Set(existingRep.map((r) => `${r.primaryModule}::${r.name.toLowerCase()}`));
        for (const rep of parsed.savedReports.slice(0, 100)) {
          const key = `${rep.primaryModule}::${rep.name.trim().toLowerCase()}`;
          if (repSet.has(key)) continue;
          await tx.insert(savedReports).values({
            companyId: cid,
            name: rep.name.trim(),
            description: rep.description || null,
            primaryModule: rep.primaryModule,
            config: rep.config || {},
            isSharedWithCompany: rep.isSharedWithCompany ?? true,
            createdBy: req.dbUser!.id,
          });
          repSet.add(key);
          restoredReports++;
        }
      }

      if (parsed.integrationConfigs && parsed.integrationConfigs.length > 0) {
        for (const cfg of parsed.integrationConfigs.slice(0, 10)) {
          await tx
            .insert(integrationConfigs)
            .values({
              companyId: cid,
              providerType: cfg.providerType,
              providerLabel: cfg.providerLabel.trim(),
              mode: cfg.mode || 'MOCK',
              enabled: cfg.enabled ?? true,
              pollingIntervalSec: cfg.pollingIntervalSec ?? 300,
              configMeta: cfg.configMeta || {},
              updatedBy: req.dbUser!.id,
            })
            .onConflictDoUpdate({
              target: [integrationConfigs.companyId, integrationConfigs.providerType],
              set: {
                providerLabel: cfg.providerLabel.trim(),
                mode: cfg.mode || 'MOCK',
                enabled: cfg.enabled ?? true,
                pollingIntervalSec: cfg.pollingIntervalSec ?? 300,
                configMeta: cfg.configMeta || {},
                updatedBy: req.dbUser!.id,
                updatedAt: new Date(),
              },
            });
          restoredIntegrationConfigs++;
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
      summary: `Restored v2 backup (${restoredAccounts} ledgers, ${restoredRefs} refs, ${restoredCustomModules} custom modules, ${restoredCustomRecords} custom records, ${restoredApprovalRules} approval rules, ${restoredAutomationRules} automations, ${restoredReports} reports, ${restoredIntegrationConfigs} integrations, branding=${restoredBranding})`,
    });

    res.json({
      ok: true,
      restoredAccounts,
      restoredRefs,
      restoredFormConfigs,
      restoredBuiltinCustomizations,
      restoredCustomModules,
      restoredCustomRecords,
      restoredApprovalRules,
      restoredAutomationRules,
      restoredReports,
      restoredIntegrationConfigs,
      restoredBranding,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid backup JSON file format.' });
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
    try {
      await runAutoDebitCatchupForCompany(req.companyId!, {
        userId: req.dbUser?.id ?? null,
        userEmail: req.dbUser?.email || 'system@vahanledger.erp',
      });
    } catch (catchupErr) {
      console.error('[API /dashboard] Auto-debit EMI catch-up warning:', catchupErr);
    }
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

app.post('/api/ai/ocr/learn-mapping', requireAuth, requirePermission('ai.use'), async (req: AuthRequest, res) => {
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
app.use('/api/masters', requireAuth, mastersExtensionRouter);
app.use('/api/orders', requireAuth, ordersRouter);
app.use('/api/operations', requireAuth, opsRouter);
app.use('/api/accounting', requireAuth, accountingRouter);
app.use('/api/accounting', requireAuth, financeExtensionRouter);
app.use('/api/form-configs', requireAuth, formConfigRouter);
app.use('/api/dev-tools', requireAuth, devToolsRouter);
app.use('/api/custom-modules', requireAuth, customModulesRouter);
app.use('/api/approvals', requireAuth, approvalsRouter);
app.use('/api/automations', requireAuth, automationsRouter);
app.use('/api/notifications', requireAuth, notificationsRouter);
app.use('/api/reports', requireAuth, reportsRouter);
app.use('/api/route-intel', requireAuth, routeIntelRouter);
app.use('/api/osm-routing', requireAuth, osmRoutingRouter);
app.use('/api/integrations', requireAuth, integrationsRouter);
app.use('/api/reconciliation', requireAuth, reconciliationRouter);
app.use('/api/vehicle-docs', requireAuth, vehicleDocsRouter);
app.use('/api/vehicle-loans', requireAuth, vehicleLoansRouter);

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
    logger.info(`VahanLedger Transport ERP running on http://0.0.0.0:${PORT}`, {
      port: PORT,
      env: process.env.NODE_ENV || 'development',
    });
    startVehicleLoanAutoDebitScheduler();
    startGpsPollingScheduler();
  });
}

startServer().catch((err) => {
  logger.error('Fatal server startup error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
