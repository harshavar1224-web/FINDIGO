import React, { useEffect, useState } from 'react';
import {
  Compass,
  KeyRound,
  LayoutDashboard,
  Lock,
  Save,
  ShieldCheck,
  Sliders,
  User,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import type {
  ItemReport,
  MatchRecord,
  NotificationItem,
  RecoveryCaseView,
  UserDashboardStats,
  UserProfile,
} from '../../types/reclaim.ts';
import type { DashboardTab } from '../layout/Sidebar.tsx';
import { OverviewView } from './OverviewView.tsx';

export type SettingsSubTab =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'navigation'
  | 'overview';

interface SettingsViewProps {
  stats?: UserDashboardStats;
  items?: ItemReport[];
  matches?: MatchRecord[];
  recoveryCases?: RecoveryCaseView[];
  notifications?: NotificationItem[];
  onSelectTab?: (tab: DashboardTab) => void;
  onNavigate?: (path: string) => void;
  onSelectMatch?: (matchId: string) => void;
  initialSubTab?: SettingsSubTab;
}

export function SettingsView({
  stats,
  items = [],
  matches = [],
  recoveryCases = [],
  notifications = [],
  onSelectTab,
  onNavigate,
  onSelectMatch,
  initialSubTab = 'profile',
}: SettingsViewProps) {
  const { user, refreshUser, pushToast } = useAuth();
  const [activeSubTab, setActiveSubTab] = useState<SettingsSubTab>(initialSubTab);

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [contactPreference, setContactPreference] = useState<UserProfile['contactPreference']>(
    user?.contactPreference ?? 'in_app_only'
  );
  const [mapDefaultLayer, setMapDefaultLayer] = useState<'roadmap' | 'satellite' | '3d-satellite'>(() => {
    if (typeof window === 'undefined') return 'roadmap';
    const saved = window.localStorage.getItem('findigo_map_layer');
    return saved === 'satellite' || saved === '3d-satellite' ? saved : 'roadmap';
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setFullName(user.fullName);
      setContactPreference(user.contactPreference);
    }
  }, [user]);

  const initials =
    user?.fullName
      ?.split(' ')
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, contactPreference, showOverview: false }),
      });
      await refreshUser();
      pushToast('success', 'Settings updated successfully.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: SettingsSubTab; label: string; icon: typeof User }> = [
    { id: 'profile', label: 'Profile Settings', icon: User },
    { id: 'account', label: 'Account Settings', icon: KeyRound },
    { id: 'privacy', label: 'Privacy & Security', icon: Lock },
    { id: 'navigation', label: 'Navigation Preferences', icon: Sliders },
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
          Settings &amp; Preferences
        </h1>
        <p className="mt-1 text-sm text-[#64717D]">
          Manage your verified profile, privacy preferences, navigation options, and account overview.
        </p>
      </div>

      {/* Subtab Navigation Pill Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-white border border-[#C5CDD1] shadow-xs">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                active
                  ? 'bg-[#1A2D42] text-white shadow-xs'
                  : 'text-[#64717D] hover:text-[#1A2D42] hover:bg-[#D4D8DD]/40'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: Profile Settings */}
      {activeSubTab === 'profile' && (
        <div className="max-w-2xl space-y-6">
          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-14 h-14 rounded-2xl bg-[#1A2D42] text-white font-display text-lg font-bold flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-display font-bold text-[#1A2D42] truncate">
                    {user?.fullName}
                  </h2>
                  <span className="px-2 py-0.5 rounded-[6px] bg-[#2E4156] text-[11px] font-semibold text-white capitalize">
                    {user?.role}
                  </span>
                </div>
                <p className="text-xs text-[#64717D] truncate mt-0.5">{user?.email}</p>
                {user?.createdAt && (
                  <p className="text-[11px] font-num text-[#87929B] mt-1">
                    Member since {new Date(user.createdAt).toLocaleDateString()}
                  </p>
                )}
              </div>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#438C78]/12 border border-[#438C78]/45 text-xs font-semibold text-[#296354] shrink-0">
              <ShieldCheck className="w-4 h-4 text-[#438C78]" aria-hidden="true" />
              <span>Owner Auth Active</span>
            </div>
          </div>

          <form
            onSubmit={handleSave}
            className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 space-y-4 shadow-[0_8px_32px_rgba(26,45,66,0.06)]"
          >
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#1A2D42]">
              <User className="w-4 h-4 text-[#2E4156]" aria-hidden="true" />
              <span>Personal Profile</span>
            </div>

            <div>
              <label htmlFor="settings-name" className="block text-xs font-semibold text-[#263442] mb-1">
                Full Name
              </label>
              <input
                id="settings-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-60 flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Profile'}</span>
            </button>
          </form>
        </div>
      )}

      {/* SUBTAB 2: Account Settings */}
      {activeSubTab === 'account' && (
        <div className="max-w-2xl space-y-6">
          <div className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 space-y-4 shadow-[0_8px_32px_rgba(26,45,66,0.06)]">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#1A2D42]">
              <KeyRound className="w-4 h-4 text-[#2E4156]" aria-hidden="true" />
              <span>Account Credentials</span>
            </div>

            <div>
              <label htmlFor="settings-email" className="block text-xs font-semibold text-[#263442] mb-1">
                Account Email (Private)
              </label>
              <input
                id="settings-email"
                type="email"
                disabled
                value={user?.email ?? ''}
                className="glass-input w-full px-3.5 py-2.5 text-sm opacity-80"
              />
              <p className="mt-1 text-[11px] text-[#64717D]">
                Your email is never shared with finders or the public without your explicit human verification confirmation.
              </p>
            </div>

            <div className="pt-4 border-t border-[#C5CDD1] space-y-2.5">
              <p className="text-xs font-semibold text-[#1A2D42]">Password Management</p>
              <p className="text-xs text-[#64717D]">
                Request a secure reset token to update your FINDIGO password at any time.
              </p>
              <button
                type="button"
                onClick={() => onNavigate?.('/auth?mode=forgot')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset / Update Password</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: Privacy & Security */}
      {activeSubTab === 'privacy' && (
        <div className="max-w-2xl space-y-6">
          <form
            onSubmit={handleSave}
            className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 space-y-5 shadow-[0_8px_32px_rgba(26,45,66,0.06)]"
          >
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#1A2D42]">
              <Lock className="w-4 h-4 text-[#2E4156]" aria-hidden="true" />
              <span>Privacy &amp; Contact Controls</span>
            </div>

            <div>
              <label htmlFor="settings-pref" className="block text-xs font-semibold text-[#263442] mb-1">
                Default Contact Privacy Mode
              </label>
              <select
                id="settings-pref"
                value={contactPreference}
                onChange={(e) =>
                  setContactPreference(e.target.value as UserProfile['contactPreference'])
                }
                className="glass-input w-full px-3.5 py-2.5 text-sm cursor-pointer"
              >
                <option value="in_app_only">In-app protected case messaging only (Recommended)</option>
                <option value="email_after_confirmation">Share email only after dual human confirmation</option>
                <option value="campus_security_desk">Security desk coordination only</option>
              </select>
              <p className="mt-1.5 text-xs text-[#64717D]">
                FINDIGO strictly strips exact geographical coordinates and confidential ownership cues from public exploration feeds.
              </p>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-60 flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Privacy Controls'}</span>
            </button>
          </form>
        </div>
      )}

      {/* SUBTAB 4: Navigation Preferences */}
      {activeSubTab === 'navigation' && (
        <div className="max-w-2xl space-y-6">
          <div className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 space-y-5 shadow-[0_8px_32px_rgba(26,45,66,0.06)]">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#1A2D42]">
              <Sliders className="w-4 h-4 text-[#2E4156]" aria-hidden="true" />
              <span>Navigation Preferences</span>
            </div>

            <div className="p-4 rounded-2xl bg-white/70 border border-[#C5CDD1] space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-[#263442]">Default Landing Destination</p>
                  <p className="text-xs text-[#64717D]">Explore is the primary authenticated workspace landing view.</p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#1A2D42] text-white">
                  Explore
                </span>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white/70 border border-[#C5CDD1] space-y-3">
              <div>
                <p className="text-sm font-semibold text-[#263442]">Default Live Map Layer</p>
                <p className="text-xs text-[#64717D]">Preferred layer when opening the Rapido-style interactive location picker.</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['roadmap', 'satellite', '3d-satellite'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => {
                      setMapDefaultLayer(l);
                      if (typeof window !== 'undefined') {
                        window.localStorage.setItem('findigo_map_layer', l);
                      }
                      pushToast('info', `Default map layer set to ${l === 'roadmap' ? 'Standard' : l === 'satellite' ? 'Satellite' : '3D Satellite'}`);
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all ${
                      mapDefaultLayer === l
                        ? 'bg-[#1A2D42] text-white border-[#1A2D42]'
                        : 'bg-white border-[#C5CDD1] text-[#64717D] hover:bg-[#D4D8DD]/50'
                    }`}
                  >
                    {l === 'roadmap' ? 'Standard' : l === 'satellite' ? 'Satellite' : '3D Satellite'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 5: Overview (Reusable Dashboard Summary & Personal Statistics) */}
      {activeSubTab === 'overview' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#1A2D42] text-white p-4 flex items-center justify-between shadow-md">
            <div>
              <p className="text-xs text-[#C0C8CA] font-medium">Settings &gt; Overview</p>
              <p className="text-sm font-display font-bold">Personal Investigation Summary &amp; Analytics</p>
            </div>
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-cyan-300" />
              <span className="text-xs text-white/80">Real-time DB Counts</span>
            </div>
          </div>

          <OverviewView
            stats={stats || { totalLostReports: 0, activeReports: 0, potentialAiMatches: 0, successfullyFoundItems: 0 }}
            items={items}
            matches={matches}
            recoveryCases={recoveryCases}
            notifications={notifications}
            onSelectTab={onSelectTab || (() => {})}
            onNavigate={onNavigate || (() => {})}
            onSelectMatch={onSelectMatch || (() => {})}
          />
        </div>
      )}
    </div>
  );
}
