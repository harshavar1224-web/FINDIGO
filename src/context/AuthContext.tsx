import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api.ts';
import { ensureRegisteredLocalDevice } from '../lib/crypto/deviceStore.ts';
import type { UserProfile } from '../types/reclaim.ts';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  toasts: ToastItem[];
  pushToast: (type: ToastItem['type'], message: string) => void;
  dismissToast: (id: string) => void;
  refreshUser: () => Promise<UserProfile | null>;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (fullName: string, email: string, password: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (type: ToastItem['type'], message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast]
  );

  const refreshUser = useCallback(async (): Promise<UserProfile | null> => {
    try {
      const data = await apiRequest<{ user: UserProfile | null }>('/api/auth/me');
      setUser(data.user);
      if (data.user?.id) {
        void ensureRegisteredLocalDevice(data.user.id).catch(() => null);
      }
      return data.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiRequest<{ user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setUser(data.user);
    if (data.user?.id) {
      void ensureRegisteredLocalDevice(data.user.id).catch(() => null);
    }
    return data.user;
  }, []);

  const register = useCallback(async (fullName: string, email: string, password: string) => {
    const data = await apiRequest<{ user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ fullName, email, password }),
    });
    setUser(data.user);
    if (data.user?.id) {
      void ensureRegisteredLocalDevice(data.user.id).catch(() => null);
    }
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        toasts,
        pushToast,
        dismissToast,
        refreshUser,
        login,
        register,
        logout,
      }}
    >
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-24 right-4 sm:right-6 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`flex items-center justify-between gap-3 px-4 py-3 rounded-[12px] border text-sm shadow-lg transition-all ${
                toast.type === 'success'
                  ? 'bg-[#1A2D42] border-[#438C78] text-white'
                  : toast.type === 'error'
                    ? 'bg-white border-[#C86D72] text-[#7D2E33]'
                    : 'bg-[#2E4156] border-[#638AAE] text-white'
              }`}
            >
              <span className="leading-snug font-medium">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className={`text-xs font-semibold shrink-0 ${
                  toast.type === 'error'
                    ? 'text-[#64717D] hover:text-[#263442]'
                    : 'text-[#C0C8CA] hover:text-white'
                }`}
              >
                Close
              </button>
            </div>
          ))}
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
