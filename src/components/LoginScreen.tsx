import { ShieldCheck, Truck, Building2, FileSpreadsheet, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LoginScreen() {
  const { signInWithGoogle, loading, authError } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 grid grid-cols-1 lg:grid-cols-12">
      {/* Left Enterprise Overview Column */}
      <div className="lg:col-span-7 bg-slate-900 dark:bg-slate-950 text-slate-100 p-8 lg:p-14 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
        <div>
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center text-white"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              <Truck className="w-5 h-5" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-white">
              VahanLedger
            </span>
          </div>

          <div className="mt-12 max-w-xl">
            <p className="text-xs font-medium text-blue-300 tracking-wide">
              Transport Management ERP · India
            </p>
            <h1 className="mt-3 font-display text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
              Complete Fleet, Freight & Accounting Control in One Operating System.
            </h1>
            <p className="mt-4 text-sm lg:text-base text-slate-300 leading-relaxed">
              Manage multi-company Indian transport operations with centralized master data,
              automated LR & unloading shortage math, compliance expiry monitoring, role-based
              access control, and live AI financial intelligence.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-6 border-t border-slate-800 pt-8 max-w-xl">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
                <span>Multi-Company Isolation</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Separate tenant masters, LR series, financial records, and centralized back-office
                role templates.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
                <span>Duplicate-Safe Masters</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Automated GSTIN, vehicle registration, mobile, and driving licence duplicate guards
                with full audit logs.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <FileSpreadsheet className="w-4 h-4 text-blue-400 shrink-0" />
                <span>Unloading-Gated Settlements</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Configurable 13-step transport workflow linking LR loading, shortage deductions, and
                driver salary eligibility.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Truck className="w-4 h-4 text-blue-400 shrink-0" />
                <span>Compliance & Profitability</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Live Insurance, Fitness, Permit, PUC, and DL expiry alerts alongside vehicle-wise
                profitability tracking.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-slate-800 text-xs text-slate-400 flex items-center justify-between">
          <span>VahanLedger Enterprise ERP</span>
          <span>PostgreSQL Persistent Architecture</span>
        </div>
      </div>

      {/* Right Sign-In Column */}
      <div className="lg:col-span-5 flex items-center justify-center p-8 lg:p-14 bg-white dark:bg-slate-900">
        <div className="w-full max-w-sm">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Sign in to workspace</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Authenticate with your authorized Google account to access your transport company ledger
            and fleet operations.
          </p>

          {authError && (
            <div className="mt-5 p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={signInWithGoogle}
            className="mt-6 w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            style={{ backgroundColor: 'var(--vl-accent)' }}
          >
            <span>{loading ? 'Verifying session...' : 'Continue with Google'}</span>
            {!loading && <ArrowRight className="w-4 h-4" />}
          </button>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
            <p className="font-medium text-slate-700 dark:text-slate-300">Enterprise Security Controls</p>
            <p>
              Sessions are verified server-side on every API request. All master changes, role
              updates, and operational entries are recorded in the tenant audit trail.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
