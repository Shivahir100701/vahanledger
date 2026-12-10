import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Edit3,
  Plus,
  ShieldAlert,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types';
import { CustomModuleDef } from '../shared/dev-tools-types';
import {
  AUTOMATION_TRIGGER_OPTIONS,
  AutomationActionDef,
  AutomationActionType,
  AutomationRuleDef,
  AutomationTriggerEvent,
  CONDITION_OPERATORS,
  ConditionOperator,
  RuleCondition,
} from '../shared/phase3-types';
import { ConfirmModal } from './ConfirmModal';

interface AuditTraceItem {
  id: number;
  action: string;
  entityType: string;
  summary: string;
  createdAt: string;
}

interface AutomationFormState {
  id?: number;
  name: string;
  description: string;
  moduleKey: string;
  triggerEvent: AutomationTriggerEvent;
  conditionMatch: 'all' | 'any';
  conditions: RuleCondition[];
  actions: AutomationActionDef[];
  isActive: boolean;
}

const ACTION_TYPE_OPTIONS: Array<{ value: AutomationActionType; label: string }> = [
  { value: 'update_self_field', label: 'Update a field on this record' },
  { value: 'update_parent_custom_field', label: 'Update a field on linked Custom Module record' },
  { value: 'create_custom_record', label: 'Create follow-up record in a Custom Module' },
  { value: 'create_notification', label: 'Send in-app notification alert' },
];

function createEmptyAction(): AutomationActionDef {
  return {
    type: 'update_self_field',
    fieldKey: '',
    valueMode: 'static',
    value: '',
  };
}

export function AutomationRulesPanel({
  customModules,
}: {
  customModules: CustomModuleDef[];
}) {
  const activeModules = useMemo(
    () => customModules.filter((m) => m.status === 'active'),
    [customModules]
  );

  const [rules, setRules] = useState<AutomationRuleDef[]>([]);
  const [recentLogs, setRecentLogs] = useState<AuditTraceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AutomationRuleDef | null>(null);

  const [form, setForm] = useState<AutomationFormState>({
    name: '',
    description: '',
    moduleKey: '',
    triggerEvent: 'on_create',
    conditionMatch: 'all',
    conditions: [],
    actions: [createEmptyAction()],
    isActive: true,
  });

  const loadRules = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<{ rules: AutomationRuleDef[]; recentLogs: AuditTraceItem[] }>(
        '/api/automations/rules'
      );
      setRules(data.rules || []);
      setRecentLogs(data.recentLogs || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load automation rules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const selectedSourceMod = useMemo(
    () => customModules.find((m) => m.moduleKey === form.moduleKey),
    [customModules, form.moduleKey]
  );

  const sourceFields = useMemo(
    () => (selectedSourceMod?.fields || []).filter((f) => f.status === 'active'),
    [selectedSourceMod]
  );

  const customLookupFields = useMemo(
    () =>
      sourceFields.filter(
        (f) =>
          f.fieldType === 'lookup' &&
          typeof f.lookupConfig?.targetSource === 'string' &&
          f.lookupConfig.targetSource.startsWith('custom:')
      ),
    [sourceFields]
  );

  const openCreateModal = () => {
    const firstKey = activeModules[0]?.moduleKey || '';
    setForm({
      name: '',
      description: '',
      moduleKey: firstKey,
      triggerEvent: 'on_approved',
      conditionMatch: 'all',
      conditions: [],
      actions: [createEmptyAction()],
      isActive: true,
    });
    setEditorOpen(true);
  };

  const openEditModal = (rule: AutomationRuleDef) => {
    setForm({
      id: rule.id,
      name: rule.name,
      description: rule.description || '',
      moduleKey: rule.moduleKey,
      triggerEvent: rule.triggerEvent,
      conditionMatch: rule.conditionMatch,
      conditions: rule.conditions || [],
      actions: rule.actions && rule.actions.length > 0 ? rule.actions : [createEmptyAction()],
      isActive: rule.isActive,
    });
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setNotice(null);

      const cleanConditions = form.conditions.filter((c) => c.fieldKey.trim().length > 0);
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        moduleKey: form.moduleKey,
        triggerEvent: form.triggerEvent,
        conditionMatch: form.conditionMatch,
        conditions: cleanConditions,
        actions: form.actions,
        isActive: form.isActive,
      };

      if (form.id) {
        await apiRequest(`/api/automations/rules/${form.id}`, { method: 'PUT', body: payload });
        setNotice(`Updated automation rule "${payload.name}".`);
      } else {
        await apiRequest('/api/automations/rules', { method: 'POST', body: payload });
        setNotice(`Created sandboxed automation rule "${payload.name}".`);
      }
      setEditorOpen(false);
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to save automation rule');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (rule: AutomationRuleDef) => {
    try {
      await apiRequest(`/api/automations/rules/${rule.id}`, {
        method: 'PUT',
        body: { ...rule, isActive: !rule.isActive },
      });
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to toggle rule');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/automations/rules/${deleteTarget.id}`, { method: 'DELETE' });
      setNotice(`Deleted automation rule "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete automation rule');
    }
  };

  const updateActionAt = (idx: number, patch: Partial<AutomationActionDef>) => {
    const next = [...form.actions];
    next[idx] = { ...next[idx], ...patch };
    setForm({ ...form, actions: next });
  };

  return (
    <div className="space-y-5">
      {/* Guardrails Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">
              Sandboxed No-Code Automations (When → If → Then)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Zero arbitrary code or SQL. Automatic loop &amp; recursion protection (max depth 3, max 10 actions). Accounting vouchers, ledgers, purchase bills, and LR freight/GST are permanently protected.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={activeModules.length === 0}
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Automation Rule</span>
        </button>
      </div>

      {activeModules.length === 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            Create at least one active Custom Module first. No-code automations run exclusively on Custom Modules to protect built-in accounting and freight integrity.
          </span>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold">
            &times;
          </button>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer font-bold">
            &times;
          </button>
        </div>
      )}

      {/* Rules Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading automation rules...</div>
        ) : rules.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Zap className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">No automation rules yet</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Automate routine custom module steps such as updating statuses on approval, creating follow-up custom records, or alerting managers.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Rule Name</th>
                  <th className="py-3 px-3">Custom Module</th>
                  <th className="py-3 px-3">When (Trigger)</th>
                  <th className="py-3 px-3">Actions</th>
                  <th className="py-3 px-3 text-right">Runs</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map((rule) => {
                  const mod = customModules.find((m) => m.moduleKey === rule.moduleKey);
                  const trig = AUTOMATION_TRIGGER_OPTIONS.find((t) => t.value === rule.triggerEvent);
                  return (
                    <tr key={rule.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{rule.name}</div>
                        {rule.description && (
                          <div className="text-[11px] text-slate-500">{rule.description}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-700">
                        {mod?.name || rule.moduleKey}
                      </td>
                      <td className="py-3 px-3 text-slate-600">{trig?.label || rule.triggerEvent}</td>
                      <td className="py-3 px-3 text-slate-600">
                        {rule.actions.map((a) => a.type.replace(/_/g, ' ')).join(', ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {rule.executionCount}
                      </td>
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(rule)}
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer ${
                            rule.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {rule.isActive ? 'Active' : 'Paused'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(rule)}
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="Edit automation"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(rule)}
                            className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                            title="Delete automation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Automation Execution Audit Trace */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-slate-500" />
            <h3 className="text-xs font-bold text-slate-900">Recent Automation Activity (Audit Trace)</h3>
          </div>
          <span className="text-[11px] text-slate-400">Latest {recentLogs.length} executions</span>
        </div>
        {recentLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No automation executions logged yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
            {recentLogs.map((log) => (
              <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span
                    className={`inline-block mr-2 font-mono text-[10px] font-bold ${
                      log.action === 'AUTOMATION_SKIPPED' ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {log.action}
                  </span>
                  <span className="text-slate-700">{log.summary}</span>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                  {new Date(log.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rule Builder Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden my-6">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {form.id ? 'Edit Automation Rule' : 'Create Sandboxed Automation Rule'}
                </h3>
                <p className="text-xs text-slate-500">
                  Define When (Trigger) → If (Optional Conditions) → Then (Safe Approved Actions).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-5 text-xs max-h-[78vh] overflow-y-auto">
              {/* Step 1: Rule Metadata + Trigger */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rule Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Mark Settled & Notify Manager on Approval"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Source Custom Module *</label>
                  <select
                    required
                    value={form.moduleKey}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        moduleKey: e.target.value,
                        conditions: [],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {activeModules.map((m) => (
                      <option key={m.moduleKey} value={m.moduleKey}>
                        {m.name} ({m.moduleKey})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">WHEN (Trigger Event) *</label>
                  <select
                    value={form.triggerEvent}
                    onChange={(e) =>
                      setForm({ ...form, triggerEvent: e.target.value as AutomationTriggerEvent })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {AUTOMATION_TRIGGER_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Optional purpose note"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              {/* Step 2: IF Conditions */}
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">IF (Optional Conditions)</span>
                  <div className="flex items-center gap-2">
                    <select
                      value={form.conditionMatch}
                      onChange={(e) =>
                        setForm({ ...form, conditionMatch: e.target.value as 'all' | 'any' })
                      }
                      className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                    >
                      <option value="all">Match ALL (AND)</option>
                      <option value="any">Match ANY (OR)</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          conditions: [
                            ...form.conditions,
                            { fieldKey: sourceFields[0]?.fieldKey || '', operator: 'equals', value: '' },
                          ],
                        })
                      }
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Add Condition
                    </button>
                  </div>
                </div>
                {form.conditions.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    No conditions — runs on every matching trigger event.
                  </p>
                ) : (
                  form.conditions.map((cond, idx) => {
                    const opMeta = CONDITION_OPERATORS.find((o) => o.value === cond.operator);
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          value={cond.fieldKey}
                          onChange={(e) => {
                            const next = [...form.conditions];
                            next[idx] = { ...cond, fieldKey: e.target.value };
                            setForm({ ...form, conditions: next });
                          }}
                          className="col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white"
                        >
                          <option value="">Select field...</option>
                          {sourceFields.map((f) => (
                            <option key={f.fieldKey} value={f.fieldKey}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={cond.operator}
                          onChange={(e) => {
                            const next = [...form.conditions];
                            next[idx] = { ...cond, operator: e.target.value as ConditionOperator };
                            setForm({ ...form, conditions: next });
                          }}
                          className="col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white"
                        >
                          {CONDITION_OPERATORS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <input
                          disabled={!opMeta?.needsValue}
                          value={cond.value || ''}
                          onChange={(e) => {
                            const next = [...form.conditions];
                            next[idx] = { ...cond, value: e.target.value };
                            setForm({ ...form, conditions: next });
                          }}
                          placeholder="Value"
                          className="col-span-3 px-2 py-1.5 rounded border border-slate-300 bg-white disabled:bg-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              conditions: form.conditions.filter((_, i) => i !== idx),
                            })
                          }
                          className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Step 3: THEN Safe Actions */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">THEN (Approved Safe Actions, max 5)</span>
                  {form.actions.length < 5 && (
                    <button
                      type="button"
                      onClick={() =>
                        setForm({ ...form, actions: [...form.actions, createEmptyAction()] })
                      }
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Add Action
                    </button>
                  )}
                </div>

                {form.actions.map((action, idx) => {
                  const targetCreateMod =
                    action.type === 'create_custom_record'
                      ? activeModules.find((m) => m.moduleKey === action.targetModuleKey)
                      : undefined;
                  const parentLookup =
                    action.type === 'update_parent_custom_field'
                      ? customLookupFields.find((f) => f.fieldKey === action.lookupFieldKey)
                      : undefined;
                  const parentModKey =
                    typeof parentLookup?.lookupConfig?.targetSource === 'string'
                      ? parentLookup.lookupConfig.targetSource.replace(/^custom:/, '')
                      : '';
                  const parentMod = customModules.find((m) => m.moduleKey === parentModKey);

                  return (
                    <div
                      key={idx}
                      className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1">
                          <span className="font-mono text-[11px] font-bold text-slate-500">
                            #{idx + 1}
                          </span>
                          <select
                            value={action.type}
                            onChange={(e) => {
                              const nextType = e.target.value as AutomationActionType;
                              if (nextType === 'create_notification') {
                                updateActionAt(idx, {
                                  type: nextType,
                                  recipientType: 'role',
                                  recipientRole: 'company_owner',
                                  notificationTitle: 'Record Update Alert',
                                  notificationMessage: 'Record {{recordNumber}} triggered automation.',
                                });
                              } else if (nextType === 'create_custom_record') {
                                updateActionAt(idx, {
                                  type: nextType,
                                  targetModuleKey: activeModules[0]?.moduleKey || '',
                                  fieldMappings: [
                                    { targetFieldKey: '', sourceType: 'static', value: '' },
                                  ],
                                });
                              } else if (nextType === 'update_parent_custom_field') {
                                updateActionAt(idx, {
                                  type: nextType,
                                  lookupFieldKey: customLookupFields[0]?.fieldKey || '',
                                  parentFieldKey: '',
                                  parentValueMode: 'static',
                                  parentValue: '',
                                });
                              } else {
                                updateActionAt(idx, {
                                  type: 'update_self_field',
                                  fieldKey: sourceFields[0]?.fieldKey || '',
                                  valueMode: 'static',
                                  value: '',
                                });
                              }
                            }}
                            className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold"
                          >
                            {ACTION_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        {form.actions.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setForm({
                                ...form,
                                actions: form.actions.filter((_, i) => i !== idx),
                              })
                            }
                            className="text-red-500 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {action.type === 'update_self_field' && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <select
                            value={action.fieldKey || ''}
                            onChange={(e) => updateActionAt(idx, { fieldKey: e.target.value })}
                            className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                          >
                            <option value="">Target field...</option>
                            {sourceFields
                              .filter((f) => f.fieldType !== 'formula')
                              .map((f) => (
                                <option key={f.fieldKey} value={f.fieldKey}>
                                  {f.label}
                                </option>
                              ))}
                          </select>
                          <select
                            value={action.valueMode || 'static'}
                            onChange={(e) =>
                              updateActionAt(idx, {
                                valueMode: e.target.value as 'static' | 'field',
                              })
                            }
                            className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                          >
                            <option value="static">Set fixed value</option>
                            <option value="field">Copy from another field</option>
                          </select>
                          {action.valueMode === 'field' ? (
                            <select
                              value={action.value || ''}
                              onChange={(e) => updateActionAt(idx, { value: e.target.value })}
                              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              <option value="">Source field...</option>
                              {sourceFields.map((f) => (
                                <option key={f.fieldKey} value={f.fieldKey}>
                                  {f.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              value={action.value || ''}
                              onChange={(e) => updateActionAt(idx, { value: e.target.value })}
                              placeholder="New value (e.g. Approved / Paid)"
                              className="px-2.5 py-1.5 rounded border border-slate-300"
                            />
                          )}
                        </div>
                      )}

                      {action.type === 'update_parent_custom_field' && (
                        <div className="space-y-2">
                          {customLookupFields.length === 0 ? (
                            <p className="text-[11px] text-amber-700">
                              This module has no lookup field pointing to another Custom Module.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                value={action.lookupFieldKey || ''}
                                onChange={(e) =>
                                  updateActionAt(idx, { lookupFieldKey: e.target.value })
                                }
                                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                              >
                                <option value="">Linked lookup field...</option>
                                {customLookupFields.map((f) => (
                                  <option key={f.fieldKey} value={f.fieldKey}>
                                    {f.label}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={action.parentFieldKey || ''}
                                onChange={(e) =>
                                  updateActionAt(idx, { parentFieldKey: e.target.value })
                                }
                                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                              >
                                <option value="">Parent module field...</option>
                                {(parentMod?.fields || [])
                                  .filter((f) => f.status === 'active' && f.fieldType !== 'formula')
                                  .map((f) => (
                                    <option key={f.fieldKey} value={f.fieldKey}>
                                      {f.label}
                                    </option>
                                  ))}
                              </select>
                              <input
                                value={action.parentValue || ''}
                                onChange={(e) =>
                                  updateActionAt(idx, {
                                    parentValueMode: 'static',
                                    parentValue: e.target.value,
                                  })
                                }
                                placeholder="Value to set on parent"
                                className="px-2.5 py-1.5 rounded border border-slate-300"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {action.type === 'create_custom_record' && (
                        <div className="space-y-2">
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Destination Custom Module
                            </label>
                            <select
                              value={action.targetModuleKey || ''}
                              onChange={(e) =>
                                updateActionAt(idx, {
                                  targetModuleKey: e.target.value,
                                  fieldMappings: [
                                    { targetFieldKey: '', sourceType: 'static', value: '' },
                                  ],
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              <option value="">Choose custom module...</option>
                              {activeModules.map((m) => (
                                <option key={m.moduleKey} value={m.moduleKey}>
                                  {m.name} ({m.moduleKey})
                                </option>
                              ))}
                            </select>
                          </div>

                          {(action.fieldMappings || []).map((fm, mIdx) => (
                            <div key={mIdx} className="grid grid-cols-12 gap-2 items-center">
                              <select
                                value={fm.targetFieldKey}
                                onChange={(e) => {
                                  const nextMaps = [...(action.fieldMappings || [])];
                                  nextMaps[mIdx] = { ...fm, targetFieldKey: e.target.value };
                                  updateActionAt(idx, { fieldMappings: nextMaps });
                                }}
                                className="col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white"
                              >
                                <option value="">Target field...</option>
                                {(targetCreateMod?.fields || [])
                                  .filter((f) => f.status === 'active' && f.fieldType !== 'formula')
                                  .map((f) => (
                                    <option key={f.fieldKey} value={f.fieldKey}>
                                      {f.label}
                                    </option>
                                  ))}
                              </select>
                              <select
                                value={fm.sourceType}
                                onChange={(e) => {
                                  const nextMaps = [...(action.fieldMappings || [])];
                                  nextMaps[mIdx] = {
                                    ...fm,
                                    sourceType: e.target.value as 'static' | 'field' | 'recordNumber',
                                  };
                                  updateActionAt(idx, { fieldMappings: nextMaps });
                                }}
                                className="col-span-3 px-2 py-1.5 rounded border border-slate-300 bg-white"
                              >
                                <option value="static">Fixed text</option>
                                <option value="field">Source field</option>
                                <option value="recordNumber">Source Record #</option>
                              </select>
                              {fm.sourceType === 'field' ? (
                                <select
                                  value={fm.value}
                                  onChange={(e) => {
                                    const nextMaps = [...(action.fieldMappings || [])];
                                    nextMaps[mIdx] = { ...fm, value: e.target.value };
                                    updateActionAt(idx, { fieldMappings: nextMaps });
                                  }}
                                  className="col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white"
                                >
                                  <option value="">Source field...</option>
                                  {sourceFields.map((f) => (
                                    <option key={f.fieldKey} value={f.fieldKey}>
                                      {f.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  disabled={fm.sourceType === 'recordNumber'}
                                  value={fm.sourceType === 'recordNumber' ? '{{recordNumber}}' : fm.value}
                                  onChange={(e) => {
                                    const nextMaps = [...(action.fieldMappings || [])];
                                    nextMaps[mIdx] = { ...fm, value: e.target.value };
                                    updateActionAt(idx, { fieldMappings: nextMaps });
                                  }}
                                  placeholder="Value"
                                  className="col-span-4 px-2 py-1.5 rounded border border-slate-300 disabled:bg-slate-100"
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const nextMaps = (action.fieldMappings || []).filter(
                                    (_, i) => i !== mIdx
                                  );
                                  updateActionAt(idx, { fieldMappings: nextMaps });
                                }}
                                className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer flex justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              updateActionAt(idx, {
                                fieldMappings: [
                                  ...(action.fieldMappings || []),
                                  { targetFieldKey: '', sourceType: 'static', value: '' },
                                ],
                              })
                            }
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            + Map Field
                          </button>
                        </div>
                      )}

                      {action.type === 'create_notification' && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              value={action.recipientRole || 'company_owner'}
                              onChange={(e) =>
                                updateActionAt(idx, {
                                  recipientType: 'role',
                                  recipientRole: e.target.value as RoleKey,
                                })
                              }
                              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                            >
                              {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).map((rk) => (
                                <option key={rk} value={rk}>
                                  Notify Role: {ROLE_DEFINITIONS[rk].label}
                                </option>
                              ))}
                            </select>
                            <input
                              value={action.notificationTitle || ''}
                              onChange={(e) =>
                                updateActionAt(idx, { notificationTitle: e.target.value })
                              }
                              placeholder="Alert title"
                              className="px-2.5 py-1.5 rounded border border-slate-300"
                            />
                          </div>
                          <input
                            value={action.notificationMessage || ''}
                            onChange={(e) =>
                              updateActionAt(idx, { notificationMessage: e.target.value })
                            }
                            placeholder="Message (supports {{recordNumber}} and {{fieldKey}} placeholders)"
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="accent-blue-700"
                />
                <span className="font-medium text-slate-700">Automation Active</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {saving ? 'Saving...' : form.id ? 'Update Automation' : 'Save Automation Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Automation Rule?"
        description={`Delete "${deleteTarget?.name || ''}"? Historical audit logs will be preserved.`}
        confirmLabel="Delete Rule"
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
