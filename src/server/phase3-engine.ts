import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  approvalRequests,
  approvalRules,
  automationRules,
  customModuleChildTables,
  customModuleFields,
  customModuleRecords,
  customModules,
  inAppNotifications,
  lrs,
  vehicleExpenses,
} from '../db/schema.ts';
import { logAudit } from '../db/erp-repo.ts';
import {
  CustomModuleFieldDef,
  formatCustomRecordNumber,
  LookupFieldConfig,
} from '../shared/dev-tools-types.ts';
import { recomputeParentFormulas } from '../shared/formula-engine.ts';
import {
  ApprovalTargetType,
  AutomationActionDef,
  AutomationTriggerEvent,
  evaluateRuleConditionsList,
  RuleCondition,
} from '../shared/phase3-types.ts';
import {
  loadChildTablesForModules,
  validateAndNormalizeRecordData,
} from './custom-module-service.ts';

export class ApprovalLockedError extends Error {
  statusCode = 423;
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalLockedError';
  }
}

export function assertRecordNotPendingApproval(
  approvalStatus: string | null | undefined,
  recordLabel = 'This record'
) {
  if (approvalStatus === 'pending') {
    throw new ApprovalLockedError(
      `${recordLabel} is currently Pending Approval and locked for editing, deletion, or downstream actions until an authorized approver makes a decision.`
    );
  }
}

export interface ApprovalTriggerParams {
  companyId: number;
  targetType: ApprovalTargetType;
  targetModuleKey: string;
  targetModuleName: string;
  recordId: number;
  recordRef: string;
  recordSummary: string;
  recordValues: Record<string, unknown>;
  recordSnapshot: Record<string, unknown>;
  actor: { id: number; email: string };
}

export async function evaluateAndTriggerApproval(params: ApprovalTriggerParams): Promise<{
  triggered: boolean;
  approvalStatus: 'none' | 'pending';
  requestId?: number;
  ruleName?: string;
}> {
  const rules = await db
    .select()
    .from(approvalRules)
    .where(
      and(
        eq(approvalRules.companyId, params.companyId),
        eq(approvalRules.targetType, params.targetType),
        eq(approvalRules.targetModuleKey, params.targetModuleKey),
        eq(approvalRules.isActive, true)
      )
    )
    .orderBy(asc(approvalRules.id));

  if (rules.length === 0) {
    return { triggered: false, approvalStatus: 'none' };
  }

  let matchedRule: (typeof rules)[number] | null = null;
  for (const rule of rules) {
    if (rule.conditionMode === 'always') {
      matchedRule = rule;
      break;
    }
    const conds = Array.isArray(rule.conditions)
      ? (rule.conditions as unknown as RuleCondition[])
      : [];
    const matchMode = rule.conditionMatch === 'any' ? 'any' : 'all';
    if (evaluateRuleConditionsList(matchMode, conds, params.recordValues)) {
      matchedRule = rule;
      break;
    }
  }

  if (!matchedRule) {
    return { triggered: false, approvalStatus: 'none' };
  }

  // Mark target record as Pending Approval
  if (params.targetType === 'custom_module') {
    await db
      .update(customModuleRecords)
      .set({ approvalStatus: 'pending', updatedAt: new Date() })
      .where(
        and(
          eq(customModuleRecords.id, params.recordId),
          eq(customModuleRecords.companyId, params.companyId)
        )
      );
  } else if (params.targetType === 'builtin_expense') {
    await db
      .update(vehicleExpenses)
      .set({ approvalStatus: 'pending' })
      .where(
        and(
          eq(vehicleExpenses.id, params.recordId),
          eq(vehicleExpenses.companyId, params.companyId)
        )
      );
  } else if (params.targetType === 'builtin_lr') {
    await db
      .update(lrs)
      .set({ approvalStatus: 'pending', updatedAt: new Date() })
      .where(and(eq(lrs.id, params.recordId), eq(lrs.companyId, params.companyId)));
  }

  // Avoid duplicate open pending requests for the same record
  const existingPending = await db
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.companyId, params.companyId),
        eq(approvalRequests.targetType, params.targetType),
        eq(approvalRequests.targetModuleKey, params.targetModuleKey),
        eq(approvalRequests.recordId, params.recordId),
        eq(approvalRequests.status, 'pending')
      )
    )
    .limit(1);

  let reqRowId: number;
  if (existingPending.length > 0) {
    const [updatedReq] = await db
      .update(approvalRequests)
      .set({
        ruleId: matchedRule.id,
        ruleName: matchedRule.name,
        recordRef: params.recordRef,
        recordSummary: params.recordSummary,
        recordSnapshot: params.recordSnapshot,
        approverType: matchedRule.approverType,
        approverRole: matchedRule.approverRole,
        approverUserId: matchedRule.approverUserId,
        updatedAt: new Date(),
      })
      .where(eq(approvalRequests.id, existingPending[0].id))
      .returning({ id: approvalRequests.id });
    reqRowId = updatedReq.id;
  } else {
    const [insertedReq] = await db
      .insert(approvalRequests)
      .values({
        companyId: params.companyId,
        ruleId: matchedRule.id,
        ruleName: matchedRule.name,
        targetType: params.targetType,
        targetModuleKey: params.targetModuleKey,
        targetModuleName: params.targetModuleName,
        recordId: params.recordId,
        recordRef: params.recordRef,
        recordSummary: params.recordSummary,
        recordSnapshot: params.recordSnapshot,
        approverType: matchedRule.approverType,
        approverRole: matchedRule.approverRole,
        approverUserId: matchedRule.approverUserId,
        status: 'pending',
        requestedBy: params.actor.id,
        requestedByEmail: params.actor.email,
      })
      .returning({ id: approvalRequests.id });
    reqRowId = insertedReq.id;
  }

  // Notify assigned approver in-app
  await db.insert(inAppNotifications).values({
    companyId: params.companyId,
    recipientUserId:
      matchedRule.approverType === 'user' ? matchedRule.approverUserId : null,
    recipientRole:
      matchedRule.approverType === 'role' ? matchedRule.approverRole : null,
    title: `Approval Required: ${params.recordRef}`,
    message: `${params.targetModuleName} (${params.recordRef}) matched rule "${matchedRule.name}" — ${params.recordSummary}`,
    category: 'approval',
    entityType: params.targetModuleKey,
    entityId: String(params.recordId),
  });

  await logAudit({
    companyId: params.companyId,
    userId: params.actor.id,
    userEmail: params.actor.email,
    action: 'APPROVAL_REQUEST',
    entityType: params.targetType === 'custom_module' ? `custom_${params.targetModuleKey}` : params.targetModuleKey,
    entityId: params.recordId,
    summary: `Submitted ${params.recordRef} for approval under rule "${matchedRule.name}"`,
    changes: {
      requestId: reqRowId,
      ruleId: matchedRule.id,
      ruleName: matchedRule.name,
      approverType: matchedRule.approverType,
      approverRole: matchedRule.approverRole,
      approverUserId: matchedRule.approverUserId,
    },
  });

  return {
    triggered: true,
    approvalStatus: 'pending',
    requestId: reqRowId,
    ruleName: matchedRule.name,
  };
}

// ==================== SANDBOXED NO-CODE AUTOMATION ENGINE ====================
const MAX_AUTOMATION_DEPTH = 3;
const MAX_ACTIONS_PER_CHAIN = 10;

// Strictly forbidden targets — automations can NEVER touch accounting or built-in ERP tables
const FORBIDDEN_AUTOMATION_TARGETS = new Set([
  'vouchers',
  'voucher_lines',
  'accounts',
  'purchase_bills',
  'purchase_bill_items',
  'purchase_bill_payments',
  'lrs',
  'diesel_entries',
  'vehicle_expenses',
  'customers',
  'suppliers',
  'vehicles',
  'drivers',
  'companies',
  'users',
  'user_company_roles',
]);

function interpolateTemplate(
  template: string,
  recordNumber: string,
  data: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (key === 'recordNumber') return recordNumber;
    const val = data[key];
    if (val === null || val === undefined) return '';
    return String(val);
  });
}

export interface AutomationExecutionContext {
  depth: number;
  visited: Set<string>;
  actionsRun: number;
  loopGuardTriggered: boolean;
}

export interface AutomationRunSummary {
  rulesExecuted: number;
  actionsExecuted: number;
  loopGuarded: boolean;
  updatedRecordData?: Record<string, unknown>;
}

export async function runSafeAutomationsForCustomRecord(params: {
  companyId: number;
  moduleId: number;
  moduleKey: string;
  moduleName: string;
  triggerEvent: AutomationTriggerEvent;
  record: {
    id: number;
    recordNumber: string;
    data: Record<string, unknown>;
    status: string;
    approvalStatus?: string;
  };
  previousData?: Record<string, unknown> | null;
  actor: { id: number; email: string };
  context?: AutomationExecutionContext;
}): Promise<AutomationRunSummary> {
  const ctx: AutomationExecutionContext = params.context || {
    depth: 0,
    visited: new Set<string>(),
    actionsRun: 0,
    loopGuardTriggered: false,
  };

  if (ctx.depth >= MAX_AUTOMATION_DEPTH || ctx.actionsRun >= MAX_ACTIONS_PER_CHAIN) {
    ctx.loopGuardTriggered = true;
    await logAudit({
      companyId: params.companyId,
      userId: params.actor.id,
      userEmail: params.actor.email,
      action: 'AUTOMATION_SKIPPED',
      entityType: 'automation_rule',
      entityId: params.record.id,
      summary: `Loop guard stopped chained automation at depth ${ctx.depth} for ${params.moduleName} ${params.record.recordNumber}`,
      changes: { depth: ctx.depth, actionsRun: ctx.actionsRun, triggerEvent: params.triggerEvent },
    });
    return { rulesExecuted: 0, actionsExecuted: 0, loopGuarded: true };
  }

  if (FORBIDDEN_AUTOMATION_TARGETS.has(params.moduleKey.toLowerCase())) {
    return { rulesExecuted: 0, actionsExecuted: 0, loopGuarded: false };
  }

  const rules = await db
    .select()
    .from(automationRules)
    .where(
      and(
        eq(automationRules.companyId, params.companyId),
        eq(automationRules.moduleKey, params.moduleKey),
        eq(automationRules.triggerEvent, params.triggerEvent),
        eq(automationRules.isActive, true)
      )
    )
    .orderBy(asc(automationRules.id));

  if (rules.length === 0) {
    return { rulesExecuted: 0, actionsExecuted: 0, loopGuarded: false };
  }

  const [sourceFields, sourceChildTables] = await Promise.all([
    db
      .select()
      .from(customModuleFields)
      .where(
        and(
          eq(customModuleFields.companyId, params.companyId),
          eq(customModuleFields.moduleId, params.moduleId)
        )
      ),
    loadChildTablesForModules(params.companyId, [params.moduleId]),
  ]);

  let currentData: Record<string, unknown> = { ...(params.record.data || {}) };
  let selfModified = false;
  let rulesExecuted = 0;
  let actionsExecuted = 0;

  for (const rule of rules) {
    const visitKey = `${rule.id}:${params.moduleId}:${params.record.id}`;
    if (ctx.visited.has(visitKey)) {
      ctx.loopGuardTriggered = true;
      await logAudit({
        companyId: params.companyId,
        userId: params.actor.id,
        userEmail: params.actor.email,
        action: 'AUTOMATION_SKIPPED',
        entityType: 'automation_rule',
        entityId: rule.id,
        summary: `Loop guard prevented re-running automation "${rule.name}" on ${params.record.recordNumber}`,
        changes: { ruleId: rule.id, recordId: params.record.id, depth: ctx.depth },
      });
      continue;
    }

    const evalValues: Record<string, unknown> = {
      ...currentData,
      __recordNumber: params.record.recordNumber,
      __status: params.record.status,
      __approvalStatus: params.record.approvalStatus || 'none',
    };

    const conds = Array.isArray(rule.conditions)
      ? (rule.conditions as unknown as RuleCondition[])
      : [];
    const matchMode = rule.conditionMatch === 'any' ? 'any' : 'all';
    if (!evaluateRuleConditionsList(matchMode, conds, evalValues)) {
      continue;
    }

    ctx.visited.add(visitKey);
    const actions = Array.isArray(rule.actions)
      ? (rule.actions as unknown as AutomationActionDef[])
      : [];
    const actionLog: Array<Record<string, unknown>> = [];

    for (const action of actions) {
      if (ctx.actionsRun >= MAX_ACTIONS_PER_CHAIN) {
        ctx.loopGuardTriggered = true;
        break;
      }

      if (action.type === 'update_self_field' && action.fieldKey) {
        const targetField = sourceFields.find(
          (f) => f.fieldKey === action.fieldKey && f.status === 'active'
        );
        if (!targetField || targetField.fieldType === 'formula' || targetField.fieldType === 'attachment') {
          continue;
        }
        const rawNext =
          action.valueMode === 'field' && action.value
            ? currentData[action.value]
            : interpolateTemplate(action.value ?? '', params.record.recordNumber, currentData);

        let coerced: unknown = rawNext;
        if (['number', 'decimal', 'currency'].includes(targetField.fieldType)) {
          const n = Number(rawNext);
          coerced = Number.isFinite(n) ? n : 0;
        } else if (targetField.fieldType === 'checkbox') {
          coerced = rawNext === true || String(rawNext).toLowerCase() === 'true' || rawNext === '1';
        }

        if (currentData[targetField.fieldKey] !== coerced) {
          currentData = { ...currentData, [targetField.fieldKey]: coerced };
          selfModified = true;
          ctx.actionsRun++;
          actionsExecuted++;
          actionLog.push({
            type: 'update_self_field',
            fieldKey: targetField.fieldKey,
            newValue: coerced,
          });
        }
      } else if (
        action.type === 'update_parent_custom_field' &&
        action.lookupFieldKey &&
        action.parentFieldKey
      ) {
        const lookupField = sourceFields.find(
          (f) =>
            f.fieldKey === action.lookupFieldKey &&
            f.fieldType === 'lookup' &&
            f.status === 'active'
        );
        const lcfg = lookupField?.lookupConfig as LookupFieldConfig | null;
        if (!lcfg || !lcfg.targetSource?.startsWith('custom:')) {
          continue; // Strictly custom modules only — never mutate built-in ERP records!
        }
        const parentModuleKey = lcfg.targetSource.slice('custom:'.length);
        if (FORBIDDEN_AUTOMATION_TARGETS.has(parentModuleKey.toLowerCase())) continue;

        const parentRecordId = Number(currentData[action.lookupFieldKey]);
        if (!Number.isInteger(parentRecordId) || parentRecordId <= 0) continue;

        const [parentMod] = await db
          .select()
          .from(customModules)
          .where(
            and(
              eq(customModules.companyId, params.companyId),
              eq(customModules.moduleKey, parentModuleKey),
              eq(customModules.status, 'active')
            )
          )
          .limit(1);
        if (!parentMod) continue;

        const [parentRec] = await db
          .select()
          .from(customModuleRecords)
          .where(
            and(
              eq(customModuleRecords.id, parentRecordId),
              eq(customModuleRecords.moduleId, parentMod.id),
              eq(customModuleRecords.companyId, params.companyId)
            )
          )
          .limit(1);
        if (!parentRec) continue;

        const parentFields = await db
          .select()
          .from(customModuleFields)
          .where(
            and(
              eq(customModuleFields.companyId, params.companyId),
              eq(customModuleFields.moduleId, parentMod.id),
              eq(customModuleFields.status, 'active')
            )
          );
        const pField = parentFields.find((f) => f.fieldKey === action.parentFieldKey);
        if (!pField || pField.fieldType === 'formula' || pField.fieldType === 'attachment') {
          continue;
        }

        const rawVal =
          action.parentValueMode === 'field' && action.parentValue
            ? currentData[action.parentValue]
            : interpolateTemplate(action.parentValue ?? '', params.record.recordNumber, currentData);

        let coerced: unknown = rawVal;
        if (['number', 'decimal', 'currency'].includes(pField.fieldType)) {
          const n = Number(rawVal);
          coerced = Number.isFinite(n) ? n : 0;
        } else if (pField.fieldType === 'checkbox') {
          coerced = rawVal === true || String(rawVal).toLowerCase() === 'true' || rawVal === '1';
        }

        const nextParentData = recomputeParentFormulas(
          parentFields as unknown as CustomModuleFieldDef[],
          { ...(parentRec.data || {}), [pField.fieldKey]: coerced },
          [],
          {}
        );

        await db
          .update(customModuleRecords)
          .set({ data: nextParentData, updatedAt: new Date() })
          .where(eq(customModuleRecords.id, parentRec.id));

        ctx.actionsRun++;
        actionsExecuted++;
        actionLog.push({
          type: 'update_parent_custom_field',
          parentModuleKey,
          parentRecordId: parentRec.id,
          parentRecordNumber: parentRec.recordNumber,
          fieldKey: pField.fieldKey,
          newValue: coerced,
        });
      } else if (action.type === 'create_custom_record' && action.targetModuleKey) {
        const targetKey = action.targetModuleKey.trim();
        if (FORBIDDEN_AUTOMATION_TARGETS.has(targetKey.toLowerCase())) continue;

        const [targetMod] = await db
          .select()
          .from(customModules)
          .where(
            and(
              eq(customModules.companyId, params.companyId),
              eq(customModules.moduleKey, targetKey),
              eq(customModules.status, 'active')
            )
          )
          .limit(1);
        if (!targetMod) continue;

        const [targetFields, targetTables] = await Promise.all([
          db
            .select()
            .from(customModuleFields)
            .where(
              and(
                eq(customModuleFields.companyId, params.companyId),
                eq(customModuleFields.moduleId, targetMod.id)
              )
            )
            .orderBy(asc(customModuleFields.sortOrder)),
          loadChildTablesForModules(params.companyId, [targetMod.id]),
        ]);

        const rawPayload: Record<string, unknown> = {};
        for (const mapping of action.fieldMappings || []) {
          if (!mapping.targetFieldKey) continue;
          if (mapping.sourceType === 'recordNumber') {
            rawPayload[mapping.targetFieldKey] = params.record.recordNumber;
          } else if (mapping.sourceType === 'field') {
            rawPayload[mapping.targetFieldKey] =
              mapping.value === '__recordId'
                ? String(params.record.id)
                : currentData[mapping.value] ?? '';
          } else {
            rawPayload[mapping.targetFieldKey] = interpolateTemplate(
              mapping.value || '',
              params.record.recordNumber,
              currentData
            );
          }
        }

        // Fill active field defaults for required fields if not mapped
        for (const tf of targetFields) {
          if (tf.status !== 'active') continue;
          if (
            (rawPayload[tf.fieldKey] === undefined || rawPayload[tf.fieldKey] === '') &&
            tf.defaultValue
          ) {
            rawPayload[tf.fieldKey] =
              tf.fieldType === 'date' && tf.defaultValue.toLowerCase() === 'today'
                ? new Date().toISOString().slice(0, 10)
                : tf.defaultValue;
          } else if (
            (rawPayload[tf.fieldKey] === undefined || rawPayload[tf.fieldKey] === '') &&
            tf.required &&
            tf.fieldType === 'date'
          ) {
            rawPayload[tf.fieldKey] = new Date().toISOString().slice(0, 10);
          }
        }

        const validation = await validateAndNormalizeRecordData({
          companyId: params.companyId,
          moduleId: targetMod.id,
          fields: targetFields,
          childTables: targetTables,
          rawInput: rawPayload,
          rawChildRows: {},
        });

        if (validation.error) {
          actionLog.push({
            type: 'create_custom_record',
            targetModuleKey: targetKey,
            skippedReason: validation.error,
          });
          continue;
        }

        const createdChild = await db.transaction(async (tx) => {
          const [freshMod] = await tx
            .select()
            .from(customModules)
            .where(eq(customModules.id, targetMod.id))
            .limit(1);
          let nextSeq = freshMod.nextNumber;
          let recNo = formatCustomRecordNumber(freshMod.numberPrefix, nextSeq);
          for (let i = 0; i < 20; i++) {
            const dup = await tx
              .select({ id: customModuleRecords.id })
              .from(customModuleRecords)
              .where(
                and(
                  eq(customModuleRecords.companyId, params.companyId),
                  eq(customModuleRecords.moduleId, freshMod.id),
                  eq(customModuleRecords.recordNumber, recNo)
                )
              )
              .limit(1);
            if (dup.length === 0) break;
            nextSeq++;
            recNo = formatCustomRecordNumber(freshMod.numberPrefix, nextSeq);
          }
          await tx
            .update(customModules)
            .set({ nextNumber: nextSeq + 1, updatedAt: new Date() })
            .where(eq(customModules.id, freshMod.id));

          const [inserted] = await tx
            .insert(customModuleRecords)
            .values({
              companyId: params.companyId,
              moduleId: freshMod.id,
              recordNumber: recNo,
              data: validation.data,
              status: 'active',
              approvalStatus: 'none',
              createdBy: params.actor.id,
              updatedBy: params.actor.id,
            })
            .returning();
          return inserted;
        });

        ctx.actionsRun++;
        actionsExecuted++;
        actionLog.push({
          type: 'create_custom_record',
          targetModuleKey: targetKey,
          createdRecordId: createdChild.id,
          createdRecordNumber: createdChild.recordNumber,
        });

        // Safely trigger downstream on_create automations with incremented depth & shared visited guard
        await runSafeAutomationsForCustomRecord({
          companyId: params.companyId,
          moduleId: targetMod.id,
          moduleKey: targetMod.moduleKey,
          moduleName: targetMod.name,
          triggerEvent: 'on_create',
          record: createdChild,
          actor: params.actor,
          context: {
            depth: ctx.depth + 1,
            visited: ctx.visited,
            actionsRun: ctx.actionsRun,
            loopGuardTriggered: ctx.loopGuardTriggered,
          },
        });
      } else if (action.type === 'create_notification') {
        const title = interpolateTemplate(
          action.notificationTitle || `Automation Alert: ${rule.name}`,
          params.record.recordNumber,
          currentData
        ).slice(0, 180);
        const message = interpolateTemplate(
          action.notificationMessage ||
            `${params.moduleName} record ${params.record.recordNumber} triggered "${rule.name}".`,
          params.record.recordNumber,
          currentData
        ).slice(0, 500);

        await db.insert(inAppNotifications).values({
          companyId: params.companyId,
          recipientUserId:
            action.recipientType === 'user' && action.recipientUserId
              ? action.recipientUserId
              : null,
          recipientRole:
            action.recipientType !== 'user' ? action.recipientRole || 'company_owner' : null,
          title,
          message,
          category: 'automation',
          entityType: `custom_${params.moduleKey}`,
          entityId: String(params.record.id),
        });

        ctx.actionsRun++;
        actionsExecuted++;
        actionLog.push({
          type: 'create_notification',
          recipientType: action.recipientType || 'role',
          recipientRole: action.recipientRole || null,
          recipientUserId: action.recipientUserId || null,
          title,
        });
      }
    }

    if (actionLog.length > 0) {
      rulesExecuted++;
      await db
        .update(automationRules)
        .set({
          executionCount: sql`${automationRules.executionCount} + 1`,
          lastExecutedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(automationRules.id, rule.id));

      await logAudit({
        companyId: params.companyId,
        userId: params.actor.id,
        userEmail: params.actor.email,
        action: 'AUTOMATION_RUN',
        entityType: 'automation_rule',
        entityId: rule.id,
        summary: `Automation "${rule.name}" ran on ${params.moduleName} ${params.record.recordNumber} (${actionLog.length} action${actionLog.length === 1 ? '' : 's'})`,
        changes: {
          ruleId: rule.id,
          ruleName: rule.name,
          moduleKey: params.moduleKey,
          triggerEvent: params.triggerEvent,
          recordId: params.record.id,
          recordNumber: params.record.recordNumber,
          depth: ctx.depth,
          actions: actionLog,
        },
      });
    }
  }

  if (selfModified) {
    // Recompute any dependent parent formulas cleanly
    const recomputed = recomputeParentFormulas(
      sourceFields as unknown as CustomModuleFieldDef[],
      currentData,
      [],
      {}
    );
    await db
      .update(customModuleRecords)
      .set({ data: recomputed, updatedAt: new Date() })
      .where(
        and(
          eq(customModuleRecords.id, params.record.id),
          eq(customModuleRecords.companyId, params.companyId)
        )
      );
    currentData = recomputed;
  }

  return {
    rulesExecuted,
    actionsExecuted,
    loopGuarded: ctx.loopGuardTriggered,
    updatedRecordData: selfModified ? currentData : undefined,
  };
}

/**
 * Helper to detect if any status-like field (select field or field containing "status"/"stage"/"state")
 * changed between previous and next record payloads so `on_status_changed` fires cleanly.
 */
export function detectStatusFieldChanged(
  fields: Array<{ fieldKey: string; fieldType: string }>,
  previousData: Record<string, unknown>,
  nextData: Record<string, unknown>
): boolean {
  for (const f of fields) {
    const isStatusLike =
      f.fieldType === 'select' ||
      /status|stage|state/i.test(f.fieldKey);
    if (!isStatusLike) continue;
    const prevVal = previousData?.[f.fieldKey] ?? '';
    const nextVal = nextData?.[f.fieldKey] ?? '';
    if (String(prevVal) !== String(nextVal)) {
      return true;
    }
  }
  return false;
}
