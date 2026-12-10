import { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomModulesProvider, useCustomModules } from './context/CustomModulesContext';
import { FormConfigProvider } from './context/FormConfigContext';
import { ThemeProvider } from './context/ThemeContext';
import { LoginScreen } from './components/LoginScreen';
import { ErpLayout } from './components/ErpLayout';
import { DashboardView } from './components/DashboardView';
import { AiAssistantView } from './components/AiAssistantView';
import { CustomersMasterView } from './components/CustomersMasterView';
import { SuppliersMasterView } from './components/SuppliersMasterView';
import { VehiclesMasterView } from './components/VehiclesMasterView';
import { DriversMasterView } from './components/DriversMasterView';
import { OtherMastersView } from './components/OtherMastersView';
import { OperationsView } from './components/OperationsView';
import { OrdersPlanningView } from './components/OrdersPlanningView';
import { AccountingView } from './components/AccountingView';
import { CompanySettingsView } from './components/CompanySettingsView';
import { DeveloperToolsView } from './components/DeveloperToolsView';
import { CustomModuleView } from './components/CustomModuleView';
import { ApproverInboxView } from './components/ApprovalWorkflowsPanel';
import { CrossModuleReportsView } from './components/CrossModuleReportsView';
import { UsersRolesView } from './components/UsersRolesView';
import { AuditLogsView } from './components/AuditLogsView';
import { RouteMapView } from './components/maps/RouteMapView';
import { IntegrationsHubView } from './components/IntegrationsHubView';
import { TripReconciliationView } from './components/TripReconciliationView';
import {
  ErpNavigateEditDetail,
  OrderToLrPrefillDetail,
  RouteMapNavDetail,
} from './lib/navigation';
import { getFirstAllowedTab, hasTabAccess, isCompanyOwnerRole } from './shared/erp-types';

function ErpShell() {
  const { firebaseUser, erp, loading, hasPermission } = useAuth();
  const { accessibleModules } = useCustomModules();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [targetEdit, setTargetEdit] = useState<ErpNavigateEditDetail | null>(null);
  const [routeMapTarget, setRouteMapTarget] = useState<RouteMapNavDetail | null>(null);
  const [orderLrPrefill, setOrderLrPrefill] = useState<OrderToLrPrefillDetail | null>(null);
  const [targetLr360Id, setTargetLr360Id] = useState<number | null>(null);

  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);
  const customModuleKeys = new Set(accessibleModules.map((m) => m.moduleKey));
  const accessOptions = { isOwner, customModuleKeys };

  const navigateToTab = (tab: string) => {
    const resolvedTab = tab === 'form_config' ? 'developer_tools' : tab;
    if (hasTabAccess(resolvedTab, hasPermission, accessOptions)) {
      setActiveTab(resolvedTab);
    }
  };

  useEffect(() => {
    if (!erp) return;
    if (!hasTabAccess(activeTab, hasPermission, { isOwner, customModuleKeys: new Set(accessibleModules.map((m) => m.moduleKey)) })) {
      setActiveTab(
        getFirstAllowedTab(hasPermission, {
          isOwner,
          customModuleKeys: new Set(accessibleModules.map((m) => m.moduleKey)),
        })
      );
    }
  }, [erp, activeTab, hasPermission, isOwner, accessibleModules]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<ErpNavigateEditDetail>).detail;
      if (!detail) return;
      let targetTab: string | null = null;
      switch (detail.type) {
        case 'vehicle':
          targetTab = 'vehicles';
          break;
        case 'lr':
          targetTab = 'lrs';
          break;
        case 'diesel':
          targetTab = 'diesel';
          break;
        case 'expense':
          targetTab = 'lrs';
          break;
        case 'purchase_bill':
        case 'voucher':
          targetTab = 'accounting';
          break;
        case 'customer':
          targetTab = 'customers';
          break;
        case 'driver':
          targetTab = 'drivers';
          break;
        case 'supplier':
          targetTab = 'suppliers';
          break;
      }
      if (targetTab && hasTabAccess(targetTab, hasPermission)) {
        setTargetEdit(detail);
        setActiveTab(targetTab);
      }
    };
    window.addEventListener('erp_navigate_edit', handler);
    return () => window.removeEventListener('erp_navigate_edit', handler);
  }, [hasPermission]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<RouteMapNavDetail>).detail;
      if (!detail) return;
      if (hasTabAccess('route_map', hasPermission, { isOwner, customModuleKeys: new Set(accessibleModules.map((m) => m.moduleKey)) })) {
        setRouteMapTarget(detail);
        setActiveTab('route_map');
      }
    };
    window.addEventListener('erp_navigate_route_map', handler);
    return () => window.removeEventListener('erp_navigate_route_map', handler);
  }, [hasPermission, isOwner, accessibleModules]);

  useEffect(() => {
    const onCreateLrFromOrder = (e: Event) => {
      const detail = (e as CustomEvent<OrderToLrPrefillDetail>).detail;
      if (!detail) return;
      if (hasTabAccess('lrs', hasPermission)) {
        setOrderLrPrefill(detail);
        setTargetLr360Id(null);
        setActiveTab('lrs');
      }
    };
    const onOpenLr360 = (e: Event) => {
      const detail = (e as CustomEvent<{ lrId: number }>).detail;
      if (!detail?.lrId) return;
      if (hasTabAccess('lrs', hasPermission)) {
        setTargetLr360Id(detail.lrId);
        setOrderLrPrefill(null);
        setActiveTab('lrs');
      }
    };
    window.addEventListener('erp_navigate_create_lr_from_order', onCreateLrFromOrder);
    window.addEventListener('erp_navigate_lr_360', onOpenLr360);
    return () => {
      window.removeEventListener('erp_navigate_create_lr_from_order', onCreateLrFromOrder);
      window.removeEventListener('erp_navigate_lr_360', onOpenLr360);
    };
  }, [hasPermission]);

  if (loading && !erp) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--vl-canvas)]">
        <div className="text-center space-y-2">
          <div
            className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto"
            style={{ borderColor: 'var(--vl-accent)', borderTopColor: 'transparent' }}
          />
          <p className="text-xs font-medium text-slate-600 dark:text-slate-400">Loading VahanLedger ERP workspace...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !erp) {
    return <LoginScreen />;
  }

  const canRender = (tab: string) =>
    activeTab === tab && hasTabAccess(tab, hasPermission, accessOptions);
  const activeCustomKey =
    activeTab.startsWith('custom:') && hasTabAccess(activeTab, hasPermission, accessOptions)
      ? activeTab.slice('custom:'.length)
      : null;

  return (
    <ErpLayout activeTab={activeTab} onSelectTab={navigateToTab}>
      {!hasTabAccess(activeTab, hasPermission, accessOptions) ? (
        <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">Access Restricted</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Your current role does not have permission to view this module.
          </p>
        </div>
      ) : (
        <>
          {canRender('dashboard') && <DashboardView onNavigate={navigateToTab} />}
          {canRender('reports') && <CrossModuleReportsView onNavigate={navigateToTab} />}
          {canRender('approver_inbox') && <ApproverInboxView />}
          {canRender('ai_assistant') && <AiAssistantView />}
          {canRender('customers') && (
            <CustomersMasterView
              targetId={targetEdit?.type === 'customer' ? targetEdit.id : undefined}
              targetIdentifier={targetEdit?.type === 'customer' ? targetEdit.identifier : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('suppliers') && (
            <SuppliersMasterView
              targetId={targetEdit?.type === 'supplier' ? targetEdit.id : undefined}
              targetIdentifier={targetEdit?.type === 'supplier' ? targetEdit.identifier : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('vehicles') && (
            <VehiclesMasterView
              targetId={targetEdit?.type === 'vehicle' ? targetEdit.id : undefined}
              targetIdentifier={targetEdit?.type === 'vehicle' ? targetEdit.identifier : undefined}
              targetSubTab={targetEdit?.type === 'vehicle' ? targetEdit.subTab : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('drivers') && (
            <DriversMasterView
              targetId={targetEdit?.type === 'driver' ? targetEdit.id : undefined}
              targetIdentifier={targetEdit?.type === 'driver' ? targetEdit.identifier : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('other_masters') && <OtherMastersView />}
          {canRender('orders_planning') && <OrdersPlanningView />}
          {canRender('lrs') && (
            <OperationsView
              initialTab={targetEdit?.type === 'expense' ? 'expenses' : 'lrs'}
              targetEdit={['lr', 'diesel', 'expense'].includes(targetEdit?.type || '') ? targetEdit : null}
              onTargetHandled={() => setTargetEdit(null)}
              orderLrPrefill={orderLrPrefill}
              onOrderLrPrefillHandled={() => setOrderLrPrefill(null)}
              targetLr360Id={targetLr360Id}
              onTargetLr360Handled={() => setTargetLr360Id(null)}
            />
          )}
          {canRender('diesel') && (
            <OperationsView
              initialTab="diesel"
              targetEdit={targetEdit?.type === 'diesel' ? targetEdit : null}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('route_map') && (
            <RouteMapView
              initialTarget={routeMapTarget}
              onClearTarget={() => setRouteMapTarget(null)}
              onNavigate={navigateToTab}
            />
          )}
          {canRender('integrations') && <IntegrationsHubView />}
          {canRender('reconciliation') && <TripReconciliationView />}
          {canRender('accounting') && (
            <AccountingView
              targetVoucherId={targetEdit?.type === 'voucher' ? targetEdit.id : undefined}
              targetVoucherNumber={targetEdit?.type === 'voucher' ? targetEdit.identifier : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('company') && <CompanySettingsView onNavigate={navigateToTab} />}
          {canRender('developer_tools') && (
            <DeveloperToolsView
              onOpenCustomModule={(moduleKey) => setActiveTab(`custom:${moduleKey}`)}
              onNavigate={navigateToTab}
            />
          )}
          {canRender('users') && <UsersRolesView />}
          {canRender('audit') && <AuditLogsView />}
          {activeCustomKey && (
            <CustomModuleView
              moduleKey={activeCustomKey}
              onEditInDevTools={isOwner ? () => setActiveTab('developer_tools') : undefined}
            />
          )}
        </>
      )}
    </ErpLayout>
  );
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <ThemeProvider>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/90 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-50 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <AuthProvider>
        <FormConfigProvider>
          <CustomModulesProvider>
            <ErpShell />
          </CustomModulesProvider>
        </FormConfigProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
