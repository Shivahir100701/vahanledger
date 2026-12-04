import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { apiRequest, daysUntilDate, exportToCsv, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ConfirmModal } from './ConfirmModal';
import { VehicleRow } from './VehiclesMasterView';
import { AiOcrButton, AiOcrScannerModal, OcrExtractedRecord } from './AiOcrScannerModal';
import { SearchableSelect } from './SearchableSelect';

export interface DriverRow {
  id: number;
  fullName: string;
  fatherName: string;
  mobile: string;
  address: string | null;
  licenceNumber: string;
  licenceExpiry: string | null;
  joiningDate: string | null;
  salaryType: 'per_trip' | 'per_km' | 'per_day' | 'fixed_monthly' | 'custom';
  salaryRate: string;
  openingBalance: string;
  advanceBalance: string;
  assignedVehicleId: number | null;
  documentNotes: string | null;
  status: 'active' | 'on_trip' | 'on_leave' | 'inactive';
}

const emptyDriver = {
  fullName: '',
  fatherName: '',
  mobile: '',
  address: '',
  licenceNumber: '',
  licenceExpiry: '',
  joiningDate: '',
  salaryType: 'per_trip' as DriverRow['salaryType'],
  salaryRate: '4200',
  openingBalance: '0',
  advanceBalance: '0',
  assignedVehicleId: '' as string | number,
  documentNotes: '',
  status: 'active' as DriverRow['status'],
};

export function DriversMasterView() {
  const { erp, hasPermission } = useAuth();
  const [rows, setRows] = useState<DriverRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyDriver);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriverRow | null>(null);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [dRes, vRes] = await Promise.all([
        apiRequest<DriverRow[]>('/api/masters/drivers'),
        apiRequest<VehicleRow[]>('/api/masters/vehicles'),
      ]);
      setRows(dRes);
      setVehicles(vRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load drivers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadData();
  }, [erp?.activeCompany.id, loadData]);

  const vehicleMap = useMemo(
    () => new Map(vehicles.map((v) => [v.id, v.registrationNumber])),
    [vehicles]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (d) =>
        d.fullName.toLowerCase().includes(q) ||
        d.fatherName.toLowerCase().includes(q) ||
        d.mobile.includes(q) ||
        d.licenceNumber.toLowerCase().includes(q)
    );
  }, [rows, search]);

  const vehicleOptions = useMemo(
    () =>
      vehicles.map((v) => ({
        value: String(v.id),
        label: v.registrationNumber,
        subLabel: v.vehicleType,
      })),
    [vehicles]
  );

  const openCreate = () => {
    setEditingId(null);
    setError(null);
    setOcrBanner(null);
    setForm(emptyDriver);
    setDrawerOpen(true);
  };

  const openEdit = (d: DriverRow) => {
    setEditingId(d.id);
    setError(null);
    setOcrBanner(null);
    setForm({
      fullName: d.fullName,
      fatherName: d.fatherName,
      mobile: d.mobile,
      address: d.address || '',
      licenceNumber: d.licenceNumber,
      licenceExpiry: d.licenceExpiry || '',
      joiningDate: d.joiningDate || '',
      salaryType: d.salaryType,
      salaryRate: d.salaryRate,
      openingBalance: d.openingBalance,
      advanceBalance: d.advanceBalance,
      assignedVehicleId: d.assignedVehicleId || '',
      documentNotes: d.documentNotes || '',
      status: d.status,
    });
    setDrawerOpen(true);
  };

  const applyOcrDriver = (rec: OcrExtractedRecord) => {
    const f = rec.fields || {};
    const m = rec.matchedMasters || {};
    setForm((prev) => ({
      ...prev,
      fullName: f.fullName ? String(f.fullName) : prev.fullName,
      fatherName: f.fatherName ? String(f.fatherName) : prev.fatherName,
      mobile: f.mobile ? String(f.mobile) : prev.mobile,
      address: f.address ? String(f.address) : prev.address,
      licenceNumber: f.licenceNumber ? String(f.licenceNumber).toUpperCase() : prev.licenceNumber,
      licenceExpiry: f.licenceExpiry ? String(f.licenceExpiry) : prev.licenceExpiry,
      joiningDate: f.joiningDate ? String(f.joiningDate) : prev.joiningDate,
      documentNotes: f.documentNotes ? String(f.documentNotes) : prev.documentNotes,
      assignedVehicleId: m.vehicle?.id ? String(m.vehicle.id) : prev.assignedVehicleId,
    }));
    setOcrBanner(
      m.vehicle?.label
        ? `AI OCR applied from ${rec.sourceFileName} · Auto-matched Vehicle ${m.vehicle.label}`
        : `AI OCR applied from ${rec.sourceFileName}. Review fields and save.`
    );
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      const payload = {
        ...form,
        assignedVehicleId: form.assignedVehicleId ? Number(form.assignedVehicleId) : null,
      };
      if (editingId) {
        await apiRequest(`/api/masters/drivers/${editingId}`, { method: 'PUT', body: payload });
      } else {
        await apiRequest('/api/masters/drivers', { method: 'POST', body: payload });
      }
      setDrawerOpen(false);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not save driver');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setSaving(true);
      await apiRequest(`/api/masters/drivers/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not delete driver');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Driver Master</h1>
          <p className="text-xs text-slate-500 mt-1">
            Always tracks Driver Name with Father&apos;s Name (S/o) · DL duplicate protection · Salary rates & advance balances
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportToCsv('driver_master', filtered as any[])}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {hasPermission('masters.write') && (
            <>
              <AiOcrButton
                label="AI OCR DL / ID"
                onClick={() => {
                  if (!drawerOpen) {
                    setEditingId(null);
                    setForm(emptyDriver);
                  }
                  setOcrOpen(true);
                }}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Driver</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && !drawerOpen && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>
      )}

      <div className="bg-white p-3 rounded-lg border border-slate-200">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search driver name, father's name, mobile, or DL number..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      <div className="rounded-lg bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Driver Name &amp; Father&apos;s Name</th>
                <th className="py-2.5 px-3">Mobile / Vehicle</th>
                <th className="py-2.5 px-3">Driving Licence &amp; Expiry</th>
                <th className="py-2.5 px-3 text-right">Salary Structure</th>
                <th className="py-2.5 px-3 text-right">Advance Bal.</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-slate-400">Loading drivers...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-500">No drivers registered yet.</td></tr>
              ) : (
                filtered.map((d) => {
                  const dlDays = daysUntilDate(d.licenceExpiry);
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {d.fullName} <span className="font-normal text-slate-500">S/o</span> {d.fatherName}
                        </div>
                        <div className="text-slate-500">{d.address || '-'}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-slate-800">{d.mobile}</div>
                        <div className="font-mono text-slate-500">
                          {d.assignedVehicleId ? vehicleMap.get(d.assignedVehicleId) || '-' : 'Unassigned'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-slate-900">{d.licenceNumber}</div>
                        <div
                          className={`font-mono text-[11px] ${
                            dlDays !== null && dlDays < 0
                              ? 'text-red-700 font-semibold'
                              : dlDays !== null && dlDays <= 30
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          {d.licenceExpiry ? `Exp ${d.licenceExpiry}` : 'No expiry date'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-slate-900">{formatINR(d.salaryRate)}</div>
                        <div className="text-slate-500 capitalize">{d.salaryType.replace('_', ' ')}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(d.advanceBalance)}
                      </td>
                      <td className="py-2.5 px-3 capitalize font-medium text-slate-700">
                        {d.status.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {hasPermission('masters.write') && (
                          <button type="button" onClick={() => openEdit(d)} className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {hasPermission('masters.delete') && (
                          <button type="button" onClick={() => setDeleteTarget(d)} className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto border-l border-slate-200 p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingId ? 'Edit Driver' : 'Register New Driver'}
              </h2>
              <div className="flex items-center gap-2">
                <AiOcrButton compact label="AI OCR DL" onClick={() => setOcrOpen(true)} />
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {ocrBanner && (
              <div className="mt-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center justify-between gap-2">
                <span>{ocrBanner}</span>
                <button type="button" onClick={() => setOcrBanner(null)} className="text-indigo-500 hover:text-indigo-800 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {error && <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
            <form onSubmit={handleSave} className="mt-5 space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Driver Full Name *</label>
                  <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} placeholder="Ramesh Yadav" className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Father&apos;s Name (Mandatory) *</label>
                  <input required value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} placeholder="Shivprasad Yadav" className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number *</label>
                  <input required value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Vehicle</label>
                  <SearchableSelect
                    options={vehicleOptions}
                    value={String(form.assignedVehicleId || '')}
                    onChange={(val) => setForm({ ...form, assignedVehicleId: val })}
                    placeholder="Unassigned (type 2+ chars to filter)..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Driving Licence Number *</label>
                  <input required value={form.licenceNumber} onChange={(e) => setForm({ ...form, licenceNumber: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-xs font-mono uppercase rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Licence Expiry Date</label>
                  <input type="date" value={form.licenceExpiry} onChange={(e) => setForm({ ...form, licenceExpiry: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Salary Type</label>
                  <select value={form.salaryType} onChange={(e) => setForm({ ...form, salaryType: e.target.value as any })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300">
                    <option value="per_trip">Per Trip</option>
                    <option value="per_km">Per Kilometre</option>
                    <option value="per_day">Per Day</option>
                    <option value="fixed_monthly">Fixed Monthly</option>
                    <option value="custom">Custom Rate</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Salary Rate (₹)</label>
                  <input type="number" step="0.01" value={form.salaryRate} onChange={(e) => setForm({ ...form, salaryRate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance (₹)</label>
                  <input type="number" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Advance Balance (₹)</label>
                  <input type="number" step="0.01" value={form.advanceBalance} onChange={(e) => setForm({ ...form, advanceBalance: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Joining Date</label>
                  <input type="date" value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as any })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300">
                    <option value="active">Active</option>
                    <option value="on_trip">On Trip</option>
                    <option value="on_leave">On Leave</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                  <textarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Document Notes (Aadhaar / Hazmat / Police Verification)</label>
                  <input value={form.documentNotes} onChange={(e) => setForm({ ...form, documentNotes: e.target.value })} className="w-full px-3 py-2 text-xs rounded-md border border-slate-300" />
                </div>
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Driver'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete driver ${deleteTarget?.fullName} S/o ${deleteTarget?.fatherName}?`}
        description="Drivers linked to LRs or diesel entries cannot be removed. Set status to Inactive instead."
        busy={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <AiOcrScannerModal
        open={ocrOpen}
        module="driver"
        title="AI OCR — Driving Licence & Driver KYC Scanner"
        subtitle="Upload Indian Driving Licence (front/back), Aadhaar, or KYC docs to auto-fill Driver Name, S/o Father's Name, DL Number & Expiry."
        onClose={() => setOcrOpen(false)}
        onApplyRecord={applyOcrDriver}
      />
    </div>
  );
}
