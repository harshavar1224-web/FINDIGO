import {
  Bell,
  Compass,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import type { NotificationItem } from '../../types/reclaim.ts';
import { FindigoLogo } from '../ui/BrandLogo.tsx';

export type DashboardTab =
  | 'overview'
  | 'lost'
  | 'explore'
  | 'matches'
  | 'verification'
  | 'recovery'
  | 'messages'
  | 'notifications'
  | 'settings';

interface SidebarShellProps {
  activeTab: DashboardTab | 'admin';
  onSelectTab: (tab: DashboardTab | 'admin') => void;
  onNavigate: (path: string) => void;
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllRead: () => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  children: React.ReactNode;
}

export function DashboardShell({
  activeTab,
  onSelectTab,
  onNavigate,
  notifications,
  unreadCount,
  onMarkNotificationRead,
  onMarkAllRead,
  searchQuery,
  onSearchChange,
  children,
}: SidebarShellProps) {
  const { user, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen && !profileOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [notifOpen, profileOpen]);

  const navItems: Array<{
    id: DashboardTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    isPrimary?: boolean;
  }> = [
    { id: 'explore', label: 'Explore', icon: Search, isPrimary: true },
    { id: 'lost', label: 'My Lost Items', icon: FileSearch },
    { id: 'matches', label: 'AI Matches', icon: Sparkles },
    { id: 'verification', label: 'Verification Center', icon: ShieldCheck },
    { id: 'recovery', label: 'Recovery Tracker', icon: Compass },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const handleTabClick = (id: DashboardTab | 'admin') => {
    setSidebarOpen(false);
    onSelectTab(id);
  };

  const handleBrandClick = () => {
    setSidebarOpen(false);
    onSelectTab('explore');
    onNavigate('/explore');
  };

  const initials =
    user?.fullName
      ?.split(' ')
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U';

  return (
    <div className="min-h-screen bg-[#D4D8DD] text-[#263442] flex">
      {/* Desktop Midnight Navy Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:sticky lg:top-0 lg:h-screen bg-[#1A2D42] border-r border-[#3B4D60] shrink-0 text-white">
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#3B4D60]">
          <button
            type="button"
            aria-label="FINDIGO Dashboard Overview"
            onClick={handleBrandClick}
            className="hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
          >
            <FindigoLogo variant="dark" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Dashboard navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const isExplore = item.id === 'explore';

            if (isExplore) {
              return (
                <div key={item.id} className="pb-2 mb-2 border-b border-[#3B4D60]/60">
                  <button
                    type="button"
                    onClick={() => handleTabClick(item.id)}
                    className={`relative w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl text-sm transition-all whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#1A2D42] text-white font-bold border border-white/20 shadow-md ring-1 ring-white/10'
                        : 'bg-[#2E4156]/40 text-white hover:bg-[#2E4156] border border-[#3B4D60] font-semibold hover:scale-[1.01]'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-1.5 rounded-r bg-cyan-400"
                      />
                    )}
                    <span className="flex items-center gap-3 min-w-0">
                      <div className="w-6 h-6 rounded-lg bg-cyan-500/20 flex items-center justify-center shrink-0 border border-cyan-400/30">
                        <Icon className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                      </div>
                      <span className="truncate tracking-wide">{item.label}</span>
                    </span>
                    <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-md bg-cyan-400/15 text-cyan-300 border border-cyan-400/30 shrink-0">
                      Primary
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleTabClick(item.id)}
                className={`relative w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-[10px] text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#2E4156] text-white font-semibold border border-[#3B4D60] shadow-xs'
                    : 'text-[#AAB7B7] hover:text-white hover:bg-[#2E4156]/55 border border-transparent font-medium'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-white"
                  />
                )}
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-white/80'}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-[6px] bg-[#638AAE] text-white font-num tabular-nums text-[11px] font-semibold shrink-0">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {user?.role === 'admin' && (
            <div className="pt-3 mt-3 border-t border-[#3B4D60]">
              <button
                type="button"
                onClick={() => handleTabClick('admin')}
                className={`relative w-full flex items-center gap-3 px-3.5 py-2.5 rounded-[10px] text-sm transition-colors whitespace-nowrap ${
                  activeTab === 'admin'
                    ? 'bg-[#2E4156] text-white font-semibold border border-[#3B4D60]'
                    : 'text-[#AAB7B7] hover:text-white hover:bg-[#2E4156]/55 border border-transparent font-medium'
                }`}
              >
                {activeTab === 'admin' && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-white"
                  />
                )}
                <ShieldAlert className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />
                <span className="truncate">Admin Console</span>
              </button>
            </div>
          )}
        </nav>

        <div className="p-3.5 border-t border-[#3B4D60] space-y-3 bg-[#1A2D42]">
          <button
            type="button"
            onClick={() => onNavigate('/report/lost')}
            className="w-full py-2.5 px-3 rounded-[10px] bg-[#D4D8DD] text-[#263442] text-xs font-semibold hover:bg-white transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Report Lost Item</span>
          </button>

          {/* Bottom User Profile Section */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-[12px] bg-[#2E4156] border border-[#3B4D60]">
            <button
              type="button"
              onClick={() => handleTabClick('settings')}
              className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90"
            >
              <span className="w-8 h-8 rounded-[8px] bg-[#1A2D42] border border-[#3B4D60] text-white font-display text-xs font-bold flex items-center justify-center shrink-0">
                {initials}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">{user?.fullName}</p>
                <p className="text-[11px] text-[#C0C8CA] truncate">{user?.email}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void logout().then(() => onNavigate('/'))}
              title="Sign Out"
              aria-label="Sign out"
              className="p-1.5 rounded-[8px] text-[#C0C8CA] hover:text-white hover:bg-[#1A2D42] transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#1A2D42]/65 backdrop-blur-[2px]"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#1A2D42] border-r border-[#3B4D60] flex flex-col h-full shadow-2xl text-white">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#3B4D60]">
              <button
                type="button"
                aria-label="FINDIGO Dashboard Overview"
                onClick={handleBrandClick}
                className="hover:opacity-90 transition-opacity"
              >
                <FindigoLogo variant="dark" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close sidebar"
                className="p-2 rounded-[10px] text-[#C0C8CA] hover:text-white hover:bg-[#2E4156]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const isExplore = item.id === 'explore';

                if (isExplore) {
                  return (
                    <div key={item.id} className="pb-2 mb-2 border-b border-[#3B4D60]/60">
                      <button
                        type="button"
                        onClick={() => handleTabClick(item.id)}
                        className={`relative w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl text-sm transition-all ${
                          active
                            ? 'bg-[#1A2D42] text-white font-bold border border-white/20 shadow-md ring-1 ring-white/10'
                            : 'bg-[#2E4156]/40 text-white hover:bg-[#2E4156] border border-[#3B4D60] font-semibold'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <div className="w-6 h-6 rounded-lg bg-cyan-500/20 flex items-center justify-center shrink-0 border border-cyan-400/30">
                            <Icon className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                          </div>
                          <span className="truncate tracking-wide">{item.label}</span>
                        </span>
                        <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-md bg-cyan-400/15 text-cyan-300 border border-cyan-400/30 shrink-0">
                          Primary
                        </span>
                      </button>
                    </div>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabClick(item.id)}
                    className={`relative w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-[10px] text-sm ${
                      active
                        ? 'bg-[#2E4156] text-white font-semibold border border-[#3B4D60]'
                        : 'text-[#AAB7B7] hover:text-white hover:bg-[#2E4156]/55 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-[6px] bg-[#638AAE] text-white font-num text-[11px] font-semibold">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleTabClick('admin')}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-[10px] text-sm font-medium mt-3 ${
                    activeTab === 'admin'
                      ? 'bg-[#2E4156] text-white font-semibold border border-[#3B4D60]'
                      : 'text-[#AAB7B7] hover:text-white hover:bg-[#2E4156]/55'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />
                  <span>Admin Console</span>
                </button>
              )}
            </nav>
            <div className="p-4 border-t border-[#3B4D60] space-y-2.5 bg-[#1A2D42]">
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(false);
                  onNavigate('/explore');
                }}
                className="w-full py-2 px-3 rounded-[10px] border border-[#3B4D60] bg-[#2E4156] text-white text-xs font-medium hover:bg-[#3B4D60]"
              >
                Public Explore
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(false);
                  onNavigate('/report/lost');
                }}
                className="w-full py-2.5 px-3 rounded-[10px] bg-[#D4D8DD] text-[#263442] text-xs font-semibold hover:bg-white"
              >
                Report Lost Item
              </button>
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-[12px] bg-[#2E4156] border border-[#3B4D60]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-[8px] bg-[#1A2D42] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {initials}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{user?.fullName}</p>
                    <p className="text-[11px] text-[#C0C8CA] truncate">{user?.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSidebarOpen(false);
                    void logout().then(() => onNavigate('/'));
                  }}
                  className="text-xs font-medium text-[#E8A5A8] px-2 py-1 rounded-[8px] hover:bg-[#1A2D42]"
                >
                  Sign Out
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-[#C5CDD1] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation drawer"
              className="lg:hidden p-2 rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/70 text-[#1A2D42]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative max-w-md w-full">
              <Search className="w-4 h-4 text-[#2E4156] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                aria-label="Filter dashboard reports and matches"
                placeholder="Search reports, references, or locations..."
                className="glass-input w-full pl-10 pr-4 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/explore')}
              className="hidden sm:inline-flex px-3.5 py-2 rounded-[10px] text-xs font-medium text-[#263442] hover:bg-[#C0C8CA]/40 border border-[#C5CDD1] bg-[#D4D8DD]/45 whitespace-nowrap transition-colors"
            >
              Public Explore
            </button>

            {/* Notifications Dropdown */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                aria-label="Toggle notifications"
                className="relative p-2 rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/45 text-[#1A2D42] hover:bg-[#C0C8CA]/60 transition-colors"
              >
                <Bell className="w-4 h-4 text-[#1A2D42]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#1A2D42] text-white font-num text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[20px] bg-white border border-[#C5CDD1] shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#C5CDD1] bg-[#1A2D42] text-white flex items-center justify-between">
                    <span className="text-sm font-display font-bold">Notifications</span>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={onMarkAllRead}
                          className="text-xs font-semibold text-[#D4D8DD] hover:text-white hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onSelectTab('notifications');
                        }}
                        className="text-xs font-medium text-[#AAB7B7] hover:text-white"
                      >
                        View all
                      </button>
                    </div>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#D4D8DD]">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#64717D]">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            onMarkNotificationRead(n.id);
                            setNotifOpen(false);
                            if (n.deepLink.includes('messages')) {
                              onNavigate(n.deepLink);
                              onSelectTab('messages');
                            } else if (n.deepLink.includes('verification')) onSelectTab('verification');
                            else if (n.deepLink.includes('recovery')) onSelectTab('recovery');
                            else if (n.deepLink.includes('matches')) onSelectTab('matches');
                            else if (n.deepLink.includes('lost')) onSelectTab('lost');
                            else onSelectTab('notifications');
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-[#D4D8DD]/50 transition-colors ${
                            !n.readAt ? 'bg-[#D4D8DD]/35' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#263442] truncate">
                              {n.title}
                            </span>
                            {!n.readAt && (
                              <span className="px-1.5 py-0.5 rounded bg-[#638AAE]/20 text-[10px] font-semibold text-[#1A2D42] shrink-0">
                                New
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-[#64717D] line-clamp-2">{n.message}</p>
                          <span className="mt-1.5 block text-[11px] font-num text-[#87929B]">
                            {new Date(n.createdAt).toLocaleString()}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Menu */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-label="Open profile menu"
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/45 hover:bg-[#C0C8CA]/60 transition-colors"
              >
                <span className="w-6 h-6 rounded-[7px] bg-[#1A2D42] text-xs font-bold text-white flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden sm:inline text-xs font-medium text-[#263442] max-w-[120px] truncate">
                  {user?.fullName}
                </span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-[20px] bg-white border border-[#C5CDD1] shadow-xl z-50 p-2">
                  <div className="px-3 py-2 border-b border-[#D4D8DD]">
                    <p className="text-sm font-semibold text-[#263442] truncate">{user?.fullName}</p>
                    <p className="text-xs text-[#64717D] truncate">{user?.email}</p>
                    <p className="mt-1 text-[11px] font-medium text-[#2E4156]">
                      Role: {user?.role === 'admin' ? 'Administrator' : 'Standard User'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onSelectTab('settings');
                    }}
                    className="w-full text-left px-3 py-2 mt-1 rounded-[10px] text-xs font-medium text-[#263442] hover:bg-[#D4D8DD]/60"
                  >
                    Account Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      void logout().then(() => onNavigate('/'));
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-[10px] text-xs font-medium text-[#8B353B] hover:bg-[#C86D72]/15"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-24 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
