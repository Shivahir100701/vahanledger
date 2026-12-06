import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { apiRequest } from '../lib/api';
import {
  ErpFormModuleKey,
  FormLayoutTemplate,
  ListColumnConfig,
} from '../shared/form-config-types';
import {
  buildFallbackTemplate,
  mergeMissingListColumns,
} from '../shared/form-presets';

interface FormConfigContextValue {
  activeConfigs: Partial<Record<ErpFormModuleKey, FormLayoutTemplate>>;
  loading: boolean;
  getModuleConfig: (moduleKey: ErpFormModuleKey) => FormLayoutTemplate;
  getListColumns: (moduleKey: ErpFormModuleKey) => ListColumnConfig[];
  saveModuleListColumns: (
    moduleKey: ErpFormModuleKey,
    columns: ListColumnConfig[]
  ) => Promise<FormLayoutTemplate>;
  resetModuleListColumns: (moduleKey: ErpFormModuleKey) => Promise<FormLayoutTemplate>;
  refreshFormConfigs: () => Promise<void>;
}

const FormConfigContext = createContext<FormConfigContextValue | null>(null);

export function FormConfigProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, erp } = useAuth();
  const [activeConfigs, setActiveConfigs] = useState<
    Partial<Record<ErpFormModuleKey, FormLayoutTemplate>>
  >({});
  const [loading, setLoading] = useState(false);

  const companyId = erp?.activeCompany.id;

  const refreshFormConfigs = useCallback(async () => {
    if (!firebaseUser || !companyId) {
      setActiveConfigs({});
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<Partial<Record<ErpFormModuleKey, FormLayoutTemplate>>>(
        '/api/form-configs/active'
      );
      setActiveConfigs(data || {});
    } catch (err) {
      console.warn('[FormConfigContext] Failed to load active form configs, using defaults:', err);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, companyId]);

  useEffect(() => {
    void refreshFormConfigs();
  }, [refreshFormConfigs]);

  const getModuleConfig = useCallback(
    (moduleKey: ErpFormModuleKey): FormLayoutTemplate => {
      return activeConfigs[moduleKey] || buildFallbackTemplate(moduleKey, companyId || 0);
    },
    [activeConfigs, companyId]
  );

  const getListColumns = useCallback(
    (moduleKey: ErpFormModuleKey): ListColumnConfig[] => {
      const tpl = getModuleConfig(moduleKey);
      return mergeMissingListColumns(tpl.listConfig, moduleKey, tpl.entryConfig, tpl.editConfig).columns;
    },
    [getModuleConfig]
  );

  const saveModuleListColumns = useCallback(
    async (moduleKey: ErpFormModuleKey, columns: ListColumnConfig[]) => {
      const updated = await apiRequest<FormLayoutTemplate>(
        `/api/form-configs/list/${moduleKey}`,
        {
          method: 'PUT',
          body: { columns },
        }
      );
      setActiveConfigs((prev) => ({
        ...prev,
        [moduleKey]: updated,
      }));
      return updated;
    },
    []
  );

  const resetModuleListColumns = useCallback(async (moduleKey: ErpFormModuleKey) => {
    const updated = await apiRequest<FormLayoutTemplate>(
      `/api/form-configs/list/${moduleKey}/reset`,
      {
        method: 'POST',
      }
    );
    setActiveConfigs((prev) => ({
      ...prev,
      [moduleKey]: updated,
    }));
    return updated;
  }, []);

  return (
    <FormConfigContext.Provider
      value={{
        activeConfigs,
        loading,
        getModuleConfig,
        getListColumns,
        saveModuleListColumns,
        resetModuleListColumns,
        refreshFormConfigs,
      }}
    >
      {children}
    </FormConfigContext.Provider>
  );
}

export function useFormConfig() {
  const ctx = useContext(FormConfigContext);
  if (!ctx) {
    throw new Error('useFormConfig must be used inside FormConfigProvider');
  }
  return ctx;
}
