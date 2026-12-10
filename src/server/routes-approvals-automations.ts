import { Router } from 'express';
import { and, asc, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  approvalRequests,
  approvalRules,
  auditLogs,
  automationRules,
  customModuleFields,
  customModuleRecords,
  customModules,
  inAppNotifications,
  lrs,
  userCompanyRoles,
  users,
  vehicleExpenses,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import { AuthRequest } from '../middleware/auth.ts';
import { ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types.ts';
import { isCompanyOwnerRequest } from './custom-module-service.ts';
import { runSafeAutomationsForCustomRecord } from './phase3-engine.ts';

export const approvalsRouter = Router();
export const automationsRouter = Router();
export const notificationsRouter = Router();

const conditionSchema = z.object({
  fieldKey: z.string().trim().min(1).max(80),
  operator: z.enum([
    'equals',
    'not_equals',
    'gt',
    'gte',
    'lt',
    'lte',
    'contains',
    'is_empty',
    'is_not_empty',
  ]),
  value: z.string().max(200).optional(),
});

const roleEnum = z.enum([
  'company_owner',
  'super_erp_expert',
  'central_billing_specialist',
  'dispatcher',
  'accountant',
  'fleet_manager',
  'viewer',
]);

const approvalRuleSchema = z.object({
  name: z.string().trim().min(2, 'Rule name is required').max(120),
  description: z.string().trim().max(400).optional().nullable(),
  targetType: z.enum(['custom_module', 'builtin_expense', 'builtin_lr']),
  targetModuleKey: z.string().trim().min(1).max(80),
  conditionMode: z.enum(['always', 'conditions']).default('always'),
  conditionMatch: z.enum(['all', 'any']).default('all'),
  conditions: z.array(conditionSchema).default([]),
  approverType: z.enum(['role', 'user']).default('role'),
  approverRole: roleEnum.optional().nullable(),
  approverUserId: z.coerce.number().int().positive().optional().nullable(),
  lockOnPending: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

function canUserDecideRequest(
  req: AuthRequest,
  item: {
    approverType: string;
    approverRole: string | null;
    approverUserId: number | null;
  }
): boolean {
  if (isCompanyOwnerRequest(req)) return true;
  if (item.approverType === 'user') {
    return item.approverUserId === req.dbUser!.id;
  }
  return Boolean(item.approverRole && item.approverRole === req.activeRole);
}

// ==================== APPROVAL RULES (OWNER-ONLY) ====================
approvalsRouter.get('/rules', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Approval rule configuration is restricted to the Company Owner.' });
    }
    const cid = req.companyId!;
    const [rules, team] = await Promise.all([
      db
        .select()
        .from(approvalRules)
        .where(eq(approvalRules.companyId, cid))
        .orderBy(desc(approvalRules.id)),
      db
        .select({ userId: users.id, fullName: users.fullName, email: users.email, role: userCompanyRoles.role })
        .from(userCompanyRoles)
        .innerJoin(users, eq(userCompanyRoles.userId, users.id))
        .where(eq(userCompanyRoles.companyId, cid)),
    ]);

    const userMap = new Map(team.map((u) => [u.userId, u]));
    const enriched = rules.map((r) => ({
      ...r,
      approverLabel:
        r.approverType === 'user' && r.approverUserId
          ? userMap.get(r.approverUserId)?.fullName || `User #${r.approverUserId}`
          : r.approverRole && r.approverRole in ROLE_DEFINITIONS
          ? ROLE_DEFINITIONS[r.approverRole as RoleKey].label
          : r.approverRole || 'Company Owner',
    }));

    res.json({ rules: enriched, team });
  } catch (error) {
    console.error('[Approvals API] GET /rules error:', error);
    res.status(500).json({ error: 'Failed to load approval rules' });
  }
});

approvalsRouter.post('/rules', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can create approval rules.' });
    }
    const cid = req.companyId!;
    const data = approvalRuleSchema.parse(req.body);

    if (data.approverType === 'role' && !data.approverRole) {
      return res.status(400).json({ error: 'Select an approver role.' });
    }
    if (data.approverType === 'user') {
      if (!data.approverUserId) {
        return res.status(400).json({ error: 'Select a specific approver user.' });
      }
      const [member] = await db
        .select({ id: userCompanyRoles.id })
        .from(userCompanyRoles)
        .where(
          and(
            eq(userCompanyRoles.companyId, cid),
            eq(userCompanyRoles.userId, data.approverUserId),
            eq(userCompanyRoles.status, 'active')
          )
        )
        .limit(1);
      if (!member) {
        return res.status(400).json({ error: 'Selected approver does not belong to this company.' });
      }
    }

    if (data.targetType === 'custom_module') {
      const [mod] = await db
        .select({ id: customModules.id })
        .from(customModules)
        .where(
          and(
            eq(customModules.companyId, cid),
            eq(customModules.moduleKey, data.targetModuleKey)
          )
        )
        .limit(1);
      if (!mod) {
        return res.status(400).json({ error: `Custom module "${data.targetModuleKey}" not found.` });
      }
    }

    const [created] = await db
      .insert(approvalRules)
      .values({
        companyId: cid,
        name: data.name,
        description: data.description || null,
        targetType: data.targetType,
        targetModuleKey:
          data.targetType === 'builtin_expense'
            ? 'vehicle_expense'
            : data.targetType === 'builtin_lr'
            ? 'lr'
            : data.targetModuleKey,
        conditionMode: data.conditionMode,
        conditionMatch: data.conditionMatch,
        conditions: data.conditionMode === 'conditions' ? data.conditions : [],
        approverType: data.approverType,
        approverRole: data.approverType === 'role' ? data.approverRole || 'company_owner' : null,
        approverUserId: data.approverType === 'user' ? data.approverUserId || null : null,
        lockOnPending: data.lockOnPending,
        isActive: data.isActive,
        createdBy: req.dbUser!.id,
      })
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'approval_rule',
      entityId: created.id,
      summary: `Created approval rule "${created.name}" on ${created.targetModuleKey}`,
      changes: { after: created },
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid approval rule' });
    }
    console.error('[Approvals API] POST /rules error:', error);
    res.status(500).json({ error: 'Failed to create approval rule' });
  }
});

approvalsRouter.put('/rules/:id', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can modify approval rules.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rule ID' });
    const cid = req.companyId!;
    const data = approvalRuleSchema.parse(req.body);

    const [updated] = await db
      .update(approvalRules)
      .set({
        name: data.name,
        description: data.description || null,
        targetType: data.targetType,
        targetModuleKey:
          data.targetType === 'builtin_expense'
            ? 'vehicle_expense'
            : data.targetType === 'builtin_lr'
            ? 'lr'
            : data.targetModuleKey,
        conditionMode: data.conditionMode,
        conditionMatch: data.conditionMatch,
        conditions: data.conditionMode === 'conditions' ? data.conditions : [],
        approverType: data.approverType,
        approverRole: data.approverType === 'role' ? data.approverRole || 'company_owner' : null,
        approverUserId: data.approverType === 'user' ? data.approverUserId || null : null,
        lockOnPending: data.lockOnPending,
        isActive: data.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(approvalRules.id, id), eq(approvalRules.companyId, cid)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Approval rule not found' });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'approval_rule',
      entityId: updated.id,
      summary: `Updated approval rule "${updated.name}" (active=${updated.isActive})`,
      changes: { after: updated },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid approval rule' });
    }
    res.status(500).json({ error: 'Failed to update approval rule' });
  }
});

approvalsRouter.delete('/rules/:id', async (req: AuthRequest, res) => {
  try {
    if (!isCompanyOwnerRequest(req)) {
      return res.status(403).json({ error: 'Only the Company Owner can delete approval rules.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid rule ID' });
    const [deleted] = await db
      .delete(approvalRules)
      .where(and(eq(approvalRules.id, id), eq(approvalRules.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Approval rule not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'approval_rule',
      entityId: id,
      summary: `Deleted approval rule "${deleted.name}"`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete approval rule' });
  }
});

// ==================== APPROVER INBOX (ALL AUTHORIZED COMPANY USERS) ====================
approvalsRouter.get('/inbox', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
    const isOwner = isCompanyOwnerRequest(req);

    const rows = await db
      .select()
      .from(approvalRequests)
      .where(
        statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'rejected'
          ? and(eq(approvalRequests.companyId, cid), eq(approvalRequests.status, statusFilter))
          : eq(approvalRequests.companyId, cid)
      )
      .orderBy(desc(approvalRequests.createdAt))
      .limit(200);

    const visible = rows
      .filter((r) => {
        if (isOwner) return true;
        if (r.requestedBy === req.dbUser!.id) return true;
        return canUserDecideRequest(req, r);
      })
      .map((r) => ({
        ...r,
        canCurrentUserDecide: r.status === 'pending' && canUserDecideRequest(req, r),
      }));

    res.json(visible);
  } catch (error) {
    console.error('[Approvals API] GET /inbox error:', error);
    res.status(500).json({ error: 'Failed to load approver inbox' });
  }
});

approvalsRouter.get('/pending-count', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const rows = await db
      .select({
        id: approvalRequests.id,
        approverType: approvalRequests.approverType,
        approverRole: approvalRequests.approverRole,
        approverUserId: approvalRequests.approverUserId,
      })
      .from(approvalRequests)
      .where(and(eq(approvalRequests.companyId, cid), eq(approvalRequests.status, 'pending')));

    const count = rows.filter((r) => canUserDecideRequest(req, r)).length;
    res.json({ count });
  } catch {
    res.json({ count: 0 });
  }
});

approvalsRouter.post('/requests/:id/decide', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid approval request ID' });

    const { decision, note } = z
      .object({
        decision: z.enum(['approved', 'rejected']),
        note: z.string().trim().max(500).optional().nullable(),
      })
      .parse(req.body);

    const cid = req.companyId!;
    const [requestRow] = await db
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.id, id), eq(approvalRequests.companyId, cid)))
      .limit(1);

    if (!requestRow) {
      return res.status(404).json({ error: 'Approval request not found in this company.' });
    }
    if (requestRow.status !== 'pending') {
      return res.status(409).json({
        error: `This request has already been ${requestRow.status} by ${requestRow.decidedByEmail || 'an approver'}.`,
      });
    }
    if (!canUserDecideRequest(req, requestRow)) {
      return res.status(403).json({
        error: 'You are not an authorized approver for this approval rule.',
      });
    }

    const now = new Date();
    const [updatedReq] = await db
      .update(approvalRequests)
      .set({
        status: decision,
        decidedBy: req.dbUser!.id,
        decidedByEmail: req.dbUser!.email,
        decisionNote: note || null,
        decidedAt: now,
        updatedAt: now,
      })
      .where(and(eq(approvalRequests.id, id), eq(approvalRequests.companyId, cid)))
      .returning();

    // Update target record approval status
    let customRecordAfter: typeof customModuleRecords.$inferSelect | null = null;
    let customModRow: typeof customModules.$inferSelect | null = null;

    if (requestRow.targetType === 'custom_module') {
      const [rec] = await db
        .update(customModuleRecords)
        .set({ approvalStatus: decision, updatedBy: req.dbUser!.id, updatedAt: now })
        .where(
          and(
            eq(customModuleRecords.id, requestRow.recordId),
            eq(customModuleRecords.companyId, cid)
          )
        )
        .returning();
      customRecordAfter = rec || null;
      if (rec) {
        const [mod] = await db
          .select()
          .from(customModules)
          .where(and(eq(customModules.id, rec.moduleId), eq(customModules.companyId, cid)))
          .limit(1);
        customModRow = mod || null;
      }
    } else if (requestRow.targetType === 'builtin_expense') {
      await db
        .update(vehicleExpenses)
        .set({ approvalStatus: decision })
        .where(
          and(eq(vehicleExpenses.id, requestRow.recordId), eq(vehicleExpenses.companyId, cid))
        );
    } else if (requestRow.targetType === 'builtin_lr') {
      await db
        .update(lrs)
        .set({ approvalStatus: decision, updatedAt: now })
        .where(and(eq(lrs.id, requestRow.recordId), eq(lrs.companyId, cid)));
    }

    // Notify requester of decision
    if (requestRow.requestedBy) {
      await db.insert(inAppNotifications).values({
        companyId: cid,
        recipientUserId: requestRow.requestedBy,
        recipientRole: null,
        title: `Request ${decision === 'approved' ? 'Approved' : 'Rejected'}: ${requestRow.recordRef}`,
        message: `${req.dbUser!.fullName} ${decision} ${requestRow.targetModuleName} (${requestRow.recordRef})${
          note ? ` — Note: ${note}` : ''
        }`,
        category: 'approval',
        entityType: requestRow.targetModuleKey,
        entityId: String(requestRow.recordId),
      });
    }

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: decision === 'approved' ? 'APPROVE' : 'REJECT',
      entityType:
        requestRow.targetType === 'custom_module'
          ? `custom_${requestRow.targetModuleKey}`
          : requestRow.targetModuleKey,
      entityId: requestRow.recordId,
      summary: `${decision === 'approved' ? 'Approved' : 'Rejected'} ${requestRow.recordRef} (rule "${requestRow.ruleName}")${note ? ` — ${note}` : ''}`,
      changes: {
        requestId: updatedReq.id,
        decision,
        note: note || null,
        decidedBy: req.dbUser!.email,
      },
    });

    // If approved on a custom module, fire `on_approved` safe automations
    if (decision === 'approved' && customRecordAfter && customModRow) {
      await runSafeAutomationsForCustomRecord({
        companyId: cid,
        moduleId: customModRow.id,
        moduleKey: customModRow.moduleKey,
        moduleName: customModRow.name,
        triggerEvent: 'on_approved',
        record: customRecordAfter,
        actor: { id: req.dbUser!.id, email: req.dbUser!.email },
      });
    }

    res.json({ ...updatedReq, canCurrentUserDecide: false });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid decision payload' });
    }
    console.error('[Approvals API] POST decide error:', error);
    res.status(500).json({ error: 'Failed to process approval decision' });
  }
});

// ==================== CONTROLLED AUTOMATION RULES (OWNER-ONLY, CUSTOM MODULES ONLY) ====================
const automationFieldMappingSchema = z.object({
  targetFieldKey: z.string().trim().min(1).max(80),
  sourceType: z.enum(['static', 'field', 'recordNumber']),
  value: z.string().max(300),
});

const automationActionSchema = z.object({
  type: z.enum([
    'update_self_field',
    'update_parent_custom_field',
    'create_custom_record',
    'create_notification',
  ]),
  fieldKey: z.string().trim().max(80).optional(),
  valueMode: z.enum(['static', 'field']).optional(),
  value: z.string().max(300).optional(),
  lookupFieldKey: z.string().trim().max(80).optional(),
  parentFieldKey: z.string().trim().max(80).optional(),
  parentValueMode: z.enum(['static', 'field']).optional(),
  parentValue: z.string().max(300).optional(),
  targetModuleKey: z.string().trim().max(80).optional(),
  fieldMappings: z.array(automationFieldMappingSchema).max(20).optional(),
  recipientType: z.enum(['role', 'user']).optional(),
  recipientRole: roleEnum.optional(),
  recipientUserId: z.coerce.number().int().positive().optional(),
  notificationTitle: z.string().trim().max(180).optional(),
  notificationMessage: z.string().trim().max(500).optional(),
});

const automationRuleSchema = z.object({
  name: z.string().trim().min(2, 'Automation name is required').max(120),
  description: z.string().trim().max(400).optional().nullable(),
  moduleKey: z.string().trim().min(1).max(80),
  triggerEvent: z.enum(['on_create', 'on_update', 'on_status_changed', 'on_approved']),
  conditionMatch: z.enum(['all', 'any']).default('all'),
  conditions: z.array(conditionSchema).max(10).default([]),
  actions: z.array(automationActionSchema).min(1, 'Add at least one safe action').max(5),
  isActive: z.boolean().default(true),
});

const PROTECTED_CORE_KEYS = new Set([
  'vouchers',
  'voucher_lines',
  'accounts',
  'purchase_bills',
  'purchase_bill_items',
  'purchase_bill_payments',
  'lrs',
  'diesel_entries',
  'vehicle_expenses',
]);

async function validateAutomationRuleSafety(
  companyId: number,
  data: z.infer<typeof automationRuleSchema>
): Promise<string | null> {
  if (PROTECTED_CORE_KEYS.has(data.moduleKey.toLowerCase())) {
    return 'Automations are strictly scoped to Custom Modules and cannot alter core accounting or built-in ERP ledgers.';
  }
  const [srcMod] = await db
    .select()
    .from(customModules)
    .where(and(eq(customModules.companyId, companyId), eq(customModules.moduleKey, data.moduleKey)))
    .limit(1);
  if (!srcMod) {
    return `Source custom module "${data.moduleKey}" does not exist in this company.`;
  }

  for (const act of data.actions) {
    if (act.type === 'create_custom_record') {
      if (!act.targetModuleKey || PROTECTED_CORE_KEYS.has(act.targetModuleKey.toLowerCase())) {
        return 'Follow-up record creation is restricted exclusively to Custom Modules.';
      }
      const [tgt] = await db
        .select({ id: customModules.id })
        .from(customModules)
        .where(
          and(
            eq(customModules.companyId, companyId),
            eq(customModules.moduleKey, act.targetModuleKey)
          )
        )
        .limit(1);
      if (!tgt) {
        return `Target custom module "${act.targetModuleKey}" not found in this company.`;
      }
    }
    if (act.type === 'update_parent_custom_field') {
      if (!act.lookupFieldKey || !act.parentFieldKey) {
        return 'Parent field update requires both a linked custom lookup field and a target parent field.';
      }
      const [lf] = await db
        .select()
        .from(customModuleFields)
        .where(
          and(
            eq(customModuleFields.companyId, companyId),
            eq(customModuleFields.moduleId, srcMod.id),
            eq(customModuleFields.fieldKey, act.lookupFieldKey)
          )
        )
        .limit(1);
      const targetSrc = (lf?.lookupConfig as { targetSource?: string } | null)?.targetSource || '';
      if (!targetSrc.startsWith('custom:')) {
        return 'Parent record updates can only target linked Custom Modules, never built-in accounting or ERP masters.';
      }
    }
  }
  return null;
}

automationsRouter.use((req: AuthRequest, res, next) => {
  if (!isCompanyOwnerRequest(req)) {
    return res.status(403).json({ error: 'Automation Rules are restricted strictly to the Company Owner.' });
  }
  return next();
});

automationsRouter.get('/rules', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const [rules, recentLogs] = await Promise.all([
      db
        .select()
        .from(automationRules)
        .where(eq(automationRules.companyId, cid))
        .orderBy(desc(automationRules.id)),
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.companyId, cid),
            or(
              eq(auditLogs.action, 'AUTOMATION_RUN'),
              eq(auditLogs.action, 'AUTOMATION_SKIPPED')
            )
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(30),
    ]);
    res.json({ rules, recentLogs });
  } catch (error) {
    console.error('[Automations API] GET /rules error:', error);
    res.status(500).json({ error: 'Failed to load automation rules' });
  }
});

automationsRouter.post('/rules', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const data = automationRuleSchema.parse(req.body);
    const safetyError = await validateAutomationRuleSafety(cid, data);
    if (safetyError) return res.status(400).json({ error: safetyError });

    const [created] = await db
      .insert(automationRules)
      .values({
        companyId: cid,
        name: data.name,
        description: data.description || null,
        moduleKey: data.moduleKey,
        triggerEvent: data.triggerEvent,
        conditionMatch: data.conditionMatch,
        conditions: data.conditions,
        actions: data.actions,
        isActive: data.isActive,
        createdBy: req.dbUser!.id,
      })
      .returning();

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CREATE',
      entityType: 'automation_rule',
      entityId: created.id,
      summary: `Created automation rule "${created.name}" (${created.triggerEvent} on ${created.moduleKey})`,
      changes: { after: created },
    });

    res.status(201).json(created);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid automation rule' });
    }
    console.error('[Automations API] POST /rules error:', error);
    res.status(500).json({ error: 'Failed to create automation rule' });
  }
});

automationsRouter.put('/rules/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid automation ID' });
    const cid = req.companyId!;
    const data = automationRuleSchema.parse(req.body);
    const safetyError = await validateAutomationRuleSafety(cid, data);
    if (safetyError) return res.status(400).json({ error: safetyError });

    const [updated] = await db
      .update(automationRules)
      .set({
        name: data.name,
        description: data.description || null,
        moduleKey: data.moduleKey,
        triggerEvent: data.triggerEvent,
        conditionMatch: data.conditionMatch,
        conditions: data.conditions,
        actions: data.actions,
        isActive: data.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(automationRules.id, id), eq(automationRules.companyId, cid)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Automation rule not found' });

    await logAudit({
      companyId: cid,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'UPDATE',
      entityType: 'automation_rule',
      entityId: updated.id,
      summary: `Updated automation rule "${updated.name}" (active=${updated.isActive})`,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid automation rule' });
    }
    res.status(500).json({ error: 'Failed to update automation rule' });
  }
});

automationsRouter.delete('/rules/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid automation ID' });
    const [deleted] = await db
      .delete(automationRules)
      .where(and(eq(automationRules.id, id), eq(automationRules.companyId, req.companyId!)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Automation rule not found' });

    await logAudit({
      companyId: req.companyId!,
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'DELETE',
      entityType: 'automation_rule',
      entityId: id,
      summary: `Deleted automation rule "${deleted.name}"`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete automation rule' });
  }
});

// ==================== IN-APP NOTIFICATIONS ====================
notificationsRouter.get('/', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const userId = req.dbUser!.id;
    const activeRole = req.activeRole!;

    const rows = await db
      .select()
      .from(inAppNotifications)
      .where(
        and(
          eq(inAppNotifications.companyId, cid),
          or(
            eq(inAppNotifications.recipientUserId, userId),
            eq(inAppNotifications.recipientRole, activeRole)
          )
        )
      )
      .orderBy(desc(inAppNotifications.createdAt))
      .limit(50);

    const unreadCount = rows.filter((r) => !r.isRead).length;
    res.json({ notifications: rows, unreadCount });
  } catch (error) {
    console.error('[Notifications API] GET error:', error);
    res.status(500).json({ error: 'Failed to load notifications' });
  }
});

notificationsRouter.post('/:id/read', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid notification ID' });
    const cid = req.companyId!;
    const userId = req.dbUser!.id;
    const activeRole = req.activeRole!;

    const [updated] = await db
      .update(inAppNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(
        and(
          eq(inAppNotifications.id, id),
          eq(inAppNotifications.companyId, cid),
          or(
            eq(inAppNotifications.recipientUserId, userId),
            eq(inAppNotifications.recipientRole, activeRole)
          )
        )
      )
      .returning();

    if (!updated) return res.status(404).json({ error: 'Notification not found' });
    res.json(updated);
  } catch {
    res.status(500).json({ error: 'Failed to mark notification read' });
  }
});

notificationsRouter.post('/read-all', async (req: AuthRequest, res) => {
  try {
    const cid = req.companyId!;
    const userId = req.dbUser!.id;
    const activeRole = req.activeRole!;
    await db
      .update(inAppNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(
        and(
          eq(inAppNotifications.companyId, cid),
          eq(inAppNotifications.isRead, false),
          or(
            eq(inAppNotifications.recipientUserId, userId),
            eq(inAppNotifications.recipientRole, activeRole)
          )
        )
      );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to mark notifications read' });
  }
});
