import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Bot,
  Building2,
  CalendarRange,
  CheckCheck,
  ClipboardList,
  FileSpreadsheet,
  Fuel,
  GitCompareArrows,
  Inbox,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Phone,
  Plug,
  ReceiptIndianRupee,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Sun,
  Truck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomModules } from '../context/CustomModulesContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import { getCustomModuleIcon } from '../lib/custom-module-icons';
import { hasTabAccess, isCompanyOwnerRole, ROLE_DEFINITIONS } from '../shared/erp-types';
import { InAppNotificationItem } from '../shared/phase3-types';
import { CompanyBrandingAssets, getCompanyBranding } from '../lib/branding';
import { navigateToEdit } from '../lib/navigation';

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
      { id: 'reports', label: 'Cross-Module Reports', icon: BarChart3 },
      { id: 'approver_inbox', label: 'Approver Inbox', icon: Inbox },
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
      { id: 'orders_planning', label: 'Orders & Planning Board', icon: CalendarRange },
      { id: 'lrs', label: 'LR, Loading & Unloading', icon: FileSpreadsheet },
      { id: 'diesel', label: 'Diesel & Vehicle Expenses', icon: Fuel },
      { id: 'route_map', label: 'Route & Fleet Map', icon: MapPin },
      { id: 'integrations', label: 'Integrations & OSRM', icon: Plug },
      { id: 'reconciliation', label: 'Trip Reconciliation', icon: GitCompareArrows },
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
      { id: 'developer_tools', label: 'Customization Studio', icon: Sliders },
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
  const { settings, resolvedDark, toggleLightDark } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [branding, setBranding] = useState<CompanyBrandingAssets>({});
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [notifications, setNotifications] = useState<InAppNotificationItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const loadPhase3Counters = useCallback(async () => {
    if (!erp?.activeCompany.id) return;
    try {
      const [apprRes, notifRes] = await Promise.all([
        apiRequest<{ count: number }>('/api/approvals/pending-count').catch(() => ({ count: 0 })),
        apiRequest<{ notifications: InAppNotificationItem[]; unreadCount: number }>(
          '/api/notifications'
        ).catch(() => ({ notifications: [], unreadCount: 0 })),
      ]);
      setPendingApprovals(Number(apprRes?.count || 0));
      setNotifications(Array.isArray(notifRes?.notifications) ? notifRes.notifications : []);
      setUnreadNotifications(Number(notifRes?.unreadCount || 0));
    } catch {
      // Non-blocking background counter fetch
    }
  }, [erp?.activeCompany.id]);

  useEffect(() => {
    void loadPhase3Counters();
    const onChanged = () => void loadPhase3Counters();
    window.addEventListener('vahanledger_approvals_changed', onChanged);
    const interval = window.setInterval(onChanged, 45000);
    return () => {
      window.removeEventListener('vahanledger_approvals_changed', onChanged);
      window.clearInterval(interval);
    };
  }, [loadPhase3Counters]);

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

  const isLightSidebar = settings.sidebar === 'light';
  const isTintedSidebar = settings.sidebar === 'tinted';

  const sidebarContent = (
    <div
      className={`h-full flex flex-col transition-colors duration-150 ${
        isLightSidebar
          ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800'
          : 'bg-slate-900 text-slate-200 border-r border-slate-800'
      }`}
      style={isTintedSidebar ? { backgroundColor: 'var(--vl-hero-from)' } : undefined}
    >
      <div
        className={`px-4 py-3.5 border-b flex items-center justify-between ${
          isLightSidebar
            ? 'border-slate-200 dark:border-slate-800'
            : 'border-slate-800/80'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {branding.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt="Logo"
              className="w-8 h-8 rounded object-contain bg-white p-0.5 shrink-0 border border-slate-200/40"
            />
          ) : (
            <div
              className="w-8 h-8 rounded-md text-white flex items-center justify-center font-bold text-xs shrink-0"
              style={{ backgroundColor: 'var(--vl-accent)' }}
            >
              {erp.activeCompany.name.slice(0, 2).toUpperCase() || <Truck className="w-4 h-4" />}
            </div>
          )}
          <div className="min-w-0">
            <span
              className={`font-display text-sm font-bold tracking-tight block truncate ${
                isLightSidebar ? 'text-slate-900 dark:text-white' : 'text-white'
              }`}
              title={erp.activeCompany.name}
            >
              {erp.activeCompany.name || 'VahanLedger'}
            </span>
            <div
              className={`text-[10px] font-mono truncate flex items-center gap-1.5 ${
                isLightSidebar ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
              }`}
            >
              <span>{erp.activeCompany.code}</span>
              {erp.activeCompany.gstin ? (
                <>
                  <span>·</span>
                  <span
                    className="font-semibold truncate"
                    style={
                      isLightSidebar
                        ? { color: 'var(--vl-accent-text)' }
                        : { color: '#93c5fd' }
                    }
                  >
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
          className={`lg:hidden cursor-pointer ml-1 ${
            isLightSidebar
              ? 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-Company Tenant Switcher */}
      <div
        className={`px-3 py-3 border-b ${
          isLightSidebar
            ? 'border-slate-200 dark:border-slate-800'
            : 'border-slate-800/80'
        }`}
      >
        <label
          className={`block text-[11px] font-medium mb-1.5 px-1 ${
            isLightSidebar ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
          }`}
        >
          Active Transport Company
        </label>
        <select
          value={erp.activeCompany.id}
          onChange={(e) => switchCompany(Number(e.target.value))}
          className={`w-full px-2.5 py-2 text-xs font-medium rounded-md border focus:outline-none focus:ring-2 focus:ring-blue-500 ${
            isLightSidebar
              ? 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white'
              : 'bg-slate-800/90 border-slate-700 text-white'
          }`}
        >
          {erp.companies.map((c) => (
            <option key={c.company.id} value={c.company.id}>
              {c.company.name} ({c.company.code})
            </option>
          ))}
        </select>
        <div
          className={`mt-1.5 px-1 text-[11px] truncate ${
            isLightSidebar ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
          }`}
        >
          Role: {ROLE_DEFINITIONS[erp.activeRole]?.label || erp.activeRole}
        </div>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {visibleNavGroups.map((group) => (
          <div key={group.label}>
            <div
              className={`px-2.5 mb-1.5 text-[11px] font-semibold ${
                isLightSidebar ? 'text-slate-400 dark:text-slate-500' : 'text-slate-400'
              }`}
            >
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
                    style={active ? { backgroundColor: 'var(--vl-accent)' } : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'text-white shadow-xs'
                        : isLightSidebar
                        ? 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate flex-1 text-left">{item.label}</span>
                    {item.id === 'approver_inbox' && pendingApprovals > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-mono text-[10px] font-bold tabular-nums">
                        {pendingApprovals}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Account Footer */}
      <div
        className={`p-3 border-t flex items-center justify-between gap-2 ${
          isLightSidebar
            ? 'border-slate-200 dark:border-slate-800'
            : 'border-slate-800/80'
        }`}
      >
        <div className="min-w-0">
          <div
            className={`text-xs font-semibold truncate ${
              isLightSidebar ? 'text-slate-900 dark:text-white' : 'text-white'
            }`}
          >
            {erp.user.fullName}
          </div>
          <div
            className={`text-[11px] truncate ${
              isLightSidebar ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
            }`}
          >
            {erp.user.email}
          </div>
        </div>
        <button
          type="button"
          onClick={logout}
          title="Sign out"
          className={`p-2 rounded-md shrink-0 cursor-pointer ${
            isLightSidebar
              ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--vl-canvas)] text-slate-900 dark:text-slate-100 transition-colors duration-150">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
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
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 lg:px-8 h-14 flex items-center justify-between gap-4 no-print transition-colors duration-150">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {erp.activeCompany.name}
              </span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-600 dark:text-slate-300 truncate">
                {activeNavLabel}
              </span>
              {erp.activeCompany.gstin && (
                <>
                  <span className="hidden md:inline" aria-hidden="true">·</span>
                  <span className="hidden md:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    GSTIN {erp.activeCompany.gstin}
                  </span>
                </>
              )}
              {erp.activeCompany.phone && (
                <>
                  <span className="hidden xl:inline" aria-hidden="true">·</span>
                  <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    <Phone className="w-3 h-3 text-slate-400" />
                    {erp.activeCompany.phone}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right Controls: Global ERP Search + Theme Toggle + Notification Bell */}
          <div className="flex items-center gap-2 flex-1 justify-end max-w-md">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => searchResults && setSearchOpen(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search LR, vehicle, driver, customer (Press /)"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {searchOpen && searchQuery.trim().length >= 2 && (
                <div className="absolute right-0 mt-1.5 w-full sm:w-96 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg z-50 max-h-80 overflow-y-auto p-2 text-xs">
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-400">
                    <span>Global Search Results</span>
                    <button type="button" onClick={() => setSearchOpen(false)} className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">Close</button>
                  </div>
                  {!hasSearchHits ? (
                    <div className="p-4 text-center text-slate-400">No matching records in {erp.activeCompany.name}.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {canViewMasters &&
                        searchResults?.vehicles.map((v) => (
                          <button
                            key={`v-${v.id}`}
                            type="button"
                            onClick={() => {
                              navigateToEdit({ type: 'vehicle', id: v.id, identifier: v.title });
                              setSearchOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between cursor-pointer"
                          >
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{v.title}</span>
                            <span className="text-slate-500 dark:text-slate-400">Vehicle · {v.extra}</span>
                          </button>
                        ))}
                      {canViewMasters &&
                        searchResults?.customers.map((c) => (
                          <button
                            key={`c-${c.id}`}
                            type="button"
                            onClick={() => {
                              navigateToEdit({ type: 'customer', id: c.id, identifier: c.title });
                              setSearchOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between cursor-pointer"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">{c.title}</span>
                            <span className="text-slate-500 dark:text-slate-400">Customer · {c.extra}</span>
                          </button>
                        ))}
                      {canViewMasters &&
                        searchResults?.drivers.map((d) => (
                          <button
                            key={`d-${d.id}`}
                            type="button"
                            onClick={() => {
                              navigateToEdit({ type: 'driver', id: d.id, identifier: d.title });
                              setSearchOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between cursor-pointer"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">{d.title} S/o {d.subtitle}</span>
                            <span className="text-slate-500 dark:text-slate-400">Driver</span>
                          </button>
                        ))}
                      {canViewOps &&
                        searchResults?.lrs.map((l) => (
                          <button
                            key={`l-${l.id}`}
                            type="button"
                            onClick={() => {
                              navigateToEdit({ type: 'lr', id: l.id, identifier: l.title });
                              setSearchOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between cursor-pointer"
                          >
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{l.title}</span>
                            <span className="text-slate-500 dark:text-slate-400">{l.subtitle} &rarr; {l.extra}</span>
                          </button>
                        ))}
                      {canViewMasters &&
                        searchResults?.suppliers.map((s) => (
                          <button
                            key={`s-${s.id}`}
                            type="button"
                            onClick={() => {
                              navigateToEdit({ type: 'supplier', id: s.id, identifier: s.title });
                              setSearchOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between cursor-pointer"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">{s.title}</span>
                            <span className="text-slate-500 dark:text-slate-400">Supplier</span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Quick Light / Dark Mode Switch */}
            <button
              type="button"
              onClick={toggleLightDark}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0 transition-colors"
              aria-label={resolvedDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={resolvedDark ? 'Switch to Light Mode (more options in Settings)' : 'Switch to Dark Mode (more options in Settings)'}
            >
              {resolvedDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Live Notification Bell */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  if (!notifOpen) void loadPhase3Counters();
                }}
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer transition-colors"
                aria-label="Notifications"
                title="Approval & Automation Alerts"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadNotifications > 9 ? '9+' : unreadNotifications}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-80 sm:w-96 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50 overflow-hidden text-xs">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      Alerts &amp; Approvals ({unreadNotifications} unread)
                    </span>
                    <div className="flex items-center gap-2">
                      {unreadNotifications > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest('/api/notifications/read-all', { method: 'POST' });
                            void loadPhase3Counters();
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <CheckCheck className="w-3 h-3" />
                          <span>Mark all read</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-slate-400">
                        No alerts yet for {erp.activeCompany.name}.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          onClick={async () => {
                            if (!n.isRead) {
                              await apiRequest(`/api/notifications/${n.id}/read`, { method: 'POST' });
                              void loadPhase3Counters();
                            }
                            if (n.category === 'approval') {
                              onSelectTab('approver_inbox');
                              setNotifOpen(false);
                            }
                          }}
                          className={`px-3.5 py-2.5 cursor-pointer transition-colors ${
                            n.isRead
                              ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                              : 'bg-blue-50/50 dark:bg-blue-950/30 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{n.title}</span>
                            <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                              {new Date(n.createdAt).toLocaleDateString('en-IN')}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex justify-between items-center">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTab('approver_inbox');
                        setNotifOpen(false);
                      }}
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Open Approver Inbox ({pendingApprovals} pending) &rarr;
                    </button>
                  </div>
                </div>
              )}
            </div>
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
