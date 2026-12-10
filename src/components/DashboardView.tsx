import { useEffect, useState, useCallback } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  CalendarClock,
  ClipboardCheck,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  Fuel,
  IndianRupee,
  Landmark,
  MapPin,
  Phone,
  Printer,
  ReceiptIndianRupee,
  RefreshCw,
  ScanLine,
  Sparkles,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import { apiRequest, exportStructuredCsv, formatINR } from '../lib/api';
import { navigateToEdit } from '../lib/navigation';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { PinnedDashboardReports } from './PinnedDashboardReports';
import { VehicleDocExpiryAlertsResponse } from '../shared/vehicle-docs-types';
import { DashboardEmiSummaryResponse } from '../shared/vehicle-loans-types';
import {
  DashboardEwayBillAlertsSummary,
  formatEwayDateTime,
} from '../shared/ops-settlement-types';
import { VehicleDocPreviewModal } from './vehicles/VehicleDocPreviewModal';

export interface DashboardData {
  kpis: {
    totalVehicles: number;
    activeVehicles: number;
    runningVehicles: number;
    idleVehicles: number;
    maintenanceVehicles: number;
    totalTrips: number;
    totalFreightRevenue: number;
    totalExpenses: number;
    netProfit: number;
    totalDieselSpend: number;
    totalDieselLitres: number;
    driverSalaryExpense: number;
    maintenanceSpend: number;
    customerOutstanding: number;
    supplierOutstanding: number;
    pendingLrBillingCount: number;
    pendingLrBillingValue: number;
    pendingUnloadingCount: number;
    driverAdvances: number;
    totalCustomers: number;
    totalDrivers: number;
    totalSuppliers: number;
  };
  monthlyTrend: Array<{
    month: string;
    revenue: number;
    expenses: number;
    diesel: number;
    litres: number;
    profit: number;
  }>;
  vehicleProfitability: Array<{
    vehicleId: number;
    registrationNumber: string;
    vehicleType: string;
    status: string;
    trips: number;
    revenue: number;
    dieselCost: number;
    emiCost?: number;
    otherCost: number;
    salaryCost: number;
    totalCost: number;
    profit: number;
  }>;
  customerPerformance: Array<{
    customerId: number;
    customerName: string;
    trips: number;
    freight: number;
    unbilled: number;
    outstanding: number;
    creditLimit: number;
  }>;
  expenseByCategory: Array<{ category: string; amount: number }>;
  complianceAlerts: Array<{
    entityType: 'vehicle' | 'driver';
    name: string;
    document: string;
    expiryDate: string;
    daysRemaining: number;
    severity: 'expired' | 'warning';
  }>;
  ewayBillAlerts?: DashboardEwayBillAlertsSummary;
  recentTransactions: Array<{
    id: string;
    date: string;
    type: string;
    reference: string;
    party: string;
    vehicle: string;
    amount: number;
    direction: 'credit' | 'debit';
    status: string;
  }>;
}

const EXPENSE_PALETTE = [
  '#2563eb', // Cobalt Blue
  '#f97316', // Warm Orange
  '#0d9488', // Teal
  '#7c3aed', // Violet
  '#e11d48', // Rose
  '#eab308', // Amber
  '#0284c7', // Sky
];

export function DashboardView({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const { erp, hasPermission } = useAuth();
  const { resolvedDark } = useTheme();
  const [data, setData] = useState<DashboardData | null>(null);
  const [docAlerts, setDocAlerts] = useState<VehicleDocExpiryAlertsResponse | null>(null);
  const [emiSummary, setEmiSummary] = useState<DashboardEmiSummaryResponse | null>(null);
  const [alertBucketFilter, setAlertBucketFilter] = useState<
    'all' | 'expired' | 'urgent_15' | 'warning_30'
  >('all');
  const [previewDoc, setPreviewDoc] = useState<{ docId: number; title: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [res, alertsRes, emiRes] = await Promise.all([
        apiRequest<DashboardData>('/api/dashboard'),
        apiRequest<VehicleDocExpiryAlertsResponse>('/api/vehicle-docs/dashboard-alerts').catch(
          () => null
        ),
        apiRequest<DashboardEmiSummaryResponse>('/api/vehicle-loans/dashboard-summary').catch(
          () => null
        ),
      ]);
      setData(res);
      setDocAlerts(alertsRes);
      setEmiSummary(emiRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) {
      loadDashboard();
    }
  }, [erp?.activeCompany.id, loadDashboard]);

  const handleSeedSample = async () => {
    try {
      setSeeding(true);
      setError(null);
      await apiRequest('/api/companies/seed-sample', { method: 'POST' });
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || 'Could not initialize sample data');
    } finally {
      setSeeding(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div
          className="h-28 rounded-xl animate-pulse"
          style={{
            background:
              'linear-gradient(to right, var(--vl-hero-from), var(--vl-hero-via), var(--vl-hero-to))',
          }}
        />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-red-700 dark:text-red-400">Dashboard data unavailable</p>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{error}</p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { kpis } = data;
  const isEmptyCompany = kpis.totalVehicles === 0 && kpis.totalTrips === 0;
  const profitMarginNum =
    kpis.totalFreightRevenue > 0
      ? (kpis.netProfit / kpis.totalFreightRevenue) * 100
      : 0;
  const profitMargin = profitMarginNum.toFixed(1);

  const fleetDenom = Math.max(1, kpis.totalVehicles);
  const runningPct = Math.round((kpis.runningVehicles / fleetDenom) * 100);
  const idlePct = Math.round((kpis.idleVehicles / fleetDenom) * 100);
  const maintPct = Math.max(0, 100 - runningPct - idlePct);

  const expenseTotalForPie = data.expenseByCategory.reduce((s, e) => s + e.amount, 0);
  const topVehiclesChart = data.vehicleProfitability.slice(0, 8);

  const chartGridColor = resolvedDark ? '#1e293b' : '#e2e8f0';
  const chartTickColor = resolvedDark ? '#94a3b8' : '#475569';
  const chartTooltipStyle: React.CSSProperties = {
    borderRadius: '10px',
    border: resolvedDark ? '1px solid #334155' : '1px solid #cbd5e1',
    backgroundColor: resolvedDark ? '#0f172a' : '#ffffff',
    color: resolvedDark ? '#f1f5f9' : '#0f172a',
    boxShadow: '0 4px 12px rgba(15,23,42,0.14)',
    fontSize: '12px',
  };

  return (
    <div className="space-y-6">
      {/* Official Print Header for Executive Report */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-4">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-xl font-black uppercase text-slate-900 tracking-tight">
              {erp?.activeCompany.name}
            </h1>
            <div className="text-xs text-slate-600 font-medium">{erp?.activeCompany.legalName}</div>
            <div className="text-xs text-slate-600 mt-1">
              {erp?.activeCompany.address ? `${erp.activeCompany.address}, ` : ''}
              {erp?.activeCompany.city || ''} {erp?.activeCompany.state || ''} {erp?.activeCompany.pincode ? `- ${erp.activeCompany.pincode}` : ''}
            </div>
          </div>
          <div className="text-right text-xs">
            <div className="font-mono font-bold text-slate-900">GSTIN: {erp?.activeCompany.gstin || 'N/A'}</div>
            <div className="font-mono text-slate-600">PAN: {erp?.activeCompany.pan || 'N/A'}</div>
            <div className="font-mono text-slate-600">Ph: {erp?.activeCompany.phone || 'N/A'}</div>
            <div className="font-bold text-blue-800 mt-1">FY {erp?.activeCompany.financialYear} EXECUTIVE FLEET REPORT</div>
          </div>
        </div>
      </div>

      {/* Executive Color Banner Header */}
      <div
        className="rounded-xl text-white p-5 sm:p-6"
        style={{
          background:
            'linear-gradient(to right, var(--vl-hero-from), var(--vl-hero-via), var(--vl-hero-to))',
        }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-200">
              <span>{erp?.activeCompany.name}</span>
              <span>·</span>
              <span>FY {erp?.activeCompany.financialYear}</span>
              {erp?.activeCompany.gstin && (
                <>
                  <span>·</span>
                  <span className="font-mono text-blue-100">
                    GSTIN {erp.activeCompany.gstin}
                  </span>
                </>
              )}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance]">
              Owner Executive Command Center
            </h1>
            <p className="text-xs text-slate-300">
              Real-time fleet utilization, freight P&amp;L, GST receivables, fuel efficiency, and RTO compliance health
            </p>
            {/* Live Company Contact Bar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 pt-1.5 border-t border-white/10 mt-2">
              {erp?.activeCompany.address && (
                <span className="flex items-center gap-1 truncate max-w-md">
                  <MapPin className="w-3 h-3 text-blue-400 shrink-0" />
                  <span className="truncate">
                    {erp.activeCompany.address}, {erp.activeCompany.city || ''} {erp.activeCompany.state || ''} {erp.activeCompany.pincode ? `- ${erp.activeCompany.pincode}` : ''}
                  </span>
                </span>
              )}
              {erp?.activeCompany.phone && (
                <span className="flex items-center gap-1 font-mono text-blue-200">
                  <Phone className="w-3 h-3 text-blue-400 shrink-0" />
                  <span>{erp.activeCompany.phone}</span>
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={loadDashboard}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportStructuredCsv(
                  `${erp?.activeCompany.code || 'erp'}_vehicle_profitability`,
                  data.vehicleProfitability as any[],
                  [
                    { label: 'Vehicle No.', value: (v: any) => v.registrationNumber },
                    { label: 'Vehicle Type', value: (v: any) => v.vehicleType },
                    { label: 'Status', value: (v: any) => v.status },
                    { label: 'Trips', value: (v: any) => v.trips },
                    { label: 'Freight Revenue (₹)', value: (v: any) => v.revenue },
                    { label: 'Diesel Cost (₹)', value: (v: any) => v.dieselCost },
                    { label: 'Other Operating Cost (₹)', value: (v: any) => v.otherCost },
                    { label: 'Driver Salary Cost (₹)', value: (v: any) => v.salaryCost },
                    { label: 'Total Cost (₹)', value: (v: any) => v.totalCost },
                    { label: 'Net Profit (₹)', value: (v: any) => v.profit },
                  ]
                )
              }
              disabled={data.vehicleProfitability.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            {hasPermission('ai.use') && (
              <button
                type="button"
                onClick={() => onNavigate('ai_assistant')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask AI Analyst</span>
              </button>
            )}
          </div>
        </div>

        {/* Fast Operational Quick Actions */}
        {(hasPermission('operations.view') ||
          hasPermission('finance.view') ||
          hasPermission('masters.view')) && (
          <div className="mt-5 pt-4 border-t border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2.5 no-print">
            {hasPermission('operations.view') && (
              <button
                type="button"
                onClick={() => onNavigate('lrs')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-left transition-colors cursor-pointer"
              >
                <div className="w-8 h-8 rounded-md bg-blue-500/25 text-blue-200 flex items-center justify-center shrink-0">
                  <ScanLine className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">LR Loading + OCR</div>
                  <div className="text-[10px] text-blue-200 truncate">Scan &amp; auto-match masters</div>
                </div>
              </button>
            )}
            {hasPermission('finance.view') && (
              <button
                type="button"
                onClick={() => onNavigate('accounting')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-left transition-colors cursor-pointer"
              >
                <div className="w-8 h-8 rounded-md bg-violet-500/25 text-violet-200 flex items-center justify-center shrink-0">
                  <ReceiptIndianRupee className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">Purchase Bills &amp; Ledger</div>
                  <div className="text-[10px] text-violet-200 truncate">OCR GST invoices &amp; Tally</div>
                </div>
              </button>
            )}
            {hasPermission('operations.view') && (
              <button
                type="button"
                onClick={() => onNavigate('diesel')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-left transition-colors cursor-pointer"
              >
                <div className="w-8 h-8 rounded-md bg-amber-500/25 text-amber-200 flex items-center justify-center shrink-0">
                  <Fuel className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">Diesel &amp; Expenses</div>
                  <div className="text-[10px] text-amber-200 truncate">Scan pump slips &amp; tolls</div>
                </div>
              </button>
            )}
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-left transition-colors cursor-pointer"
              >
                <div className="w-8 h-8 rounded-md bg-teal-500/25 text-teal-200 flex items-center justify-center shrink-0">
                  <Truck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">Fleet &amp; Compliance</div>
                  <div className="text-[10px] text-teal-200 truncate">RC, Insurance &amp; FASTag</div>
                </div>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Empty Company Onboarding Banner */}
      {isEmptyCompany && (
        <div className="p-6 rounded-xl bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-900 dark:to-slate-900 border border-blue-200 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Start recording live transport operations for {erp?.activeCompany.name}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              This tenant database is freshly provisioned with zero hardcoded demo figures. Add your
              first Customers, Vehicles, and Drivers under Masters, or initialize a realistic Indian
              fleet sample dataset into PostgreSQL to evaluate dashboards, profitability, compliance
              alerts, and AI analysis immediately.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {hasPermission('masters.write') && (
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
              >
                Add First Vehicle
              </button>
            )}
            {hasPermission('company.manage') && (
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedSample}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-60 whitespace-nowrap cursor-pointer"
                style={{ backgroundColor: 'var(--vl-accent)' }}
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'Populating PostgreSQL...' : 'Load Sample Indian Fleet Data'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Grid — Crisp Single-Elevation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Fleet Utilization */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Fleet Utilization</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {kpis.totalVehicles}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">trucks ({kpis.activeVehicles} active)</span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
          </div>
          {/* Segmented Fleet Bar */}
          <div className="mt-3 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
            <div style={{ width: `${runningPct}%` }} className="bg-emerald-500 h-full" title={`Running: ${kpis.runningVehicles}`} />
            <div style={{ width: `${idlePct}%` }} className="bg-blue-400 h-full" title={`Idle: ${kpis.idleVehicles}`} />
            <div style={{ width: `${maintPct}%` }} className="bg-amber-500 h-full" title={`Maintenance: ${kpis.maintenanceVehicles}`} />
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{kpis.runningVehicles} Running</span>
            <span className="text-blue-700 dark:text-blue-400 font-medium">{kpis.idleVehicles} Idle</span>
            <span className="text-amber-700 dark:text-amber-400 font-medium">{kpis.maintenanceVehicles} Maint.</span>
          </div>
        </div>

        {/* KPI 2: Freight Revenue */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Freight Revenue</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-indigo-950 dark:text-indigo-200 tabular-nums">
                {formatINR(kpis.totalFreightRevenue)}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-indigo-700 dark:text-indigo-400">{kpis.totalTrips} LRs / trips</span>
            <span>{kpis.totalCustomers} customers</span>
          </div>
        </div>

        {/* KPI 3: Operating Expenses */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-orange-300 dark:hover:border-orange-700 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Operating Expenses</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatINR(kpis.totalExpenses)}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
              <Fuel className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="text-orange-700 dark:text-orange-400 font-medium">Diesel {formatINR(kpis.totalDieselSpend)}</span>
            <span>Maint. {formatINR(kpis.maintenanceSpend)}</span>
          </div>
        </div>

        {/* KPI 4: Operating Profit & Margin */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Net Operating Profit</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    kpis.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {formatINR(kpis.netProfit)}
                </span>
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    kpis.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {profitMargin}%
                </span>
              </div>
            </div>
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                kpis.netProfit >= 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
              }`}
            >
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              style={{ width: `${Math.min(100, Math.max(4, Math.abs(profitMarginNum)))}%` }}
              className={`h-full rounded-full ${kpis.netProfit >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            <span>Salary {formatINR(kpis.driverSalaryExpense)}</span>
            <span>{kpis.totalDieselLitres.toFixed(0)} L fuel</span>
          </div>
        </div>

        {/* Row 2: Secondary KPIs */}
        <div className="p-4 rounded-xl bg-gradient-to-br from-teal-50/70 to-white dark:from-teal-950/25 dark:to-slate-900 border border-teal-200/80 dark:border-teal-900/60">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-teal-800 dark:text-teal-300">Customer Outstanding</div>
            <Building2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatINR(kpis.customerOutstanding)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">Opening Dr + Unpaid LRs (incl. GST)</div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-rose-50/70 to-white dark:from-rose-950/25 dark:to-slate-900 border border-rose-200/80 dark:border-rose-900/60">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-rose-800 dark:text-rose-300">Supplier Outstanding</div>
            <Wallet className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatINR(kpis.supplierOutstanding)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
            {kpis.totalSuppliers} vendors · Fuel pumps &amp; workshops
          </div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-amber-50/70 to-white dark:from-amber-950/25 dark:to-slate-900 border border-amber-200/80 dark:border-amber-900/60">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">Pending LR Billing</div>
            <ReceiptIndianRupee className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-amber-800 dark:text-amber-300 tabular-nums">
              {kpis.pendingLrBillingCount} LRs
            </span>
            <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
              ({formatINR(kpis.pendingLrBillingValue)})
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">Ready for freight invoice generation</div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-violet-50/70 to-white dark:from-violet-950/25 dark:to-slate-900 border border-violet-200/80 dark:border-violet-900/60">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-violet-900 dark:text-violet-300">Pending Unloading &amp; Advances</div>
            <ClipboardCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {kpis.pendingUnloadingCount} trips
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-600">·</span>
            <span className="font-mono text-sm font-semibold text-violet-800 dark:text-violet-300 tabular-nums">
              {formatINR(kpis.driverAdvances)} adv.
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
            Driver salary locked until unloading recorded
          </div>
        </div>
      </div>

      {/* Pinned Custom & AI Audit Report Widgets */}
      <PinnedDashboardReports onNavigate={onNavigate} />

      {/* Charts Row 1: Revenue/Expense/Profit Composed Chart + Expense Donut Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Monthly Revenue, Expenses &amp; Profit Performance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                INR aggregates across LR freight, diesel slips, and vehicle expenses
              </p>
            </div>
          </div>
          {data.monthlyTrend.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
              No monthly transaction records yet. Create LRs or load sample fleet data.
            </div>
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.monthlyTrend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="profitAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartTickColor }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip
                    formatter={(val: any) => formatINR(Number(val))}
                    contentStyle={chartTooltipStyle}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', color: chartTickColor }} />
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name="Profit Cushion"
                    fill="url(#profitAreaGrad)"
                    stroke="none"
                  />
                  <Bar
                    dataKey="revenue"
                    name="Freight Revenue"
                    fill="#2563eb"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={34}
                  />
                  <Bar
                    dataKey="expenses"
                    name="Total Expenses"
                    fill="#f97316"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={34}
                  />
                  <Line
                    type="monotone"
                    dataKey="profit"
                    name="Net Profit"
                    stroke="#059669"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#059669', strokeWidth: 2, stroke: resolvedDark ? '#0f172a' : '#ffffff' }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Colorful Donut Chart for Expense Share */}
        <div className="xl:col-span-5 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Operating Cost Breakdown
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Share of fleet spend by expense category</p>
          </div>
          {data.expenseByCategory.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
              No operating expenses logged yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center h-72">
              <div className="sm:col-span-6 h-56 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.expenseByCategory}
                      dataKey="amount"
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={78}
                      paddingAngle={3}
                    >
                      {data.expenseByCategory.map((_, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={EXPENSE_PALETTE[index % EXPENSE_PALETTE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any) => formatINR(Number(val))}
                      contentStyle={chartTooltipStyle}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="sm:col-span-6 space-y-2 max-h-64 overflow-y-auto pr-1">
                {data.expenseByCategory.map((item, idx) => {
                  const pct =
                    expenseTotalForPie > 0
                      ? ((item.amount / expenseTotalForPie) * 100).toFixed(1)
                      : '0.0';
                  const color = EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length];
                  return (
                    <div key={item.category} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{item.category}</span>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                          {pct}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pl-4 font-mono tabular-nums">
                        <span>{formatINR(item.amount)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Vehicle Profitability Visual Bar Chart + Compliance Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Vehicle-Wise Profitability Comparison
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Net freight profit per truck (green = profitable, rose = loss-making)
              </p>
            </div>
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: 'var(--vl-accent-text)' }}
              >
                Manage Fleet
              </button>
            )}
          </div>

          {topVehiclesChart.length > 0 && (
            <div className="px-5 pt-4 pb-2 border-b border-slate-100 dark:border-slate-800 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topVehiclesChart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                  <XAxis dataKey="registrationNumber" tick={{ fontSize: 10, fill: chartTickColor }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip
                    formatter={(val: any) => formatINR(Number(val))}
                    contentStyle={chartTooltipStyle}
                  />
                  <Bar dataKey="profit" name="Net Profit" radius={[4, 4, 0, 0]} maxBarSize={38}>
                    {topVehiclesChart.map((entry) => (
                      <Cell
                        key={entry.vehicleId}
                        fill={entry.profit >= 0 ? '#10b981' : '#e11d48'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Vehicle</th>
                  <th className="py-2.5 px-3 text-right">Trips</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3 text-right">Diesel</th>
                  <th className="py-2.5 px-3 text-right">Loan EMI</th>
                  <th className="py-2.5 px-3 text-right">Other / Sal.</th>
                  <th className="py-2.5 px-4 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {data.vehicleProfitability.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400 dark:text-slate-500">
                      No vehicles registered yet.
                    </td>
                  </tr>
                ) : (
                  data.vehicleProfitability.map((v) => (
                    <tr key={v.vehicleId} className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{v.registrationNumber}</div>
                        <div className="text-slate-500 dark:text-slate-400 capitalize">{v.vehicleType} · {v.status}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {v.trips}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 dark:text-blue-400 font-medium">
                        {formatINR(v.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                        {formatINR(v.dieselCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700 dark:text-indigo-400 font-medium">
                        {(v.emiCost ?? 0) > 0 ? formatINR(v.emiCost) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {formatINR(v.otherCost + v.salaryCost)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                          v.profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {formatINR(v.profit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Vehicle Document Expiry Alert Widget */}
        <div className="xl:col-span-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                <h2 className="font-display text-sm font-bold text-amber-950 dark:text-amber-200 truncate">
                  Vehicle Document Expiry Alerts
                </h2>
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300/80 mt-0.5">
                Live compliance tracker across all 11+ vehicle documents
              </p>
            </div>
            {(hasPermission('dashboard.view') || hasPermission('masters.view')) && (
              <button
                type="button"
                onClick={() => {
                  try {
                    window.sessionStorage.setItem('vl_reports_open_tab', 'vehicle_doc_expiry');
                  } catch {
                    // ignore storage errors
                  }
                  onNavigate('reports');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <span>Expiry Report</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Exact Live Bucket Counters: Expired (Red), Expiring in 15 Days (Orange), Expiring in 30 Days (Amber) */}
          <div className="grid grid-cols-3 gap-2 p-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
            <button
              type="button"
              onClick={() =>
                setAlertBucketFilter((prev) => (prev === 'expired' ? 'all' : 'expired'))
              }
              className={`rounded-lg px-2.5 py-2 text-left border transition-all cursor-pointer ${
                alertBucketFilter === 'expired'
                  ? 'bg-red-100 dark:bg-red-950/70 border-red-400 dark:border-red-700 ring-1 ring-red-400/50'
                  : 'bg-red-50/90 dark:bg-red-950/35 border-red-200 dark:border-red-900/70 hover:bg-red-100/70'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide text-red-700 dark:text-red-400">
                Expired
              </div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-red-800 dark:text-red-300 leading-tight mt-0.5">
                {docAlerts?.expiredCount ?? 0}
              </div>
              <div className="text-[10px] text-red-600/90 dark:text-red-400/80">Overdue</div>
            </button>

            <button
              type="button"
              onClick={() =>
                setAlertBucketFilter((prev) => (prev === 'urgent_15' ? 'all' : 'urgent_15'))
              }
              className={`rounded-lg px-2.5 py-2 text-left border transition-all cursor-pointer ${
                alertBucketFilter === 'urgent_15'
                  ? 'bg-orange-100 dark:bg-orange-950/70 border-orange-400 dark:border-orange-700 ring-1 ring-orange-400/50'
                  : 'bg-orange-50/90 dark:bg-orange-950/35 border-orange-200 dark:border-orange-900/70 hover:bg-orange-100/70'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide text-orange-700 dark:text-orange-400">
                In 15 Days
              </div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-orange-800 dark:text-orange-300 leading-tight mt-0.5">
                {docAlerts?.expiring15Count ?? 0}
              </div>
              <div className="text-[10px] text-orange-600/90 dark:text-orange-400/80">0–15 Days</div>
            </button>

            <button
              type="button"
              onClick={() =>
                setAlertBucketFilter((prev) => (prev === 'warning_30' ? 'all' : 'warning_30'))
              }
              className={`rounded-lg px-2.5 py-2 text-left border transition-all cursor-pointer ${
                alertBucketFilter === 'warning_30'
                  ? 'bg-amber-100 dark:bg-amber-950/70 border-amber-400 dark:border-amber-700 ring-1 ring-amber-400/50'
                  : 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/70 hover:bg-amber-100/70'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                In 30 Days
              </div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-amber-800 dark:text-amber-300 leading-tight mt-0.5">
                {docAlerts?.expiring30Count ?? 0}
              </div>
              <div className="text-[10px] text-amber-600/90 dark:text-amber-400/80">16–30 Days</div>
            </button>
          </div>

          {alertBucketFilter !== 'all' && (
            <div className="px-4 py-1.5 bg-slate-100/80 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px]">
              <span className="text-slate-600 dark:text-slate-300 font-medium">
                Filtered:{' '}
                {alertBucketFilter === 'expired'
                  ? 'Expired Documents'
                  : alertBucketFilter === 'urgent_15'
                  ? 'Expiring in 15 Days'
                  : 'Expiring in 16–30 Days'}
              </span>
              <button
                type="button"
                onClick={() => setAlertBucketFilter('all')}
                className="text-blue-700 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
              >
                Show All
              </button>
            </div>
          )}

          {/* Urgent Vehicle Documents List */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[340px] overflow-y-auto flex-1">
            {(() => {
              const allVehicleAlerts = docAlerts?.alerts || [];
              const filteredVehicleAlerts =
                alertBucketFilter === 'all'
                  ? allVehicleAlerts
                  : allVehicleAlerts.filter((a) => a.severity === alertBucketFilter);

              if (filteredVehicleAlerts.length === 0) {
                return (
                  <div className="p-6 text-center text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    {allVehicleAlerts.length === 0
                      ? 'All vehicle compliance documents are valid beyond 30 days.'
                      : 'No documents in this filter bucket.'}
                  </div>
                );
              }

              return filteredVehicleAlerts.slice(0, 12).map((alert, idx) => (
                <div
                  key={`${alert.vehicleId}-${alert.documentTypeId ?? alert.documentName}-${idx}`}
                  className={`px-4 py-2.5 flex items-center justify-between gap-2.5 ${
                    alert.severity === 'expired'
                      ? 'bg-red-50/55 dark:bg-red-950/20'
                      : alert.severity === 'urgent_15'
                      ? 'bg-orange-50/45 dark:bg-orange-950/15'
                      : 'hover:bg-amber-50/40 dark:hover:bg-amber-950/20'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        {alert.registrationNumber}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 tabular-nums ${
                          alert.severity === 'expired'
                            ? 'bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300'
                            : alert.severity === 'urgent_15'
                            ? 'bg-orange-100 dark:bg-orange-900/50 text-orange-700 dark:text-orange-300'
                            : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {alert.daysRemaining < 0
                          ? `Expired ${Math.abs(alert.daysRemaining)}d`
                          : alert.daysRemaining === 0
                          ? 'Expires Today'
                          : `Due ${alert.daysRemaining}d`}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {alert.documentName}
                      </span>
                      {' · Exp '}
                      <span className="font-mono">{alert.expiryDate}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {alert.attachmentDocId && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            docId: alert.attachmentDocId!,
                            title: `${alert.registrationNumber} — ${alert.documentName}`,
                          })
                        }
                        title="Preview attached PDF/image"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-blue-700 hover:border-blue-300 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {hasPermission('masters.view') && (
                      <button
                        type="button"
                        onClick={() =>
                          navigateToEdit({
                            type: 'vehicle',
                            id: alert.vehicleId,
                            identifier: alert.registrationNumber,
                            subTab: 'docs_expiry',
                          })
                        }
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        Renew / Open
                      </button>
                    )}
                  </div>
                </div>
              ));
            })()}
          </div>

          {/* Preserve Driver Licence (DL) Expiry Alerts if present */}
          {data.complianceAlerts.some((a) => a.entityType === 'driver') && (
            <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-4 py-2.5">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Driver Licence Alerts
                </span>
                {hasPermission('masters.view') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('drivers')}
                    className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Open Drivers
                  </button>
                )}
              </div>
              <div className="space-y-1 max-h-24 overflow-y-auto">
                {data.complianceAlerts
                  .filter((a) => a.entityType === 'driver')
                  .slice(0, 4)
                  .map((dl, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        {dl.name} · <span className="font-mono">{dl.expiryDate}</span>
                      </span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          dl.severity === 'expired'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {dl.daysRemaining < 0
                          ? `Exp ${Math.abs(dl.daysRemaining)}d`
                          : `Due ${dl.daysRemaining}d`}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* e-Way Bill Validity Alerts Card (In-Transit LRs Expiring <= 24h or Expired) */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div
          className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
            (data.ewayBillAlerts?.expiredCount || 0) > 0
              ? 'border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/25'
              : (data.ewayBillAlerts?.expiring24hCount || 0) > 0
                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25'
                : 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/15'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                (data.ewayBillAlerts?.expiredCount || 0) > 0
                  ? 'bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300'
                  : (data.ewayBillAlerts?.expiring24hCount || 0) > 0
                    ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                e-Way Bill Validity Alerts
              </h2>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Active / in-transit LRs expiring within 24 hours or already expired
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(data.ewayBillAlerts?.expiredCount || 0) > 0 && (
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                {data.ewayBillAlerts?.expiredCount} Expired
              </span>
            )}
            {(data.ewayBillAlerts?.expiring24hCount || 0) > 0 && (
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                {data.ewayBillAlerts?.expiring24hCount} Expiring &le;24h
              </span>
            )}
            {hasPermission('operations.view') && (
              <button
                type="button"
                onClick={() => onNavigate('operations')}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: 'var(--vl-accent-text)' }}
              >
                Open LR Register
              </button>
            )}
          </div>
        </div>

        {!data.ewayBillAlerts || data.ewayBillAlerts.alerts.length === 0 ? (
          <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>All active in-transit e-Way Bills are valid with more than 24 hours remaining.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-60 overflow-y-auto">
            {data.ewayBillAlerts.alerts.map((ewb) => (
              <div
                key={ewb.lrId}
                className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      LR #{ewb.lrNumber}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {ewb.vehicleNumber}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ewb.loadingStation} → {ewb.destinationStation}
                    </span>
                    {ewb.ewayBillNumber && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        EWB: {ewb.ewayBillNumber}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Driver: {ewb.driverName} · Valid Until:{' '}
                    <span className="font-mono">{formatEwayDateTime(ewb.ewayBillValidUntil)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                      ewb.status === 'expired'
                        ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                        : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    {ewb.label}
                  </span>
                  {hasPermission('operations.view') && (
                    <button
                      type="button"
                      onClick={() =>
                        navigateToEdit({
                          type: 'lr',
                          id: ewb.lrId,
                          identifier: ewb.lrNumber,
                        })
                      }
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Extend / Update
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Upcoming & Due Vehicle EMIs Card (Automated Auto-Debit Cash-Flow Planner) */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/25 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Upcoming &amp; Due Vehicle EMIs
              </h2>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {emiSummary?.monthLabel || 'This Month'} EMI outflow, Auto-Debit status &amp; next 7 days bank balance planning
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {emiSummary && emiSummary.activeLoansCount > 0 && (
              <span className="text-[11px] font-mono font-semibold px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300">
                {emiSummary.activeLoansCount} Active Loan{emiSummary.activeLoansCount === 1 ? '' : 's'} · {emiSummary.autoDebitEnabledCount} Auto-Debit ON
              </span>
            )}
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: 'var(--vl-accent-text)' }}
              >
                Manage Vehicle Loans
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          {/* Left: This Month EMI Outflow (Paid vs Remaining) + Bank Balance Needs */}
          <div className="lg:col-span-5 p-4 space-y-3.5">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  This Month
                </div>
                <div className="text-base font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {formatINR(emiSummary?.thisMonthScheduledTotal ?? 0)}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {emiSummary?.thisMonthScheduledCount ?? 0} EMI{(emiSummary?.thisMonthScheduledCount ?? 0) === 1 ? '' : 's'}
                </div>
              </div>

              <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                  Paid / Posted
                </div>
                <div className="text-base font-display font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-300 mt-0.5">
                  {formatINR(emiSummary?.thisMonthPaidTotal ?? 0)}
                </div>
                <div className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80">
                  {emiSummary?.thisMonthPaidCount ?? 0} Done
                </div>
              </div>

              <div className="rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-400">
                  Remaining
                </div>
                <div className="text-base font-display font-bold font-mono tabular-nums text-amber-900 dark:text-amber-300 mt-0.5">
                  {formatINR(emiSummary?.thisMonthRemainingTotal ?? 0)}
                </div>
                <div className="text-[10px] text-amber-800/80 dark:text-amber-400/80">
                  {emiSummary?.thisMonthRemainingCount ?? 0} Pending
                </div>
              </div>
            </div>

            {/* Monthly EMI Progress Bar */}
            {(emiSummary?.thisMonthScheduledTotal ?? 0) > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Monthly EMI Completion</span>
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                    {Math.min(
                      100,
                      Math.round(
                        ((emiSummary?.thisMonthPaidTotal ?? 0) /
                          Math.max(1, emiSummary?.thisMonthScheduledTotal ?? 1)) *
                          100
                      )
                    )}
                    %
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((emiSummary?.thisMonthPaidTotal ?? 0) /
                            Math.max(1, emiSummary?.thisMonthScheduledTotal ?? 1)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Bank Account Balance Readiness (Next 7 Days) */}
            {emiSummary && emiSummary.bankBalanceNeeds.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Bank Balance Needed (Next 7 Days)
                </div>
                <div className="space-y-1.5">
                  {emiSummary.bankBalanceNeeds.map((bn) => {
                    const shortfall = bn.currentBalance < bn.dueNext7DaysAmount;
                    return (
                      <div
                        key={bn.bankAccountId}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                          shortfall
                            ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900'
                            : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {bn.bankAccountName}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            Book Bal: <span className="font-mono">{formatINR(bn.currentBalance)}</span> · {bn.dueNext7DaysCount} EMI{bn.dueNext7DaysCount === 1 ? '' : 's'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            {formatINR(bn.dueNext7DaysAmount)}
                          </div>
                          {shortfall && (
                            <div className="text-[10px] font-bold text-red-700 dark:text-red-400">
                              Low Balance
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right: EMIs Due in Next 7 Days (and Overdue) */}
          <div className="lg:col-span-7 flex flex-col">
            <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <CalendarClock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>EMIs Due in Next 7 Days ({emiSummary?.upcoming7Days.length ?? 0})</span>
              </div>
              {(emiSummary?.overdueCount ?? 0) > 0 && (
                <span className="text-[11px] font-bold text-red-700 dark:text-red-400">
                  {emiSummary?.overdueCount} Overdue ({formatINR(emiSummary?.overdueTotal ?? 0)})
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[240px] overflow-y-auto flex-1">
              {!emiSummary || emiSummary.upcoming7Days.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {emiSummary?.activeLoansCount
                    ? 'No unpaid vehicle EMIs due in the next 7 days.'
                    : 'No active vehicle loans configured yet. Open any vehicle → Loan tab to add bank finance & enable Auto-Debit EMI.'}
                </div>
              ) : (
                emiSummary.upcoming7Days.map((item) => (
                  <div
                    key={item.emiId}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                      item.daysUntilDue < 0
                        ? 'bg-red-50/50 dark:bg-red-950/20'
                        : item.daysUntilDue === 0
                        ? 'bg-amber-50/50 dark:bg-amber-950/20'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {item.registrationNumber}
                        </span>
                        <span className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                          {item.financierName} · EMI #{item.installmentNumber}/{item.tenureMonths}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>Bank: <strong className="text-slate-700 dark:text-slate-300">{item.bankAccountName}</strong></span>
                        <span>· Due <strong className="font-mono">{item.dueDate}</strong></span>
                        <span
                          className={`font-semibold ${
                            item.daysUntilDue < 0
                              ? 'text-red-700 dark:text-red-400'
                              : item.daysUntilDue === 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-blue-700 dark:text-blue-400'
                          }`}
                        >
                          {item.daysUntilDue < 0
                            ? `Overdue ${Math.abs(item.daysUntilDue)}d`
                            : item.daysUntilDue === 0
                            ? 'Due Today'
                            : `In ${item.daysUntilDue}d`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-right">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatINR(item.emiAmount)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {item.autoDebitEnabled ? 'Auto-Debit ON' : 'Manual'}
                        </div>
                      </div>
                      {hasPermission('masters.view') && (
                        <button
                          type="button"
                          onClick={() =>
                            navigateToEdit({
                              type: 'vehicle',
                              id: item.vehicleId,
                              identifier: item.registrationNumber,
                              subTab: 'loan',
                            })
                          }
                          className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                        >
                          Open Loan
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Customer Revenue & Daily Transactions */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Customer Revenue &amp; Outstanding
            </h2>
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('customers')}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: 'var(--vl-accent-text)' }}
              >
                View Customers
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-3 text-right">Freight</th>
                  <th className="py-2.5 px-4 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {data.customerPerformance.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400 dark:text-slate-500">
                      No customers added yet.
                    </td>
                  </tr>
                ) : (
                  data.customerPerformance.map((c) => (
                    <tr key={c.customerId} className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{c.customerName}</div>
                        <div className="text-slate-500 dark:text-slate-400">{c.trips} trips · Unbilled {formatINR(c.unbilled)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-800 dark:text-indigo-400 font-medium">
                        {formatINR(c.freight)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-teal-800 dark:text-teal-400">
                        {formatINR(c.outstanding)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Recent Business Transactions
            </h2>
            {hasPermission('operations.view') && (
              <button
                type="button"
                onClick={() => onNavigate('lrs')}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: 'var(--vl-accent-text)' }}
              >
                Open LR Register
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Type / Ref</th>
                  <th className="py-2.5 px-3">Party / Vehicle</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {data.recentTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400 dark:text-slate-500">
                      No operational transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-blue-50/30 dark:hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {tx.date}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{tx.type}</div>
                        <div className="font-mono text-slate-500 dark:text-slate-400">{tx.reference} · {tx.status}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800 dark:text-slate-200 font-medium">{tx.party}</div>
                        <div className="font-mono text-slate-500 dark:text-slate-400">{tx.vehicle}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold whitespace-nowrap tabular-nums">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            tx.direction === 'credit' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {tx.direction === 'credit' ? (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          )}
                          {formatINR(tx.amount)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {previewDoc && (
        <VehicleDocPreviewModal
          docId={previewDoc.docId}
          title={previewDoc.title}
          onClose={() => setPreviewDoc(null)}
        />
      )}
    </div>
  );
}
