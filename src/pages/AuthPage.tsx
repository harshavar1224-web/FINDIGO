import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface AuthPageProps {
  initialMode?: 'login' | 'register' | 'forgot' | 'reset';
  onSuccess: () => void;
}

export function AuthPage({ initialMode = 'login', onSuccess }: AuthPageProps) {
  const { login, register, pushToast } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [devTokenNotice, setDevTokenNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
  }, [initialMode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
        pushToast('success', 'Signed in to FINDIGO.');
        onSuccess();
      } else if (mode === 'register') {
        await register(fullName, email, password);
        pushToast('success', 'Account created. Welcome to FINDIGO.');
        onSuccess();
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ message: string; devResetToken?: string }>(
          '/api/auth/forgot-password',
          {
            method: 'POST',
            body: JSON.stringify({ email }),
          }
        );
        pushToast('info', res.message);
        if (res.devResetToken) {
          setDevTokenNotice(res.devResetToken);
          setResetToken(res.devResetToken);
        }
        setMode('reset');
      } else {
        await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, newPassword }),
        });
        pushToast('success', 'Password updated. Please sign in.');
        setMode('login');
        setPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const quickDemoLogin = async (demoEmail: string, demoPass: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await login(demoEmail, demoPass);
      pushToast('success', `Signed in to demo account (${demoEmail}).`);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-8rem)] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 sm:p-8 shadow-[0_8px_32px_rgba(26,45,66,0.08)]">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-[10px] bg-white/70 border border-[#C5CDD1] w-fit mb-6">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
              mode === 'login' ? 'bg-[#1A2D42] text-white font-semibold shadow-xs' : 'text-[#64717D] hover:text-[#263442]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
              mode === 'register' ? 'bg-[#1A2D42] text-white font-semibold shadow-xs' : 'text-[#64717D] hover:text-[#263442]'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('forgot');
              setError(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
              mode === 'forgot' || mode === 'reset'
                ? 'bg-[#1A2D42] text-white font-semibold shadow-xs'
                : 'text-[#64717D] hover:text-[#263442]'
            }`}
          >
            Reset Password
          </button>
        </div>

        <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
          {mode === 'login'
            ? 'Sign in to FINDIGO'
            : mode === 'register'
              ? 'Create your FINDIGO account'
              : mode === 'forgot'
                ? 'Request password reset'
                : 'Set a new password'}
        </h1>
        <p className="mt-1.5 text-sm text-[#64717D]">
          {mode === 'login'
            ? 'Manage lost item reports, review AI matches, verify ownership, and track recoveries.'
            : mode === 'register'
              ? 'Report belongings securely without exposing private contact details publicly.'
              : mode === 'forgot'
                ? 'Enter your account email to generate a secure password reset token.'
                : 'Enter your reset token and choose a new password (minimum 8 characters).'}
        </p>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-[10px] border border-[#C86D72] bg-white px-4 py-3 text-sm text-[#8B353B]"
          >
            {error}
          </div>
        )}

        {devTokenNotice && mode === 'reset' && (
          <div className="mt-5 rounded-[10px] border border-[#638AAE] bg-white/80 px-4 py-3 text-xs text-[#263442]">
            Local email provider is unconfigured, so your development reset token has been pre-filled below.
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-fullname" className="block text-xs font-semibold text-[#263442] mb-1.5">
                Full Name
              </label>
              <input
                id="auth-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jordan Lee"
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-[#263442] mb-1.5">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@university.edu"
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-[#263442] mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          {mode === 'reset' && (
            <>
              <div>
                <label htmlFor="reset-token" className="block text-xs font-semibold text-[#263442] mb-1.5">
                  Reset Token
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm font-num"
                />
              </div>
              <div>
                <label htmlFor="reset-new-password" className="block text-xs font-semibold text-[#263442] mb-1.5">
                  New Password
                </label>
                <input
                  id="reset-new-password"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] transition-colors disabled:opacity-60 cursor-pointer"
          >
            {submitting
              ? 'Working...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'forgot'
                    ? 'Send Reset Link'
                    : 'Update Password'}
          </button>
        </form>

        {(mode === 'login' || mode === 'register') && (
          <div className="mt-6 pt-5 border-t border-[#C5CDD1] space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#2E4156]">
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Demo Environment Quick Sign In</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void quickDemoLogin('maya.chen@findigo.demo', 'FindigoDemo!2026')}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-[10px] bg-white/85 border border-[#C5CDD1] text-xs font-semibold text-[#1A2D42] hover:bg-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#438C78]" aria-hidden="true" />
                <span>Maya (Owner)</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void quickDemoLogin('liam.patel@findigo.demo', 'FindigoDemo!2026')}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-[10px] bg-white/85 border border-[#C5CDD1] text-xs font-semibold text-[#1A2D42] hover:bg-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#638AAE]" aria-hidden="true" />
                <span>Liam (Finder)</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void quickDemoLogin('admin@findigo.demo', 'FindigoAdmin!2026')}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#2E4156] border border-[#3B4D60] text-xs font-semibold text-white hover:bg-[#1A2D42] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#D5A65B]" aria-hidden="true" />
                <span>Admin</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
