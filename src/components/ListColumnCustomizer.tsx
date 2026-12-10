import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Columns3, Lock, RotateCcw, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFormConfig } from '../context/FormConfigContext';
import { ErpFormModuleKey, ListColumnConfig } from '../shared/form-config-types';

interface ListColumnCustomizerProps {
  moduleKey: ErpFormModuleKey;
  buttonLabel?: string;
}

export function ListColumnCustomizer({
  moduleKey,
  buttonLabel = 'Columns',
}: ListColumnCustomizerProps) {
  const { hasPermission } = useAuth();
  const { getListColumns, saveModuleListColumns, resetModuleListColumns } = useFormConfig();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ListColumnConfig[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const canManageColumns = hasPermission('company.manage');
  const liveColumns = getListColumns(moduleKey);
  const visibleCount = liveColumns.filter((c) => c.visible).length;

  useEffect(() => {
    if (open) {
      setDraft(liveColumns.map((c) => ({ ...c })));
      setErr(null);
    }
  }, [open, liveColumns]);

  const toggleCol = (key: string) => {
    setDraft((prev) =>
      prev.map((col) => {
        if (col.key !== key) return col;
        if (col.lockedVisible) return { ...col, visible: true };
        return { ...col, visible: !col.visible };
      })
    );
  };

  const moveCol = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= draft.length) return;
    setDraft((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(targetIdx, 0, item);
      return next.map((c, idx) => ({ ...c, order: idx + 1 }));
    });
  };

  const handleSave = async () => {
    if (!canManageColumns) return;
    if (draft.filter((c) => c.visible).length === 0) {
      setErr('At least one column must remain visible.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await saveModuleListColumns(moduleKey, draft);
      setOpen(false);
    } catch (e: any) {
      setErr(e?.message || 'Failed to save column settings');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!canManageColumns) return;
    setSaving(true);
    setErr(null);
    try {
      const updated = await resetModuleListColumns(moduleKey);
      if (updated.listConfig?.columns) {
        setDraft(updated.listConfig.columns.map((c) => ({ ...c })));
      }
      setOpen(false);
    } catch (e: any) {
      setErr(e?.message || 'Failed to reset columns');
    } finally {
      setSaving(false);
    }
  };

  if (!canManageColumns) {
    return null;
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        title="Customize visible table columns & order"
      >
        <Columns3 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
        <span>{buttonLabel}</span>
        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          ({visibleCount}/{liveColumns.length})
        </span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/35 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !saving && setOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-md overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Customize Table Columns
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Show, hide, or reorder columns. CSV export automatically follows these visible columns.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {err && (
              <div className="mx-4 mt-3 px-3 py-2 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[11px]">
                {err}
              </div>
            )}

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 p-2">
              {draft.map((col, idx) => (
                <div
                  key={col.key}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <label className="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={col.visible}
                      disabled={Boolean(col.lockedVisible)}
                      onChange={() => toggleCol(col.key)}
                      className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600 disabled:opacity-60"
                    />
                    <span
                      className={`truncate font-medium ${
                        col.visible ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {col.label}
                    </span>
                    {col.lockedVisible && (
                      <span
                        className="inline-flex items-center shrink-0"
                        title="Core identifier column is always visible"
                      >
                        <Lock className="w-3 h-3 text-slate-400" />
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCol(idx, -1)}
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                      title="Move up"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.length - 1}
                      onClick={() => moveCol(idx, 1)}
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                      title="Move down"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleReset()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Default</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Columns'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
