import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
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
  const [showPassword, setShowPassword] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [devTokenNotice, setDevTokenNotice] = useState<string | null>(null);
  const [resetInfoNotice, setResetInfoNotice] = useState<string | null>(null);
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
        setResetInfoNotice(res.message);
        if (res.devResetToken) {
          setDevTokenNotice(res.devResetToken);
          setResetToken(res.devResetToken);
          setMode('reset');
        } else {
          setDevTokenNotice(null);
        }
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

  return (
    <div className="min-h-[calc(100vh-8rem)] flex items-center justify-center px-4 py-10 sm:py-14">
      <div className="max-w-md w-full glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 sm:p-8 shadow-[0_12px_36px_rgba(26,45,66,0.10)]">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-[10px] bg-white/75 border border-[#C5CDD1] w-fit mb-6">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setMode('login');
              setError(null);
              setResetInfoNotice(null);
              setDevTokenNotice(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
              mode === 'login'
                ? 'bg-[#1A2D42] text-white font-semibold shadow-xs'
                : 'text-[#64717D] hover:text-[#263442]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setMode('register');
              setError(null);
              setResetInfoNotice(null);
              setDevTokenNotice(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
              mode === 'register'
                ? 'bg-[#1A2D42] text-white font-semibold shadow-xs'
                : 'text-[#64717D] hover:text-[#263442]'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setMode('forgot');
              setError(null);
              setResetInfoNotice(null);
              setDevTokenNotice(null);
            }}
            className={`px-4 py-1.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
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
            ? 'Welcome back to FINDIGO'
            : mode === 'register'
              ? 'Create your FINDIGO account'
              : mode === 'forgot'
                ? 'Reset your password'
                : 'Set a new password'}
        </h1>
        <p className="mt-1.5 text-sm text-[#64717D]">
          {mode === 'login'
            ? 'Sign in to manage lost item reports, review AI matches, and track recoveries.'
            : mode === 'register'
              ? 'Report belongings securely without exposing private contact details publicly.'
              : mode === 'forgot'
                ? 'Outbound password-reset email delivery is currently unavailable. In local development, a reset token is generated for testing.'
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

        {resetInfoNotice && mode === 'forgot' && (
          <div
            role="status"
            className="mt-5 rounded-[10px] border border-[#638AAE] bg-white/85 px-4 py-3 text-xs text-[#263442]"
          >
            {resetInfoNotice}
          </div>
        )}

        {devTokenNotice && mode === 'reset' && (
          <div className="mt-5 rounded-[10px] border border-[#638AAE] bg-white/85 px-4 py-3 text-xs text-[#263442]">
            Password-reset email delivery is unavailable, so your development reset token has been pre-filled below.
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
                disabled={submitting}
                autoComplete="name"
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
                disabled={submitting}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="auth-password" className="block text-xs font-semibold text-[#263442]">
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                    }}
                    className="text-xs font-medium text-[#2E4156] hover:text-[#1A2D42] underline-offset-2 hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  disabled={submitting}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                  className="glass-input w-full pl-3.5 pr-10 py-2.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64717D] hover:text-[#1A2D42] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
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
                  disabled={submitting}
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
                  disabled={submitting}
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            </>
          )}

          <div className="pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2D42] focus-visible:ring-offset-2 transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>
                {submitting
                  ? 'Working...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : mode === 'forgot'
                        ? 'Request Password Reset'
                        : 'Update Password'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
