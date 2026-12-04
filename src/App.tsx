import { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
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
import { UsersRolesView } from './components/UsersRolesView';
import { AuditLogsView } from './components/AuditLogsView';

function ErpShell() {
  const { firebaseUser, erp, loading } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');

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

  return (
    <ErpLayout activeTab={activeTab} onSelectTab={setActiveTab}>
      {activeTab === 'dashboard' && <DashboardView onNavigate={setActiveTab} />}
      {activeTab === 'ai_assistant' && <AiAssistantView />}
      {activeTab === 'customers' && <CustomersMasterView />}
      {activeTab === 'suppliers' && <SuppliersMasterView />}
      {activeTab === 'vehicles' && <VehiclesMasterView />}
      {activeTab === 'drivers' && <DriversMasterView />}
      {activeTab === 'other_masters' && <OtherMastersView />}
      {activeTab === 'lrs' && <OperationsView initialTab="lrs" />}
      {activeTab === 'diesel' && <OperationsView initialTab="diesel" />}
      {activeTab === 'accounting' && <AccountingView />}
      {activeTab === 'company' && <CompanySettingsView />}
      {activeTab === 'users' && <UsersRolesView />}
      {activeTab === 'audit' && <AuditLogsView />}
    </ErpLayout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ErpShell />
    </AuthProvider>
  );
}
