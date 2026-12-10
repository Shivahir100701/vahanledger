import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { apiRequest, setApiCompanyId } from '../lib/api';
import { hydrateCompanyBrandingCache, CompanyBrandingAssets } from '../lib/branding';
import { PermissionKey, RoleKey } from '../shared/erp-types';

export interface CompanyRecord {
  id: number;
  code: string;
  name: string;
  legalName: string;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  lrPrefix: string;
  lrNextNumber: number;
  invoicePrefix: string;
  invoiceNextNumber: number;
  purchasePrefix: string;
  purchaseNextNumber: number;
  defaultGstRate: string | number;
  marketTdsRate?: string | number;
  driverBhathaRate?: string | number;
  billingCycleDays?: number[] | null;
  remainingSalaryAdjustmentMode?: string | null;
  businessRules?: Record<string, unknown> | null;
  fastagCorporateId: string | null;
  fastagWalletThreshold: string | number;
  financialYear: string;
  subscriptionPlan: string;
  operatingModel: string;
  status: string;
  brandingAssets?: CompanyBrandingAssets | Record<string, unknown> | null;
}

export interface WorkflowStep {
  id: number;
  companyId: number;
  stepKey: string;
  stepName: string;
  stepOrder: number;
  isEnabled: boolean;
  requiresApproval: boolean;
  gateRule: string | null;
}

export interface ErpContextData {
  user: {
    id: number;
    uid: string;
    email: string;
    fullName: string;
    isSuperAdmin: boolean;
    status: string;
  };
  activeCompany: CompanyRecord;
  activeRole: RoleKey;
  permissions: PermissionKey[];
  companies: Array<{
    company: CompanyRecord;
    role: RoleKey;
    permissions: PermissionKey[];
  }>;
  workflow: WorkflowStep[];
}

interface AuthContextValue {
  firebaseUser: User | null;
  erp: ErpContextData | null;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  switchCompany: (companyId: number) => Promise<void>;
  refreshWorkspace: (companyIdOverride?: number | null) => Promise<void>;
  hasPermission: (perm: PermissionKey) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [erp, setErp] = useState<ErpContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async (companyIdOverride?: number | null) => {
    try {
      setAuthError(null);
      const data = await apiRequest<ErpContextData>('/api/me', {
        companyIdOverride,
      });
      setApiCompanyId(data.activeCompany.id);
      hydrateCompanyBrandingCache(data.activeCompany.id, data.activeCompany.brandingAssets);
      for (const m of data.companies || []) {
        if (m.company?.id) {
          hydrateCompanyBrandingCache(m.company.id, m.company.brandingAssets);
        }
      }
      setErp(data);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to load ERP workspace.');
      setErp(null);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setLoading(true);
        await loadWorkspace();
        setLoading(false);
      } else {
        setApiCompanyId(null);
        setErp(null);
        setLoading(false);
      }
    });
    return () => unsub();
  }, [loadWorkspace]);

  const signInWithGoogle = async () => {
    try {
      setAuthError(null);
      setLoading(true);
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      setLoading(false);
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(err?.message || 'Google Sign-In failed. Please try again.');
      }
    }
  };

  const logout = async () => {
    await signOut(auth);
    setApiCompanyId(null);
    setErp(null);
  };

  const switchCompany = async (companyId: number) => {
    setLoading(true);
    setApiCompanyId(companyId);
    await loadWorkspace(companyId);
    setLoading(false);
  };

  const hasPermission = useCallback(
    (perm: PermissionKey) => {
      if (!erp) return false;
      if (erp.user.isSuperAdmin) return true;
      return erp.permissions.includes(perm);
    },
    [erp]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        erp,
        loading,
        authError,
        signInWithGoogle,
        logout,
        switchCompany,
        refreshWorkspace: loadWorkspace,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
