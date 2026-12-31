import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { AuthUser, CompanySettings } from '../types/portal';
import { getLocalAuthUser, getLocalCompanySettings, localApiFetch } from '../utils/localApi';

interface AuthContextValue {
  user: AuthUser | null;
  companySettings: CompanySettings | null;
  token: string | null;
  loading: boolean;
  isLocalMode: boolean;
  hasPermission: (code: string) => boolean;
  refreshProfile: () => Promise<void>;
  apiFetch: <T = unknown>(url: string, options?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json');
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isLocalMode, setIsLocalMode] = useState<boolean>(false);
  const localModeRef = useRef<boolean>(false);

  const enableLocalMode = useCallback(() => {
    localModeRef.current = true;
    setIsLocalMode(true);
    setUser(getLocalAuthUser());
    setCompanySettings(getLocalCompanySettings());
  }, []);

  const loadProfile = useCallback(async () => {
    if (localModeRef.current) {
      setUser(getLocalAuthUser());
      setCompanySettings(getLocalCompanySettings());
      return;
    }

    try {
      const res = await fetch('/api/auth/me');
      if (!isJsonResponse(res) || res.status === 404 || res.status === 405 || res.status >= 500) {
        enableLocalMode();
        return;
      }
      const json = (await res.json()) as {
        data?: { user: AuthUser; companySettings: CompanySettings };
      };
      if (res.ok && json.data?.user) {
        setUser(json.data.user);
        setCompanySettings(json.data.companySettings);
      } else {
        enableLocalMode();
      }
    } catch {
      enableLocalMode();
    }
  }, [enableLocalMode]);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      await loadProfile();
      if (mounted) setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [loadProfile]);

  const apiFetch = useCallback(
    async <T = unknown>(url: string, options: RequestInit = {}): Promise<T> => {
      if (localModeRef.current) {
        return localApiFetch<T>(url, options);
      }

      const headers = new Headers(options.headers || {});
      if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      let res: Response;
      try {
        res = await fetch(url, { ...options, headers });
      } catch {
        enableLocalMode();
        return localApiFetch<T>(url, options);
      }

      if (!isJsonResponse(res) || res.status === 404 || res.status === 405) {
        // Fallback seamlessly when deployed to static hosts like Vercel without /api backend
        if (res.status === 404 || res.status === 405 || !isJsonResponse(res)) {
          enableLocalMode();
          return localApiFetch<T>(url, options);
        }
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { message?: string }).message || `Request failed (${res.status})`);
      }
      return data as T;
    },
    [enableLocalMode]
  );

  const refreshProfile = useCallback(async () => {
    await loadProfile();
  }, [loadProfile]);

  const hasPermission = useCallback(
    (code: string) => {
      if (!user) return true;
      return user.roleSlug === 'super_admin' || user.permissions.includes(code);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        companySettings,
        token: null,
        loading,
        isLocalMode,
        hasPermission,
        refreshProfile,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
