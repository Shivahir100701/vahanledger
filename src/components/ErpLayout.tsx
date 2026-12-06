import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Building2,
  ClipboardList,
  FileSpreadsheet,
  Fuel,
  LayoutDashboard,
  LogOut,
  Menu,
  Phone,
  ReceiptIndianRupee,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomModules } from '../context/CustomModulesContext';
import { apiRequest } from '../lib/api';
import { getCustomModuleIcon } from '../lib/custom-module-icons';
import { hasTabAccess, isCompanyOwnerRole, ROLE_DEFINITIONS } from '../shared/erp-types';
import { CompanyBrandingAssets, getCompanyBranding } from '../lib/branding';

interface SearchResults {
  customers: Array<{ id: number; title: string; subtitle: string | null; extra: string | null }>;
  vehicles: Array<{ id: number; title: string; subtitle: string | null; extra: string | null }>;
  drivers: Array<{ id: number; title: string; subtitle: string | null; extra: string | null }>;
  suppliers: Array<{ id: number; title: string; subtitle: string | null; extra: string | null }>;
  lrs: Array<{ id: number; title: string; subtitle: string | null; extra: string | null }>;
}

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Owner Dashboard', icon: LayoutDashboard },
      { id: 'ai_assistant', label: 'AI Business Analyst', icon: Bot },
    ],
  },
  {
    label: 'Master Management',
    items: [
      { id: 'customers', label: 'Customers & Parties', icon: Building2 },
      { id: 'suppliers', label: 'Suppliers & Pumps', icon: Wallet },
      { id: 'vehicles', label: 'Vehicles & Compliance', icon: Truck },
      { id: 'drivers', label: 'Drivers (S/o Master)', icon: UserCheck },
      { id: 'other_masters', label: 'Other Masters & Rates', icon: ClipboardList },
    ],
  },
  {
    label: 'Live Operations',
    items: [
      { id: 'lrs', label: 'LR, Loading & Unloading', icon: FileSpreadsheet },
      { id: 'diesel', label: 'Diesel & Vehicle Expenses', icon: Fuel },
    ],
  },
  {
    label: 'Finance & Accounting',
    items: [
      { id: 'accounting', label: 'Accounting, Purchases & GST', icon: ReceiptIndianRupee },
    ],
  },
  {
    label: 'Custom Modules',
    items: [],
  },
  {
    label: 'Administration',
    items: [
      { id: 'company', label: 'Company Profile & Settings', icon: Settings },
      { id: 'form_config', label: 'Form Configuration', icon: Sliders },
      { id: 'developer_tools', label: 'Developer Tools', icon: Wrench },
      { id: 'users', label: 'Users & RBAC Roles', icon: Users },
      { id: 'audit', label: 'Audit Logs', icon: ShieldCheck },
    ],
  },
];

export function ErpLayout({
  activeTab,
  onSelectTab,
  children,
}: {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  children: React.ReactNode;
}) {
  const { erp, hasPermission, switchCompany, logout } = useAuth();
  const { accessibleModules } = useCustomModules();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [branding, setBranding] = useState<CompanyBrandingAssets>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (erp?.activeCompany.id) {
      setBranding(getCompanyBranding(erp.activeCompany.id));
    }
    const onBrandingChange = () => {
      if (erp?.activeCompany.id) {
        setBranding(getCompanyBranding(erp.activeCompany.id));
      }
    };
    window.addEventListener('company_branding_updated', onBrandingChange);
    return () => window.removeEventListener('company_branding_updated', onBrandingChange);
  }, [erp?.activeCompany.id]);

  // Global "/" search shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`);
        setSearchResults(res);
        setSearchOpen(true);
      } catch {
        setSearchResults(null);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  if (!erp) return null;

  const isOwner = isCompanyOwnerRole(erp.activeRole, erp.user.isSuperAdmin);
  const customModuleKeys = new Set(accessibleModules.map((m) => m.moduleKey));
  const knownGroupLabels = new Set(NAV_GROUPS.map((g) => g.label));

  const visibleNavGroups = NAV_GROUPS.map((group) => {
    const builtInItems = group.items.filter((item) =>
      hasTabAccess(item.id, hasPermission, { isOwner, customModuleKeys })
    );
    const dynamicItems = accessibleModules
      .filter((m) => {
        const targetGroup = knownGroupLabels.has(m.sidebarGroup)
          ? m.sidebarGroup
          : 'Custom Modules';
        return targetGroup === group.label;
      })
      .map((m) => ({
        id: `custom:${m.moduleKey}`,
        label: m.name,
        icon: getCustomModuleIcon(m.icon),
      }));

    return {
      ...group,
      items: [...builtInItems, ...dynamicItems],
    };
  }).filter((group) => group.items.length > 0);

  const activeCustomMod = activeTab.startsWith('custom:')
    ? accessibleModules.find((m) => `custom:${m.moduleKey}` === activeTab)
    : undefined;

  const activeNavLabel =
    activeCustomMod?.pluralName ||
    activeCustomMod?.name ||
    NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeTab)?.label ||
    'Dashboard';

  const canViewMasters = hasPermission('masters.view');
  const canViewOps = hasPermission('operations.view');

  const hasSearchHits =
    searchResults &&
    ((canViewMasters &&
      (searchResults.customers.length > 0 ||
        searchResults.vehicles.length > 0 ||
        searchResults.drivers.length > 0 ||
        searchResults.suppliers.length > 0)) ||
      (canViewOps && searchResults.lrs.length > 0));

  const sidebarContent = (
    <div className="h-full flex flex-col bg-slate-900 text-slate-200">
      <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          {branding.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt="Logo"
              className="w-8 h-8 rounded object-contain bg-white p-0.5 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-md bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
              {erp.activeCompany.name.slice(0, 2).toUpperCase() || <Truck className="w-4 h-4" />}
            </div>
          )}
          <div className="min-w-0">
            <span
              className="font-display text-sm font-bold tracking-tight text-white block truncate"
              title={erp.activeCompany.name}
            >
              {erp.activeCompany.name || 'VahanLedger'}
            </span>
            <div className="text-[10px] text-slate-400 font-mono truncate flex items-center gap-1.5">
              <span>{erp.activeCompany.code}</span>
              {erp.activeCompany.gstin ? (
                <>
                  <span>·</span>
                  <span className="text-blue-400 font-semibold truncate">
                    GSTIN: {erp.activeCompany.gstin}
                  </span>
                </>
              ) : (
                <>
                  <span>·</span>
                  <span>{erp.activeCompany.city || 'Transporter'}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden text-slate-400 hover:text-white cursor-pointer ml-1"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-Company Tenant Switcher */}
      <div className="px-3 py-3 border-b border-slate-800">
        <label className="block text-[11px] font-medium text-slate-400 mb-1.5 px-1">
          Active Transport Company
        </label>
        <select
          value={erp.activeCompany.id}
          onChange={(e) => switchCompany(Number(e.target.value))}
          className="w-full px-2.5 py-2 text-xs font-medium rounded-md bg-slate-800 border border-slate-700 text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          {erp.companies.map((c) => (
            <option key={c.company.id} value={c.company.id}>
              {c.company.name} ({c.company.code})
            </option>
          ))}
        </select>
        <div className="mt-1.5 px-1 text-[11px] text-slate-400 truncate">
          Role: {ROLE_DEFINITIONS[erp.activeRole]?.label || erp.activeRole}
        </div>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {visibleNavGroups.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-blue-700 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Account Footer */}
      <div className="p-3 border-t border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">{erp.user.fullName}</div>
          <div className="text-[11px] text-slate-400 truncate">{erp.user.email}</div>
        </div>
        <button
          type="button"
          onClick={logout}
          title="Sign out"
          className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-800 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div className="flex-1 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Contextual Header */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-8 h-14 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="font-semibold text-slate-900 truncate">{erp.activeCompany.name}</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-600 truncate">{activeNavLabel}</span>
              {erp.activeCompany.gstin && (
                <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">
                  GST: {erp.activeCompany.gstin}
                </span>
              )}
              {erp.activeCompany.phone && (
                <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                  <Phone className="w-3 h-3 text-slate-400" />
                  {erp.activeCompany.phone}
                </span>
              )}
            </div>
          </div>

          {/* Global ERP Search */}
          <div className="relative w-full max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => searchResults && setSearchOpen(true)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search LR, vehicle, driver, customer (Press /)"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="absolute right-0 mt-1.5 w-full sm:w-96 rounded-lg bg-white border border-slate-200 shadow-lg z-50 max-h-80 overflow-y-auto p-2 text-xs">
                <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 text-[11px] text-slate-400">
                  <span>Global Search Results</span>
                  <button type="button" onClick={() => setSearchOpen(false)} className="hover:text-slate-700 cursor-pointer">Close</button>
                </div>
                {!hasSearchHits ? (
                  <div className="p-4 text-center text-slate-400">No matching records in {erp.activeCompany.name}.</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {canViewMasters &&
                      searchResults?.vehicles.map((v) => (
                        <button
                          key={`v-${v.id}`}
                          type="button"
                          onClick={() => {
                            onSelectTab('vehicles');
                            setSearchOpen(false);
                          }}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between cursor-pointer"
                        >
                          <span className="font-mono font-semibold text-slate-900">{v.title}</span>
                          <span className="text-slate-500">Vehicle · {v.extra}</span>
                        </button>
                      ))}
                    {canViewMasters &&
                      searchResults?.customers.map((c) => (
                        <button
                          key={`c-${c.id}`}
                          type="button"
                          onClick={() => {
                            onSelectTab('customers');
                            setSearchOpen(false);
                          }}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between cursor-pointer"
                        >
                          <span className="font-medium text-slate-900">{c.title}</span>
                          <span className="text-slate-500">Customer · {c.extra}</span>
                        </button>
                      ))}
                    {canViewMasters &&
                      searchResults?.drivers.map((d) => (
                        <button
                          key={`d-${d.id}`}
                          type="button"
                          onClick={() => {
                            onSelectTab('drivers');
                            setSearchOpen(false);
                          }}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between cursor-pointer"
                        >
                          <span className="font-medium text-slate-900">{d.title} S/o {d.subtitle}</span>
                          <span className="text-slate-500">Driver</span>
                        </button>
                      ))}
                    {canViewOps &&
                      searchResults?.lrs.map((l) => (
                        <button
                          key={`l-${l.id}`}
                          type="button"
                          onClick={() => {
                            onSelectTab('lrs');
                            setSearchOpen(false);
                          }}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between cursor-pointer"
                        >
                          <span className="font-mono font-semibold text-slate-900">{l.title}</span>
                          <span className="text-slate-500">{l.subtitle} &rarr; {l.extra}</span>
                        </button>
                      ))}
                    {canViewMasters &&
                      searchResults?.suppliers.map((s) => (
                        <button
                          key={`s-${s.id}`}
                          type="button"
                          onClick={() => {
                            onSelectTab('suppliers');
                            setSearchOpen(false);
                          }}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between cursor-pointer"
                        >
                          <span className="font-medium text-slate-900">{s.title}</span>
                          <span className="text-slate-500">Supplier</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
