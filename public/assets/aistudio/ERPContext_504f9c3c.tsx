import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setApiAuthSession, setApiCompanyId } from '@/src/api/client';
import type { AuthUser, CompanyRecord, NavSection, WorkspacePayload } from '@/src/types/erp';

export interface NavHint {
  tab?: string;
  filter?: string;
  recordId?: string;
  partyId?: string;
  nonce?: number;
}

interface ERPContextValue {
  bootstrapping: boolean;
  needsBootstrap: boolean;
  hasEnvPasscode: boolean;
  user: AuthUser | null;
  companies: CompanyRecord[];
  activeCompanyId: string;
  workspace: WorkspacePayload | null;
  loadingWorkspace: boolean;
  workspaceError: string;
  activeSection: NavSection;
  setActiveSection: (s: NavSection) => void;
  navHint: NavHint | null;
  clearNavHint: () => void;
  navigateSection: (s: NavSection, hint?: Omit<NavHint, 'nonce'>) => void;
  aiDrawerOpen: boolean;
  setAiDrawerOpen: (v: boolean) => void;
  aiPromptDraft: string;
  openAiWithPrompt: (prompt: string) => void;
  completeAuth: (payload: {
    token: string;
    user: AuthUser;
    companies: CompanyRecord[];
    activeCompanyId: string;
  }) => void;
  switchCompany: (companyId: string) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  refreshAuthMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const ERPContext = createContext<ERPContextValue | null>(null);

export function ERPProvider({ children }: { children: React.ReactNode }) {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState('');
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [navHint, setNavHint] = useState<NavHint | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiPromptDraft, setAiPromptDraft] = useState('');

  useEffect(() => {
    apiRequest<{ needsBootstrap: boolean; hasEnvPasscode: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        setNeedsBootstrap(res.needsBootstrap);
        setHasEnvPasscode(res.hasEnvPasscode);
      })
      .catch(() => {
        setNeedsBootstrap(false);
      })
      .finally(() => setBootstrapping(false));
  }, []);

  const loadWorkspace = useCallback(async (companyId: string) => {
    if (!companyId) return;
    setLoadingWorkspace(true);
    setWorkspaceError('');
    setApiCompanyId(companyId);
    try {
      const data = await apiRequest<WorkspacePayload>('/api/erp/workspace');
      setWorkspace(data);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Failed to load company workspace.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const completeAuth = useCallback(
    (payload: { token: string; user: AuthUser; companies: CompanyRecord[]; activeCompanyId: string }) => {
      setApiAuthSession(payload.token, payload.activeCompanyId);
      setNeedsBootstrap(false);
      setUser(payload.user);
      setCompanies(payload.companies);
      setActiveCompanyId(payload.activeCompanyId);
      void loadWorkspace(payload.activeCompanyId);
    },
    [loadWorkspace]
  );

  const switchCompany = useCallback(
    async (companyId: string) => {
      setActiveCompanyId(companyId);
      await loadWorkspace(companyId);
    },
    [loadWorkspace]
  );

  const refreshWorkspace = useCallback(async () => {
    if (activeCompanyId) {
      await loadWorkspace(activeCompanyId);
    }
  }, [activeCompanyId, loadWorkspace]);

  const refreshAuthMe = useCallback(async () => {
    const res = await apiRequest<{ user: AuthUser; companies: CompanyRecord[]; activeCompanyId: string }>('/api/auth/me');
    setUser(res.user);
    setCompanies(res.companies);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout error
    }
    setApiAuthSession('', '');
    setUser(null);
    setCompanies([]);
    setActiveCompanyId('');
    setWorkspace(null);
    setActiveSection('dashboard');
    setNavHint(null);
  }, []);

  const navigateSection = useCallback((s: NavSection, hint?: Omit<NavHint, 'nonce'>) => {
    setNavHint(hint ? { ...hint, nonce: Date.now() } : null);
    setActiveSection(s);
  }, []);

  const clearNavHint = useCallback(() => setNavHint(null), []);

  const openAiWithPrompt = useCallback((prompt: string) => {
    setAiPromptDraft(prompt);
    setAiDrawerOpen(true);
  }, []);

  return (
    <ERPContext.Provider
      value={{
        bootstrapping,
        needsBootstrap,
        hasEnvPasscode,
        user,
        companies,
        activeCompanyId,
        workspace,
        loadingWorkspace,
        workspaceError,
        activeSection,
        setActiveSection,
        navHint,
        clearNavHint,
        navigateSection,
        aiDrawerOpen,
        setAiDrawerOpen,
        aiPromptDraft,
        openAiWithPrompt,
        completeAuth,
        switchCompany,
        refreshWorkspace,
        refreshAuthMe,
        logout,
      }}
    >
      {children}
    </ERPContext.Provider>
  );
}

export function useERP(): ERPContextValue {
  const ctx = useContext(ERPContext);
  if (!ctx) throw new Error('useERP must be used within ERPProvider.');
  return ctx;
}
