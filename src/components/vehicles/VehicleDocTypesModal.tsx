import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Pencil, Plus, Power, Settings2, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { VehicleDocumentTypeItem } from '../../shared/vehicle-docs-types';

export function VehicleDocTypesModal({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [types, setTypes] = useState<VehicleDocumentTypeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTypes = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiRequest<VehicleDocumentTypeItem[]>('/api/vehicle-docs/types');
      setTypes(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load document types');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTypes();
  }, [loadTypes]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    try {
      setAdding(true);
      setError(null);
      await apiRequest('/api/vehicle-docs/types', {
        method: 'POST',
        body: { name: clean },
      });
      setNewName('');
      await loadTypes();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Could not add document type');
    } finally {
      setAdding(false);
    }
  };

  const handleRename = async (id: number) => {
    const clean = editName.trim();
    if (!clean) return;
    try {
      setBusyId(id);
      setError(null);
      await apiRequest(`/api/vehicle-docs/types/${id}`, {
        method: 'PUT',
        body: { name: clean },
      });
      setEditingId(null);
      await loadTypes();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Could not rename document type');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (item: VehicleDocumentTypeItem) => {
    try {
      setBusyId(item.id);
      setError(null);
      await apiRequest(`/api/vehicle-docs/types/${item.id}`, {
        method: 'PUT',
        body: { isActive: !item.isActive },
      });
      await loadTypes();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Could not update document type status');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-slate-950/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Vehicle Document Type Master
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pre-seeded with 11 tanker/transport compliance documents. Add, rename, or deactivate types anytime.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {error && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Add Custom Document Type */}
          <form onSubmit={handleAdd} className="flex items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Add custom document type (e.g. Road Tax, PESO Licence, Hazmat Card)..."
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={adding || !newName.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Add Type</span>
            </button>
          </form>

          {/* List of Document Types */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-400">Loading document types...</div>
            ) : (
              types.map((item, idx) => {
                const isEditing = editingId === item.id;
                const isBusy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                      item.isActive ? '' : 'bg-slate-50/80 dark:bg-slate-950/60 opacity-65'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="font-mono text-[11px] text-slate-400 w-5 shrink-0">
                        {idx + 1}.
                      </span>
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleRename(item.id);
                              }
                            }}
                            autoFocus
                            className="flex-1 px-2 py-1 text-xs rounded border border-blue-400 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRename(item.id)}
                            className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                            title="Save name"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1 rounded border border-slate-300 dark:border-slate-700 text-slate-500 cursor-pointer"
                            title="Cancel"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {item.isDefault ? 'Default' : 'Custom'}
                          </span>
                          {!item.isActive && (
                            <span className="text-[10px] font-semibold text-slate-500 uppercase">
                              Inactive
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(item.id);
                            setEditName(item.name);
                          }}
                          className="p-1.5 rounded text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Rename document type"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleActive(item)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                            item.isActive
                              ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                              : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                          }`}
                          title={item.isActive ? 'Deactivate type' : 'Activate type'}
                        >
                          <Power className="w-3 h-3" />
                          <span>{item.isActive ? 'Deactivate' : 'Activate'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
