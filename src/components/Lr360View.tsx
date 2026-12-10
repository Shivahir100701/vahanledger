import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Edit3,
  Eye,
  FileText,
  Fuel,
  Landmark,
  Printer,
  ReceiptIndianRupee,
  RefreshCw,
  Scale,
  ShieldCheck,
  Truck,
  Upload,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { FormulaBreakdownCard } from './FormulaBreakdownCard';
import { LR_LOADING_STATUSES, Lr360DetailResponse } from '../shared/orders-types';
import { FREIGHT_RATE_BASES } from '../shared/erp-new-modules';

const fmtInr = (n: number) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtMt = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${Number(n).toFixed(3)} MT`;

export function Lr360View({
  lrId,
  onBack,
  onEdit,
  onPrint,
  onRecordUnloading,
}: {
  lrId: number;
  onBack: () => void;
  onEdit?: (lrId: number) => void;
  onPrint?: (lrId: number) => void;
  onRecordUnloading?: (lrId: number) => void;
}) {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('operations.write');

  const [data, setData] = useState<Lr360DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    fileName: string;
    mimeType: string;
    dataUrl: string;
  } | null>(null);

  const load360 = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<Lr360DetailResponse>(`/api/operations/lrs/${lrId}/360`);
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Unified LR 360° workspace.');
    } finally {
      setLoading(false);
    }
  }, [lrId]);

  useEffect(() => {
    void load360();
  }, [load360]);

  const handlePreviewDocument = async (docId: number, fileName: string, mimeType: string) => {
    try {
      const doc = await apiRequest<{ dataBase64: string; mimeType: string; fileName: string }>(
        `/api/operations/documents/${docId}`
      );
      const mime = doc.mimeType || mimeType || 'application/octet-stream';
      const dataUrl = doc.dataBase64.startsWith('data:')
        ? doc.dataBase64
        : `data:${mime};base64,${doc.dataBase64}`;
      setPreviewDoc({ fileName: doc.fileName || fileName, mimeType: mime, dataUrl });
    } catch (err: any) {
      setError(err?.message || 'Unable to load document preview.');
    }
  };

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      await apiRequest(`/api/operations/lrs/${lrId}/attachments`, {
        method: 'POST',
        body: JSON.stringify({
          docCategory: 'LR / POD Scan',
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          dataBase64,
        }),
      });
      await load360();
    } catch (err: any) {
      setError(err?.message || 'Failed to attach document.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  if (loading && !data) {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500 dark:text-slate-400">
        Loading Unified LR 360° workspace from PostgreSQL...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-6 space-y-3">
        <div className="text-xs font-semibold text-rose-800 dark:text-rose-200">{error}</div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Loading Register
        </button>
      </div>
    );
  }

  if (!data) return null;

  const {
    lr,
    order,
    vehicle,
    marketVendor,
    driver,
    parties,
    shortage,
    documents,
    diesel,
    tolls,
    driverAdvancesAndBills,
    salaryOrMarketHire,
    maintenanceAndOtherExpenses,
    billingAndCollection,
    vouchers,
    profitability,
  } = data;

  const loadingStatusLabel =
    LR_LOADING_STATUSES.find((s) => s.key === lr.loadingStatus)?.label || lr.loadingStatus;
  const rateBasisLabel =
    FREIGHT_RATE_BASES.find((b) => b.key === lr.rateBasis)?.label || lr.rateBasis;

  return (
    <div className="space-y-4">
      {/* Top Action Header */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            title="Back to Loading Register"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 font-mono">
                {lr.lrNumber}
              </h1>
              <span className="text-xs font-semibold text-blue-700 dark:text-blue-300">
                {lr.ownershipType === 'market' ? 'Hired Market Vehicle' : 'Own Fleet'}
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {loadingStatusLabel}
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Date {lr.lrDate}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {lr.loadingStation} → {lr.destinationStation} · {lr.productName} · Billing Party:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {parties.customer?.name || '—'}
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load360()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canWrite && lr.unloadingStatus !== 'completed' && onRecordUnloading && (
            <button
              type="button"
              onClick={() => onRecordUnloading(lr.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
            >
              <Scale className="w-3.5 h-3.5" />
              Record Unloading
            </button>
          )}
          {canWrite && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(lr.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit LR
            </button>
          )}
          {onPrint && (
            <button
              type="button"
              onClick={() => onPrint(lr.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Printer className="w-3.5 h-3.5" />
              Print LR
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Freight (Ex-GST)', value: fmtInr(profitability.freightRevenue), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'Net Revenue', value: fmtInr(profitability.netFreightRevenue), tone: 'text-blue-700 dark:text-blue-300' },
          { label: 'Direct Cost', value: fmtInr(profitability.totalDirectCost), tone: 'text-amber-700 dark:text-amber-300' },
          {
            label: 'Live Net Profit',
            value: fmtInr(profitability.netProfit),
            tone: profitability.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300',
          },
          {
            label: 'Profit Margin',
            value: `${profitability.profitMarginPct.toFixed(1)}%`,
            tone: profitability.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300',
          },
          {
            label: 'Cost / KM',
            value: profitability.costPerKm !== null ? `${fmtInr(profitability.costPerKm)}/km` : '—',
            tone: 'text-slate-800 dark:text-slate-200',
          },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {k.label}
            </div>
            <div className={`mt-1 text-base font-mono font-bold tabular-nums ${k.tone}`}>
              {k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Row 1: Live LR P&L + Salary/Market Hire Formula Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <FormulaBreakdownCard
          title="Live LR Profit & Loss Breakdown"
          formulaSummary="Net Revenue − Direct Trip Costs"
          steps={[
            {
              label: 'Freight Revenue (Ex-GST)',
              expression:
                lr.rateBasis === 'fixed_trip'
                  ? `Fixed Trip · ${rateBasisLabel}`
                  : `${lr.netWeight.toFixed(3)} MT × ₹${lr.freightRate.toFixed(2)}`,
              value: fmtInr(profitability.freightRevenue),
            },
            {
              label: 'Less: Party Shortage Deduction',
              expression: `${shortage.partyExcessMt.toFixed(3)} MT excess`,
              value: `− ${fmtInr(profitability.shortagePartyDeduction)}`,
            },
            {
              label: 'Add: Driver Shortage Recovery (100% Rule)',
              expression: `${shortage.driverRecoveryPctOfParty}% recovered`,
              value: `+ ${fmtInr(profitability.driverShortageRecovery)}`,
            },
            {
              label: 'Diesel Cost (Workshop + BPCL)',
              expression: `${diesel.totalLitres.toFixed(2)} L`,
              value: `− ${fmtInr(profitability.dieselCost)}`,
            },
            {
              label: 'FASTag & Toll Expenses',
              expression: `${tolls.entries.length} txn`,
              value: `− ${fmtInr(profitability.tollCost)}`,
            },
            {
              label: 'Driver On-Road Bills & Bhatha',
              expression: `Bills ${fmtInr(driverAdvancesAndBills.totalTripExpenses)} + Bhatha ${fmtInr(driverAdvancesAndBills.tripBhatta)}`,
              value: `− ${fmtInr(profitability.tripBillsAndBhatta)}`,
            },
            {
              label:
                salaryOrMarketHire.mode === 'market_hire'
                  ? 'Market Vehicle Hire (Bhada)'
                  : 'Allocated Driver Salary',
              expression:
                salaryOrMarketHire.mode === 'market_hire'
                  ? salaryOrMarketHire.ownerStatementNumber || 'Pending statement'
                  : `${salaryOrMarketHire.routeBenchmarkDays}d × ₹${salaryOrMarketHire.dailySalaryRate.toFixed(2)}/d`,
              value: `− ${fmtInr(profitability.allocatedSalaryOrMarketHire)}`,
            },
            {
              label: 'Maintenance & Other Direct Expenses',
              value: `− ${fmtInr(profitability.maintenanceAndOtherCost)}`,
            },
          ]}
          finalLabel="Net LR Profit / (Loss)"
          finalValue={`${fmtInr(profitability.netProfit)} (${profitability.profitMarginPct.toFixed(1)}%)`}
          note="GST is intentionally excluded from LR Profitability and handled strictly in Freight Billing & GST Returns."
        />

        {salaryOrMarketHire.mode === 'own_allocated_salary' ? (
          <FormulaBreakdownCard
            title="Allocated Driver Salary Formula (Own Fleet)"
            formulaSummary="Benchmark Days × (Monthly Salary ÷ 30)"
            steps={[
              {
                label: 'Vehicle Monthly Salary Rate',
                expression: vehicle?.registrationNumber || 'Vehicle Master',
                value: fmtInr(salaryOrMarketHire.monthlyVehicleSalaryRate),
              },
              {
                label: 'Daily Salary Rate (÷ 30 days)',
                expression: `${fmtInr(salaryOrMarketHire.monthlyVehicleSalaryRate)} ÷ 30`,
                value: `${fmtInr(salaryOrMarketHire.dailySalaryRate)} / day`,
              },
              {
                label: 'Route Benchmark Days',
                expression: salaryOrMarketHire.benchmarkSource,
                value: `${salaryOrMarketHire.routeBenchmarkDays} days`,
                highlight: true,
              },
            ]}
            finalLabel="Allocated Driver Salary for This LR"
            finalValue={fmtInr(salaryOrMarketHire.allocatedSalaryAmount)}
            note="Uses Route Benchmark Master days and Vehicle Salary Rate Master so every trip reflects fair labor cost."
          />
        ) : (
          <FormulaBreakdownCard
            title="Market Vehicle Hire & TDS Summary"
            formulaSummary="Gross Hire − 2% TDS − Deductions"
            steps={[
              {
                label: 'Market Transport Vendor',
                value: marketVendor?.supplierName || 'Not linked',
              },
              {
                label: 'Gross Hire (Bhada)',
                value: fmtInr(salaryOrMarketHire.marketHireGross),
              },
              {
                label: 'TDS Deducted',
                value: `− ${fmtInr(salaryOrMarketHire.marketHireTds)}`,
              },
              {
                label: 'Shortage / Advance / Diesel Deductions',
                value: `− ${fmtInr(salaryOrMarketHire.marketHireDeductions)}`,
              },
              {
                label: 'Owner Statement Ref',
                value: salaryOrMarketHire.ownerStatementNumber || 'Not yet settled',
              },
            ]}
            finalLabel="Net Payable to Market Vendor"
            finalValue={fmtInr(salaryOrMarketHire.marketHireNetPayable)}
            note={`Statement payment status: ${salaryOrMarketHire.ownerStatementStatus || 'Pending'}.`}
          />
        )}
      </div>

      {/* Row 2: Order/Vehicle/Driver/Parties + Weights & Shortage 100% Recovery */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Order, Vehicle & Driver */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Truck className="w-3.5 h-3.5 text-blue-600" />
            Order, Vehicle & Driver
          </div>
          <dl className="space-y-2">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Linked Order</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                {order ? `${order.orderNumber} (${order.orderedQtyMt} MT)` : 'Direct LR (No Order)'}
              </dd>
            </div>
            {order?.conflictOverride && (
              <div className="rounded border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                Dispatch override: {order.conflictOverrideReason}
              </div>
            )}
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Vehicle</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                {vehicle ? `${vehicle.registrationNumber} (${vehicle.vehicleType})` : '—'}
              </dd>
            </div>
            {marketVendor && (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Market Vendor</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                  {marketVendor.supplierName}
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Driver (S/o)</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                {driver ? `${driver.fullName} S/o ${driver.fatherName}` : '—'}
              </dd>
            </div>
            {driver && (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Driver Mobile / DL</dt>
                <dd className="font-mono text-slate-700 dark:text-slate-300 text-right">
                  {driver.mobile} · {driver.licenceNumber}
                </dd>
              </div>
            )}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Consignor</dt>
                <dd className="text-slate-800 dark:text-slate-200 text-right">{parties.consignor?.name || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Consignee</dt>
                <dd className="text-slate-800 dark:text-slate-200 text-right">{parties.consignee?.name || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Billing Party</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {parties.customer?.name || '—'}
                </dd>
              </div>
            </div>
          </dl>
        </div>

        {/* Weights, Port Refs & Shortage 100% Driver Recovery */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Scale className="w-3.5 h-3.5 text-blue-600" />
            Weights, Shortage & Port Metadata
          </div>
          <dl className="space-y-1.5">
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Gross / Tare / Net</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {lr.grossWeight.toFixed(3)} / {lr.tareWeight.toFixed(3)} / <strong>{lr.netWeight.toFixed(3)} MT</strong>
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Unloaded Weight</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {fmtMt(shortage.unloadedMt)} {lr.unloadingDate ? `(${lr.unloadingDate})` : '(Pending)'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Shortage Qty</dt>
              <dd className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                {shortage.shortageMt.toFixed(3)} MT
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Party Deduction / Driver Recovery</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {fmtInr(shortage.partyDeductionAmount)} / {fmtInr(shortage.driverRecoveryAmount)}
              </dd>
            </div>
          </dl>

          {shortage.partyDeductionAmount > 0 && (
            <div
              className={`rounded border px-2.5 py-2 text-[11px] flex items-start gap-2 ${
                shortage.driverRecoveryEnforced100Pct
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
              }`}
            >
              {shortage.driverRecoveryEnforced100Pct ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span>
                {shortage.driverRecoveryEnforced100Pct
                  ? `100% Driver Shortage Recovery satisfied (${shortage.driverRecoveryPctOfParty}%).`
                  : `Shortage Recovery Gap: Driver recovery is ${shortage.driverRecoveryPctOfParty}% of party deduction (policy requires 100%).`}
              </span>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div><span className="text-slate-500 dark:text-slate-400">Vessel:</span> {lr.vesselDetails || '—'}</div>
            <div><span className="text-slate-500 dark:text-slate-400">FO No:</span> {lr.freightOrderNumber || '—'}</div>
            <div><span className="text-slate-500 dark:text-slate-400">Tank No:</span> {lr.tankNumber || '—'}</div>
            <div><span className="text-slate-500 dark:text-slate-400">BE No:</span> {lr.billOfEntry || '—'}</div>
            <div className="col-span-2">
              <span className="text-slate-500 dark:text-slate-400">Additional Docs:</span> {lr.additionalDocDetails || '—'}
            </div>
          </div>
        </div>

        {/* Documents & Billing Status */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              <FileText className="w-3.5 h-3.5 text-blue-600" />
              Documents ({documents.length}) & Billing
            </div>
            {canWrite && (
              <label className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 cursor-pointer">
                <Upload className="w-3 h-3" />
                {uploading ? 'Uploading...' : 'Attach'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => void handleUploadDoc(e)}
                  className="hidden"
                />
              </label>
            )}
          </div>

          {documents.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              No LR / Weighbridge / POD photos attached yet.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-2 py-1 px-2 rounded border border-slate-100 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {doc.fileName}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {doc.docCategory} · {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePreviewDocument(doc.id, doc.fileName, doc.mimeType)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:underline shrink-0"
                  >
                    <Eye className="w-3 h-3" />
                    Preview
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              <ReceiptIndianRupee className="w-3.5 h-3.5 text-emerald-600" />
              Freight Invoice & Collection
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Invoice #</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {billingAndCollection.billNumber || 'Unbilled'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Invoice Total (Incl. GST)</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {billingAndCollection.billId ? fmtInr(billingAndCollection.finalBillAmount) : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">POD / Payment</span>
              <span className="font-medium text-slate-800 dark:text-slate-200">
                POD {lr.podStatus} · {billingAndCollection.paymentStatus}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Direct Cost Ledgers (Diesel, FASTag Tolls, Driver Advances/Bills, Maintenance, Accounting Vouchers) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Diesel & FASTag Tolls */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 text-xs">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 mb-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <Fuel className="w-3.5 h-3.5 text-amber-600" />
                Allocated Diesel ({diesel.totalLitres.toFixed(2)} L)
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtInr(diesel.totalAmount)}
              </span>
            </div>
            {diesel.entries.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">No diesel entries linked to this LR yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {diesel.entries.map((d) => (
                  <div key={d.id} className="py-1.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">{d.entryDate}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{d.pumpName}</span>
                      <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">({d.source})</span>
                    </div>
                    <div className="font-mono tabular-nums text-right">
                      {d.quantityLitres.toFixed(2)} L · <strong>{fmtInr(d.totalAmount)}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between pb-2 mb-1">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                FASTag & Toll Charges ({tolls.entries.length})
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtInr(tolls.totalAmount)}
              </span>
            </div>
            {tolls.entries.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">No FASTag or toll charges allocated yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {tolls.entries.map((t) => (
                  <div key={`${t.source}-${t.id}`} className="py-1.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">{t.txnDate}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{t.plazaName}</span>
                    </div>
                    <span className="font-mono font-semibold tabular-nums">{fmtInr(t.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Driver Advances/Bills + Maintenance + Accounting Vouchers */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 text-xs">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 mb-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <Wallet className="w-3.5 h-3.5 text-blue-600" />
                Driver Advances, On-Road Bills & Bhatha
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                Adv {fmtInr(driverAdvancesAndBills.totalAdvance)} · Bills {fmtInr(driverAdvancesAndBills.totalTripExpenses + driverAdvancesAndBills.tripBhatta)}
              </span>
            </div>
            {driverAdvancesAndBills.advances.length === 0 && driverAdvancesAndBills.tripExpenses.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No driver advances or on-road expense bills linked to this LR yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {driverAdvancesAndBills.advances.map((a) => (
                  <div key={`adv-${a.id}`} className="py-1.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">{a.entryDate}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        Driver {a.entryType} ({a.paymentMode})
                      </span>
                      {a.remarks && <span className="ml-1.5 text-slate-500 dark:text-slate-400">· {a.remarks}</span>}
                    </div>
                    <span className="font-mono font-semibold tabular-nums">{fmtInr(a.amount)}</span>
                  </div>
                ))}
                {driverAdvancesAndBills.tripExpenses.map((e) => (
                  <div key={`texp-${e.id}`} className="py-1.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">{e.expenseDate}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{e.category}</span>
                      {e.remarks && <span className="ml-1.5 text-slate-500 dark:text-slate-400">· {e.remarks}</span>}
                    </div>
                    <span className="font-mono font-semibold tabular-nums">{fmtInr(e.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between pb-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <Wrench className="w-3.5 h-3.5 text-slate-600" />
                Maintenance & Other Direct Costs ({maintenanceAndOtherExpenses.entries.length})
              </span>
              <span className="font-mono font-bold tabular-nums">{fmtInr(maintenanceAndOtherExpenses.totalAmount)}</span>
            </div>
            {maintenanceAndOtherExpenses.entries.map((e) => (
              <div key={`mexp-${e.id}`} className="py-1 flex items-center justify-between gap-2">
                <span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">{e.expenseDate}</span>
                  {e.category} {e.remarks ? `· ${e.remarks}` : ''}
                </span>
                <span className="font-mono tabular-nums">{fmtInr(e.amount)}</span>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between pb-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <Landmark className="w-3.5 h-3.5 text-emerald-600" />
                Linked Accounting Vouchers ({vouchers.length})
              </span>
            </div>
            {vouchers.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No accounting vouchers posted for this LR yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {vouchers.map((v) => (
                  <div key={v.id} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 mr-2">
                        {v.voucherNumber}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {v.voucherDate} · {v.voucherType}
                      </span>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{v.narration}</div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums shrink-0">{fmtInr(v.totalDebit)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {previewDoc.fileName}
              </span>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-auto flex-1 flex items-center justify-center bg-slate-50 dark:bg-slate-950">
              {previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewDoc.dataUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[72vh] rounded border border-slate-200 dark:border-slate-800"
                />
              ) : (
                <img
                  src={previewDoc.dataUrl}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-[75vh] object-contain rounded"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
