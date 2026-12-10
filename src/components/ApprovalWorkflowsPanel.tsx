import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Edit3,
  Inbox,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types';
import { CustomModuleDef } from '../shared/dev-tools-types';
import {
  ApprovalRequestItem,
  ApprovalRuleDef,
  ApprovalTargetType,
  BUILTIN_APPROVAL_TARGETS,
  CONDITION_OPERATORS,
  ConditionOperator,
  RuleCondition,
} from '../shared/phase3-types';
import { ConfirmModal } from './ConfirmModal';

interface TeamMemberOption {
  userId: number;
  fullName: string;
  email: string;
  role: string;
}

interface RuleFormState {
  id?: number;
  name: string;
  description: string;
  targetType: ApprovalTargetType;
  targetModuleKey: string;
  conditionMode: 'always' | 'conditions';
  conditionMatch: 'all' | 'any';
  conditions: RuleCondition[];
  approverType: 'role' | 'user';
  approverRole: RoleKey;
  approverUserId: number | '';
  lockOnPending: boolean;
  isActive: boolean;
}

const DEFAULT_RULE_FORM: RuleFormState = {
  name: '',
  description: '',
  targetType: 'custom_module',
  targetModuleKey: '',
  conditionMode: 'conditions',
  conditionMatch: 'all',
  conditions: [{ fieldKey: '', operator: 'gt', value: '50000' }],
  approverType: 'role',
  approverRole: 'company_owner',
  approverUserId: '',
  lockOnPending: true,
  isActive: true,
};

function formatStatusLabel(status: string) {
  if (status === 'pending') return 'Pending Approval';
  if (status === 'approved') return 'Approved';
  if (status === 'rejected') return 'Rejected';
  return status;
}

function statusBadgeClass(status: string) {
  if (status === 'pending') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (status === 'approved') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (status === 'rejected') return 'bg-red-50 text-red-700 border-red-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function ApproverInboxView({ embedded = false }: { embedded?: boolean }) {
  const { erp } = useAuth();
  const [items, setItems] = useState<ApprovalRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [decisionModal, setDecisionModal] = useState<{
    item: ApprovalRequestItem;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadInbox = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<ApprovalRequestItem[]>(
        `/api/approvals/inbox?status=${encodeURIComponent(statusFilter)}`
      );
      setItems(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Approver Inbox');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox, erp?.activeCompany.id]);

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModal) return;
    try {
      setSubmitting(true);
      setError(null);
      setNotice(null);
      await apiRequest(`/api/approvals/requests/${decisionModal.item.id}/decide`, {
        method: 'POST',
        body: {
          decision: decisionModal.decision,
          note: decisionNote.trim() || undefined,
        },
      });
      setNotice(
        `${decisionModal.item.recordRef} (${decisionModal.item.targetModuleName}) marked as ${decisionModal.decision}.`
      );
      setDecisionModal(null);
      setDecisionNote('');
      await loadInbox();
      window.dispatchEvent(new CustomEvent('vahanledger_approvals_changed'));
    } catch (err: any) {
      setError(err?.message || 'Could not process approval decision');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingActionable = useMemo(
    () => items.filter((i) => i.status === 'pending' && i.canCurrentUserDecide).length,
    [items]
  );

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 tracking-tight">
              Approver Inbox
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Review locked records awaiting approval across custom modules and high-value ERP gates. Every decision is audit-logged.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadInbox()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer whitespace-nowrap shrink-0 self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Inbox</span>
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
        <div className="flex items-center gap-1.5">
          {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {st === 'all' ? 'All History' : st.charAt(0).toUpperCase() + st.slice(1)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
          <span>
            Showing <strong className="text-slate-900">{items.length}</strong> request(s)
          </span>
          {statusFilter === 'pending' && (
            <span className="text-amber-700 font-semibold">
              {pendingActionable} awaiting your action
            </span>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold">
            &times;
          </button>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer font-bold">
            &times;
          </button>
        </div>
      )}

      {/* Inbox List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading approval requests...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {statusFilter === 'pending' ? 'No pending approvals' : 'No matching approval records'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              When a custom module record or high-value transaction matches an active approval rule, it will appear here and remain locked until approved or rejected.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {items.map((item) => {
              const snapshotEntries = Object.entries(item.recordSnapshot || {})
                .filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== '')
                .slice(0, 6);
              return (
                <div
                  key={item.id}
                  className="p-4 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {item.recordRef}
                      </span>
                      <span className="text-xs font-semibold text-slate-700">
                        {item.targetModuleName}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadgeClass(
                          item.status
                        )}`}
                      >
                        {item.status === 'pending' && <Clock className="w-3 h-3" />}
                        {item.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                        {item.status === 'rejected' && <XCircle className="w-3 h-3" />}
                        {formatStatusLabel(item.status)}
                      </span>
                    </div>

                    <div className="text-xs text-slate-700">{item.recordSummary}</div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span>Rule: {item.ruleName}</span>
                      <span>Requested by: {item.requestedByEmail}</span>
                      <span>
                        Submitted: {new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                      </span>
                      <span>
                        Assigned to:{' '}
                        {item.approverType === 'user'
                          ? `Assigned User #${item.approverUserId}`
                          : item.approverRole && item.approverRole in ROLE_DEFINITIONS
                          ? ROLE_DEFINITIONS[item.approverRole].label
                          : item.approverRole || 'Company Owner'}
                      </span>
                    </div>

                    {snapshotEntries.length > 0 && (
                      <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                        {snapshotEntries.map(([k, v]) => (
                          <div key={k} className="text-[11px]">
                            <span className="text-slate-400 mr-1.5">{k}:</span>
                            <span className="font-medium text-slate-800 break-words">
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {item.status !== 'pending' && (
                      <div className="text-[11px] text-slate-600 pt-1">
                        Decision by <span className="font-semibold">{item.decidedByEmail || 'Approver'}</span>
                        {item.decidedAt && (
                          <> on {new Date(item.decidedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</>
                        )}
                        {item.decisionNote ? ` — Note: "${item.decisionNote}"` : ''}
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'pending' && item.canCurrentUserDecide ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setDecisionModal({ item, decision: 'approved' });
                            setDecisionNote('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDecisionModal({ item, decision: 'rejected' });
                            setDecisionNote('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-50 cursor-pointer whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : item.status === 'pending' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                        <Lock className="w-3.5 h-3.5 text-amber-600" />
                        Awaiting assigned approver
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Decision Note Modal */}
      {decisionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {decisionModal.decision === 'approved' ? 'Confirm Approval' : 'Confirm Rejection'}
              </h3>
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDecision} className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-mono font-bold text-slate-900">
                  {decisionModal.item.recordRef} · {decisionModal.item.targetModuleName}
                </div>
                <div className="text-slate-600">{decisionModal.item.recordSummary}</div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Decision Note {decisionModal.decision === 'rejected' ? '(Recommended)' : '(Optional)'}
                </label>
                <textarea
                  rows={3}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder={
                    decisionModal.decision === 'approved'
                      ? 'e.g. Verified bill and rate — approved for processing.'
                      : 'e.g. Please attach supporting invoice before resubmitting.'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDecisionModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`px-4 py-2 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                    decisionModal.decision === 'approved'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {submitting
                    ? 'Saving...'
                    : decisionModal.decision === 'approved'
                    ? 'Approve & Unlock Record'
                    : 'Reject Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function ApprovalWorkflowsPanel({
  customModules,
}: {
  customModules: CustomModuleDef[];
}) {
  const [subTab, setSubTab] = useState<'rules' | 'inbox'>('rules');
  const [rules, setRules] = useState<ApprovalRuleDef[]>([]);
  const [team, setTeam] = useState<TeamMemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<RuleFormState>(DEFAULT_RULE_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalRuleDef | null>(null);

  const loadRules = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiRequest<{ rules: ApprovalRuleDef[]; team: TeamMemberOption[] }>(
        '/api/approvals/rules'
      );
      setRules(data.rules || []);
      setTeam(data.team || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load approval rules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const activeCustomModules = useMemo(
    () => customModules.filter((m) => m.status === 'active'),
    [customModules]
  );

  const targetFieldOptions = useMemo(() => {
    if (form.targetType === 'custom_module') {
      const mod = customModules.find((m) => m.moduleKey === form.targetModuleKey);
      return (mod?.fields || [])
        .filter((f) => f.status === 'active')
        .map((f) => ({ fieldKey: f.fieldKey, label: f.label }));
    }
    const builtin = BUILTIN_APPROVAL_TARGETS.find((b) => b.targetType === form.targetType);
    return (builtin?.fields || []).map((f) => ({ fieldKey: f.fieldKey, label: f.label }));
  }, [form.targetType, form.targetModuleKey, customModules]);

  const openCreateModal = () => {
    const firstModKey = activeCustomModules[0]?.moduleKey || '';
    setForm({
      ...DEFAULT_RULE_FORM,
      targetType: firstModKey ? 'custom_module' : 'builtin_expense',
      targetModuleKey: firstModKey || 'vehicle_expense',
      conditions: [
        {
          fieldKey: firstModKey ? '' : 'amount',
          operator: 'gt',
          value: '50000',
        },
      ],
    });
    setEditorOpen(true);
  };

  const openEditModal = (rule: ApprovalRuleDef) => {
    setForm({
      id: rule.id,
      name: rule.name,
      description: rule.description || '',
      targetType: rule.targetType,
      targetModuleKey: rule.targetModuleKey,
      conditionMode: rule.conditionMode,
      conditionMatch: rule.conditionMatch,
      conditions:
        rule.conditions && rule.conditions.length > 0
          ? rule.conditions
          : [{ fieldKey: '', operator: 'gt', value: '' }],
      approverType: rule.approverType,
      approverRole: (rule.approverRole || 'company_owner') as RoleKey,
      approverUserId: rule.approverUserId ?? '',
      lockOnPending: rule.lockOnPending,
      isActive: rule.isActive,
    });
    setEditorOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setNotice(null);

      const cleanConditions =
        form.conditionMode === 'conditions'
          ? form.conditions.filter((c) => c.fieldKey.trim().length > 0)
          : [];

      if (form.conditionMode === 'conditions' && cleanConditions.length === 0) {
        setError('Add at least one valid field condition, or switch to "Always require approval".');
        setSaving(false);
        return;
      }

      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        targetType: form.targetType,
        targetModuleKey: form.targetModuleKey,
        conditionMode: form.conditionMode,
        conditionMatch: form.conditionMatch,
        conditions: cleanConditions,
        approverType: form.approverType,
        approverRole: form.approverType === 'role' ? form.approverRole : null,
        approverUserId:
          form.approverType === 'user' && form.approverUserId ? Number(form.approverUserId) : null,
        lockOnPending: form.lockOnPending,
        isActive: form.isActive,
      };

      if (form.id) {
        await apiRequest(`/api/approvals/rules/${form.id}`, { method: 'PUT', body: payload });
        setNotice(`Updated approval rule "${payload.name}".`);
      } else {
        await apiRequest('/api/approvals/rules', { method: 'POST', body: payload });
        setNotice(`Created approval rule "${payload.name}".`);
      }
      setEditorOpen(false);
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to save approval rule');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (rule: ApprovalRuleDef) => {
    try {
      await apiRequest(`/api/approvals/rules/${rule.id}`, {
        method: 'PUT',
        body: {
          ...rule,
          isActive: !rule.isActive,
        },
      });
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to toggle rule status');
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/approvals/rules/${deleteTarget.id}`, { method: 'DELETE' });
      setNotice(`Deleted approval rule "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete approval rule');
    }
  };

  const resolveModuleLabel = (rule: ApprovalRuleDef) => {
    if (rule.targetType === 'custom_module') {
      const m = customModules.find((c) => c.moduleKey === rule.targetModuleKey);
      return m ? `Custom: ${m.name}` : `Custom: ${rule.targetModuleKey}`;
    }
    const b = BUILTIN_APPROVAL_TARGETS.find((t) => t.targetType === rule.targetType);
    return b ? b.label : rule.targetModuleKey;
  };

  return (
    <div className="space-y-5">
      {/* Header & Sub-tab Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('rules')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
              subTab === 'rules'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Approval Rules ({rules.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('inbox')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
              subTab === 'inbox'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Approver Inbox</span>
          </button>
        </div>

        {subTab === 'rules' && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Approval Rule</span>
          </button>
        )}
      </div>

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

      {subTab === 'inbox' ? (
        <ApproverInboxView embedded />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading approval rules...</div>
          ) : rules.length === 0 ? (
            <div className="p-12 text-center space-y-2.5">
              <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">No approval workflows configured yet</div>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                Configure approval gates for any Custom Module or built-in high-value Vehicle Expenses &amp; LRs. Triggered records automatically lock in Pending Approval until decided in the Approver Inbox.
              </p>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer mt-2"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Approval Rule</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Rule Name</th>
                    <th className="py-3 px-3">Target Module</th>
                    <th className="py-3 px-3">Trigger Condition</th>
                    <th className="py-3 px-3">Approver</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{rule.name}</div>
                        {rule.description && (
                          <div className="text-[11px] text-slate-500">{rule.description}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-700">
                        {resolveModuleLabel(rule)}
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        {rule.conditionMode === 'always' ? (
                          <span>Always require approval</span>
                        ) : (
                          <span className="font-mono text-[11px]">
                            {rule.conditions
                              .map((c) => `${c.fieldKey} ${c.operator} ${c.value ?? ''}`.trim())
                              .join(rule.conditionMatch === 'any' ? ' OR ' : ' AND ')}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700 font-medium">
                        {rule.approverLabel || rule.approverRole || 'Company Owner'}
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
                            title="Edit rule"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(rule)}
                            className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                            title="Delete rule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Rule Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden my-8">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {form.id ? 'Edit Approval Rule' : 'Create Enforceable Approval Rule'}
                </h3>
                <p className="text-xs text-slate-500">
                  Matching records enter Pending Approval and lock editing/deletion until decided.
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

            <form onSubmit={handleSaveRule} className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rule Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. High-Value Expense Gate (> ₹50,000)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Module *</label>
                  <select
                    value={`${form.targetType}::${form.targetModuleKey}`}
                    onChange={(e) => {
                      const [tType, mKey] = e.target.value.split('::');
                      setForm({
                        ...form,
                        targetType: tType as ApprovalTargetType,
                        targetModuleKey: mKey,
                        conditions: [{ fieldKey: '', operator: 'gt', value: '' }],
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {activeCustomModules.length > 0 && (
                      <optgroup label="Custom Modules">
                        {activeCustomModules.map((m) => (
                          <option key={m.moduleKey} value={`custom_module::${m.moduleKey}`}>
                            {m.name} ({m.moduleKey})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Built-in ERP Approval Gates">
                      {BUILTIN_APPROVAL_TARGETS.map((b) => (
                        <option key={b.targetType} value={`${b.targetType}::${b.targetModuleKey}`}>
                          {b.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Optional note shown in audit logs and rule summary"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              {/* Condition Mode */}
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">When should approval be required?</span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={form.conditionMode === 'always'}
                        onChange={() => setForm({ ...form, conditionMode: 'always' })}
                      />
                      <span>Always</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={form.conditionMode === 'conditions'}
                        onChange={() => setForm({ ...form, conditionMode: 'conditions' })}
                      />
                      <span>When conditions match</span>
                    </label>
                  </div>
                </div>

                {form.conditionMode === 'conditions' && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[11px] text-slate-600">
                      <span>Match</span>
                      <select
                        value={form.conditionMatch}
                        onChange={(e) =>
                          setForm({ ...form, conditionMatch: e.target.value as 'all' | 'any' })
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                      >
                        <option value="all">ALL conditions (AND)</option>
                        <option value="any">ANY condition (OR)</option>
                      </select>
                    </div>

                    {form.conditions.map((cond, idx) => {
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
                            {targetFieldOptions.map((f) => (
                              <option key={f.fieldKey} value={f.fieldKey}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={cond.operator}
                            onChange={(e) => {
                              const next = [...form.conditions];
                              next[idx] = {
                                ...cond,
                                operator: e.target.value as ConditionOperator,
                              };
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
                            placeholder={opMeta?.needsValue ? 'Value (e.g. 50000)' : '—'}
                            className="col-span-3 px-2 py-1.5 rounded border border-slate-300 bg-white disabled:bg-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = form.conditions.filter((_, i) => i !== idx);
                              setForm({
                                ...form,
                                conditions:
                                  next.length > 0 ? next : [{ fieldKey: '', operator: 'gt', value: '' }],
                              });
                            }}
                            className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer flex justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          conditions: [
                            ...form.conditions,
                            { fieldKey: '', operator: 'equals', value: '' },
                          ],
                        })
                      }
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Add Condition
                    </button>
                  </div>
                )}
              </div>

              {/* Approver Assignment */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Approver Type *</label>
                  <select
                    value={form.approverType}
                    onChange={(e) =>
                      setForm({ ...form, approverType: e.target.value as 'role' | 'user' })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="role">Specific Role in Company</option>
                    <option value="user">Specific Employee / User</option>
                  </select>
                </div>

                {form.approverType === 'role' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Approver Role *</label>
                    <select
                      value={form.approverRole}
                      onChange={(e) =>
                        setForm({ ...form, approverRole: e.target.value as RoleKey })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).map((rk) => (
                        <option key={rk} value={rk}>
                          {ROLE_DEFINITIONS[rk].label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Approver User *
                    </label>
                    <select
                      required
                      value={form.approverUserId}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          approverUserId: e.target.value ? Number(e.target.value) : '',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">Select company user...</option>
                      {team.map((u) => (
                        <option key={u.userId} value={u.userId}>
                          {u.fullName} ({u.email})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.lockOnPending}
                    onChange={(e) => setForm({ ...form, lockOnPending: e.target.checked })}
                    className="accent-blue-700"
                  />
                  <span className="font-medium text-slate-700">
                    Lock editing &amp; deletion while Pending Approval
                  </span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="accent-blue-700"
                  />
                  <span className="font-medium text-slate-700">Rule Active</span>
                </label>
              </div>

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
                  {saving ? 'Saving Rule...' : form.id ? 'Update Approval Rule' : 'Save Approval Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Approval Rule?"
        description={`Remove approval rule "${deleteTarget?.name || ''}"? Existing pending requests remain in the Approver Inbox for audit integrity.`}
        confirmLabel="Delete Rule"
        onConfirm={() => void handleDeleteRule()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
