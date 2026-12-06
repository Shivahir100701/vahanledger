import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { CustomModuleDef } from '../shared/dev-tools-types';
import { useAuth } from './AuthContext';

interface CustomModulesContextValue {
  accessibleModules: CustomModuleDef[];
  loading: boolean;
  refreshAccessibleModules: () => Promise<void>;
}

const CustomModulesContext = createContext<CustomModulesContextValue | null>(null);

export function CustomModulesProvider({ children }: { children: React.ReactNode }) {
  const { erp } = useAuth();
  const [accessibleModules, setAccessibleModules] = useState<CustomModuleDef[]>([]);
  const [loading, setLoading] = useState(false);

  const refreshAccessibleModules = useCallback(async () => {
    if (!erp?.activeCompany.id) {
      setAccessibleModules([]);
      return;
    }
    try {
      setLoading(true);
      const rows = await apiRequest<CustomModuleDef[]>('/api/custom-modules/accessible');
      setAccessibleModules(Array.isArray(rows) ? rows : []);
    } catch {
      setAccessibleModules([]);
    } finally {
      setLoading(false);
    }
  }, [erp?.activeCompany.id]);

  useEffect(() => {
    void refreshAccessibleModules();
  }, [refreshAccessibleModules, erp?.activeRole, erp?.user.id]);

  return (
    <CustomModulesContext.Provider
      value={{
        accessibleModules,
        loading,
        refreshAccessibleModules,
      }}
    >
      {children}
    </CustomModulesContext.Provider>
  );
}

export function useCustomModules() {
  const ctx = useContext(CustomModulesContext);
  if (!ctx) {
    throw new Error('useCustomModules must be used inside CustomModulesProvider');
  }
  return ctx;
}
