import { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomModulesProvider, useCustomModules } from './context/CustomModulesContext';
import { FormConfigProvider } from './context/FormConfigContext';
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
import { AccountingView } from './components/AccountingView';
import { CompanySettingsView } from './components/CompanySettingsView';
import { FormConfigView } from './components/FormConfigView';
import { DeveloperToolsView } from './components/DeveloperToolsView';
import { CustomModuleView } from './components/CustomModuleView';
import { UsersRolesView } from './components/UsersRolesView';
import { AuditLogsView } from './components/AuditLogsView';
import { ErpNavigateEditDetail } from './lib/navigation';
import { getFirstAllowedTab, hasTabAccess, isCompanyOwnerRole } from './shared/erp-types';

function ErpShell() {
  const { firebaseUser, erp, loading, hasPermission } = useAuth();
  const { accessibleModules } = useCustomModules();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [targetEdit, setTargetEdit] = useState<ErpNavigateEditDetail | null>(null);

  const isOwner = isCompanyOwnerRole(erp?.activeRole, erp?.user.isSuperAdmin);
  const customModuleKeys = new Set(accessibleModules.map((m) => m.moduleKey));
  const accessOptions = { isOwner, customModuleKeys };

  const navigateToTab = (tab: string) => {
    if (hasTabAccess(tab, hasPermission, accessOptions)) {
      setActiveTab(tab);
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

  if (loading && !erp) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-blue-700 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-600">Loading VahanLedger ERP workspace...</p>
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
        <div className="p-8 rounded-xl bg-white border border-slate-200 text-center space-y-2">
          <h2 className="font-display text-base font-bold text-slate-900">Access Restricted</h2>
          <p className="text-xs text-slate-500">
            Your current role does not have permission to view this module.
          </p>
        </div>
      ) : (
        <>
          {canRender('dashboard') && <DashboardView onNavigate={navigateToTab} />}
          {canRender('ai_assistant') && <AiAssistantView />}
          {canRender('customers') && <CustomersMasterView />}
          {canRender('suppliers') && <SuppliersMasterView />}
          {canRender('vehicles') && (
            <VehiclesMasterView
              targetId={targetEdit?.type === 'vehicle' ? targetEdit.id : undefined}
              targetIdentifier={targetEdit?.type === 'vehicle' ? targetEdit.identifier : undefined}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('drivers') && <DriversMasterView />}
          {canRender('other_masters') && <OtherMastersView />}
          {canRender('lrs') && (
            <OperationsView
              initialTab={targetEdit?.type === 'expense' ? 'expenses' : 'lrs'}
              targetEdit={['lr', 'diesel', 'expense'].includes(targetEdit?.type || '') ? targetEdit : null}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('diesel') && (
            <OperationsView
              initialTab="diesel"
              targetEdit={targetEdit?.type === 'diesel' ? targetEdit : null}
              onTargetHandled={() => setTargetEdit(null)}
            />
          )}
          {canRender('accounting') && <AccountingView />}
          {canRender('company') && <CompanySettingsView onNavigate={navigateToTab} />}
          {canRender('form_config') && <FormConfigView />}
          {canRender('developer_tools') && (
            <DeveloperToolsView
              onOpenCustomModule={(moduleKey) => setActiveTab(`custom:${moduleKey}`)}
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
  return (
    <AuthProvider>
      <FormConfigProvider>
        <CustomModulesProvider>
          <ErpShell />
        </CustomModulesProvider>
      </FormConfigProvider>
    </AuthProvider>
  );
}
