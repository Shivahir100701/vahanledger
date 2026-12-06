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
  ClipboardCheck,
  Database,
  Download,
  Fuel,
  IndianRupee,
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
import { useAuth } from '../context/AuthContext';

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
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiRequest<DashboardData>('/api/dashboard');
      setData(res);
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
        <div className="h-28 rounded-xl bg-gradient-to-r from-slate-800 to-blue-900 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-28 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-xl bg-white border border-red-200 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-red-700">Dashboard data unavailable</p>
          <p className="text-xs text-slate-600 mt-1">{error}</p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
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
      <div className="rounded-xl bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-950 text-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-blue-300">
              <span>{erp?.activeCompany.name}</span>
              <span>·</span>
              <span>FY {erp?.activeCompany.financialYear}</span>
              {erp?.activeCompany.gstin && (
                <span className="font-mono bg-blue-900/80 border border-blue-400/30 px-1.5 py-0.5 rounded text-[10px] text-blue-200">
                  GST: {erp.activeCompany.gstin}
                </span>
              )}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              Owner Executive Command Center
            </h1>
            <p className="text-xs text-slate-300">
              Real-time fleet utilization, freight P&amp;L, GST receivables, fuel efficiency, and RTO compliance health
            </p>
            {/* Live Company Contact Bar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 pt-1 border-t border-white/10 mt-2">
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
        <div className="p-6 rounded-xl bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-base font-bold text-slate-900">
              Start recording live transport operations for {erp?.activeCompany.name}
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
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
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                Add First Vehicle
              </button>
            )}
            {hasPermission('company.manage') && (
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedSample}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'Populating PostgreSQL...' : 'Load Sample Indian Fleet Data'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Grid — Color-Coded Medallions + Visual Progress Bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Fleet Utilization */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-xs hover:border-blue-300 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Fleet Utilization</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {kpis.totalVehicles}
                </span>
                <span className="text-xs text-slate-500">trucks ({kpis.activeVehicles} active)</span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
          </div>
          {/* Segmented Fleet Bar */}
          <div className="mt-3 h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
            <div style={{ width: `${runningPct}%` }} className="bg-emerald-500 h-full" title={`Running: ${kpis.runningVehicles}`} />
            <div style={{ width: `${idlePct}%` }} className="bg-blue-400 h-full" title={`Idle: ${kpis.idleVehicles}`} />
            <div style={{ width: `${maintPct}%` }} className="bg-amber-500 h-full" title={`Maintenance: ${kpis.maintenanceVehicles}`} />
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] tabular-nums">
            <span className="text-emerald-700 font-semibold">{kpis.runningVehicles} Running</span>
            <span className="text-blue-700 font-medium">{kpis.idleVehicles} Idle</span>
            <span className="text-amber-700 font-medium">{kpis.maintenanceVehicles} Maint.</span>
          </div>
        </div>

        {/* KPI 2: Freight Revenue */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-xs hover:border-indigo-300 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Total Freight Revenue</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-indigo-950 tabular-nums">
                {formatINR(kpis.totalFreightRevenue)}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-indigo-700">{kpis.totalTrips} LRs / trips</span>
            <span>{kpis.totalCustomers} customers</span>
          </div>
        </div>

        {/* KPI 3: Operating Expenses */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-xs hover:border-orange-300 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Operating Expenses</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(kpis.totalExpenses)}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <Fuel className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
            <span className="text-orange-700 font-medium">Diesel {formatINR(kpis.totalDieselSpend)}</span>
            <span>Maint. {formatINR(kpis.maintenanceSpend)}</span>
          </div>
        </div>

        {/* KPI 4: Operating Profit & Margin */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-xs hover:border-emerald-300 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Net Operating Profit</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    kpis.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatINR(kpis.netProfit)}
                </span>
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    kpis.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {profitMargin}%
                </span>
              </div>
            </div>
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                kpis.netProfit >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
              }`}
            >
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              style={{ width: `${Math.min(100, Math.max(4, Math.abs(profitMarginNum)))}%` }}
              className={`h-full rounded-full ${kpis.netProfit >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
            <span>Salary {formatINR(kpis.driverSalaryExpense)}</span>
            <span>{kpis.totalDieselLitres.toFixed(0)} L fuel</span>
          </div>
        </div>

        {/* Row 2: Colored Accent Secondary KPIs */}
        <div className="p-4 rounded-xl bg-gradient-to-br from-teal-50/70 to-white border border-teal-200/80">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-teal-800">Customer Outstanding</div>
            <Building2 className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {formatINR(kpis.customerOutstanding)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">Opening Dr + Unpaid LRs (incl. GST)</div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-rose-50/70 to-white border border-rose-200/80">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-rose-800">Supplier Outstanding</div>
            <Wallet className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {formatINR(kpis.supplierOutstanding)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {kpis.totalSuppliers} vendors · Fuel pumps &amp; workshops
          </div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-amber-50/70 to-white border border-amber-200/80">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-amber-900">Pending LR Billing</div>
            <ReceiptIndianRupee className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-amber-800 tabular-nums">
              {kpis.pendingLrBillingCount} LRs
            </span>
            <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
              ({formatINR(kpis.pendingLrBillingValue)})
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">Ready for freight invoice generation</div>
        </div>

        <div className="p-4 rounded-xl bg-gradient-to-br from-violet-50/70 to-white border border-violet-200/80">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-violet-900">Pending Unloading &amp; Advances</div>
            <ClipboardCheck className="w-4 h-4 text-violet-600" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">
              {kpis.pendingUnloadingCount} trips
            </span>
            <span className="text-xs text-slate-400">·</span>
            <span className="font-mono text-sm font-semibold text-violet-800 tabular-nums">
              {formatINR(kpis.driverAdvances)} adv.
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            Driver salary locked until unloading recorded
          </div>
        </div>
      </div>

      {/* Charts Row 1: Revenue/Expense/Profit Composed Chart + Expense Donut Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 p-5 rounded-xl bg-white border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">
                Monthly Revenue, Expenses &amp; Profit Performance
              </h2>
              <p className="text-xs text-slate-500">
                INR aggregates across LR freight, diesel slips, and vehicle expenses
              </p>
            </div>
          </div>
          {data.monthlyTrend.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-slate-400">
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip
                    formatter={(val: any) => formatINR(Number(val))}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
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
                    dot={{ r: 4, fill: '#059669', strokeWidth: 2, stroke: '#ffffff' }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Colorful Donut Chart for Expense Share */}
        <div className="xl:col-span-5 p-5 rounded-xl bg-white border border-slate-200 shadow-xs">
          <div className="mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Operating Cost Breakdown
            </h2>
            <p className="text-xs text-slate-500">Share of fleet spend by expense category</p>
          </div>
          {data.expenseByCategory.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-slate-400">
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
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        fontSize: '12px',
                      }}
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
                          <span className="font-medium text-slate-700 truncate">{item.category}</span>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                          {pct}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pl-4 font-mono tabular-nums">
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
        <div className="xl:col-span-8 rounded-xl bg-white border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/60 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">
                Vehicle-Wise Profitability Comparison
              </h2>
              <p className="text-xs text-slate-500">
                Net freight profit per truck (green = profitable, rose = loss-making)
              </p>
            </div>
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Manage Fleet
              </button>
            )}
          </div>

          {topVehiclesChart.length > 0 && (
            <div className="px-5 pt-4 pb-2 border-b border-slate-100 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topVehiclesChart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="registrationNumber" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip
                    formatter={(val: any) => formatINR(Number(val))}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '12px' }}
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
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Vehicle</th>
                  <th className="py-2.5 px-3 text-right">Trips</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3 text-right">Diesel</th>
                  <th className="py-2.5 px-3 text-right">Other / Sal.</th>
                  <th className="py-2.5 px-4 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {data.vehicleProfitability.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No vehicles registered yet.
                    </td>
                  </tr>
                ) : (
                  data.vehicleProfitability.map((v) => (
                    <tr key={v.vehicleId} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900">{v.registrationNumber}</div>
                        <div className="text-slate-500 capitalize">{v.vehicleType} · {v.status}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {v.trips}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 font-medium">
                        {formatINR(v.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-orange-700">
                        {formatINR(v.dieselCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {formatINR(v.otherCost + v.salaryCost)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                          v.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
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

        {/* Compliance Expiry Watchlist */}
        <div className="xl:col-span-4 rounded-xl bg-white border border-slate-200 shadow-xs overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-amber-200 bg-amber-50/70 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-bold text-amber-950">
                Document Expiry Alerts
              </h2>
              <p className="text-xs text-amber-800">Insurance, Fitness, Permit, PUC &amp; DL (&le; 30d)</p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto flex-1">
            {data.complianceAlerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-emerald-700 font-medium">
                All registered vehicle and driver documents are valid beyond 30 days.
              </div>
            ) : (
              data.complianceAlerts.map((alert, idx) => (
                <div
                  key={idx}
                  className={`px-5 py-3 flex items-start justify-between gap-3 ${
                    alert.severity === 'expired' ? 'bg-rose-50/50' : 'hover:bg-amber-50/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {alert.name}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {alert.document} · Exp <span className="font-mono">{alert.expiryDate}</span>
                    </div>
                  </div>
                  <div
                    className={`text-xs font-mono font-bold whitespace-nowrap shrink-0 tabular-nums ${
                      alert.severity === 'expired' ? 'text-rose-700' : 'text-amber-700'
                    }`}
                  >
                    {alert.daysRemaining < 0
                      ? `Expired ${Math.abs(alert.daysRemaining)}d`
                      : `Due ${alert.daysRemaining}d`}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Customer Revenue & Daily Transactions */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 rounded-xl bg-white border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/60 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Customer Revenue &amp; Outstanding
            </h2>
            {hasPermission('masters.view') && (
              <button
                type="button"
                onClick={() => onNavigate('customers')}
                className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                View Customers
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-3 text-right">Freight</th>
                  <th className="py-2.5 px-4 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {data.customerPerformance.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400">
                      No customers added yet.
                    </td>
                  </tr>
                ) : (
                  data.customerPerformance.map((c) => (
                    <tr key={c.customerId} className="hover:bg-blue-50/30">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{c.customerName}</div>
                        <div className="text-slate-500">{c.trips} trips · Unbilled {formatINR(c.unbilled)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-800 font-medium">
                        {formatINR(c.freight)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-teal-800">
                        {formatINR(c.outstanding)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-7 rounded-xl bg-white border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/60 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Recent Business Transactions
            </h2>
            {hasPermission('operations.view') && (
              <button
                type="button"
                onClick={() => onNavigate('lrs')}
                className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open LR Register
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Type / Ref</th>
                  <th className="py-2.5 px-3">Party / Vehicle</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {data.recentTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      No operational transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-blue-50/30">
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                        {tx.date}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{tx.type}</div>
                        <div className="font-mono text-slate-500">{tx.reference} · {tx.status}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800 font-medium">{tx.party}</div>
                        <div className="font-mono text-slate-500">{tx.vehicle}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold whitespace-nowrap tabular-nums">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            tx.direction === 'credit' ? 'text-emerald-700' : 'text-rose-700'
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
    </div>
  );
}
