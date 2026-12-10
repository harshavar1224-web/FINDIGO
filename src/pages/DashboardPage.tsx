import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api.ts';
import { ensureRegisteredLocalDevice } from '../lib/crypto/deviceStore.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  ItemReport,
  MatchRecord,
  NotificationItem,
  RecoveryCaseView,
  UserDashboardStats,
  VerificationCaseView,
} from '../types/reclaim.ts';
import { DashboardShell, type DashboardTab } from '../components/layout/Sidebar.tsx';
import { OverviewView } from '../components/dashboard/OverviewView.tsx';
import { MyItemsView } from '../components/dashboard/MyItemsView.tsx';
import { MatchesView } from '../components/dashboard/MatchesView.tsx';
import { VerificationView } from '../components/dashboard/VerificationView.tsx';
import { RecoveryTrackerView } from '../components/dashboard/RecoveryTrackerView.tsx';
import { MessagesView } from '../components/dashboard/MessagesView.tsx';
import { NotificationsView } from '../components/dashboard/NotificationsView.tsx';
import { SettingsView } from '../components/dashboard/SettingsView.tsx';
import { AdminConsoleView } from '../components/dashboard/AdminConsoleView.tsx';
import { SkeletonCard } from '../components/ui/SkeletonCard.tsx';
import { EmptyState } from '../components/ui/EmptyState.tsx';

import { ExplorePage } from './ExplorePage.tsx';

interface DashboardPageProps {
  initialTab?: DashboardTab | 'admin';
  initialMatchId?: string | null;
  initialConnectId?: string | null;
  onNavigate: (path: string) => void;
  onTabChange?: (tab: DashboardTab | 'admin') => void;
  onUnreadCountChange?: (count: number) => void;
}

const DEFAULT_STATS: UserDashboardStats = {
  totalLostReports: 0,
  activeReports: 0,
  potentialAiMatches: 0,
  successfullyFoundItems: 0,
};

export function DashboardPage({
  initialTab = 'explore',
  initialMatchId = null,
  initialConnectId = null,
  onNavigate,
  onTabChange,
  onUnreadCountChange,
}: DashboardPageProps) {
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<DashboardTab | 'admin'>(initialTab);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(initialMatchId);
  const [selectedConnectId, setSelectedConnectId] = useState<string | null>(initialConnectId);
  const [searchQuery, setSearchQuery] = useState('');

  const [dashboardStats, setDashboardStats] = useState<UserDashboardStats>(DEFAULT_STATS);
  const [items, setItems] = useState<ItemReport[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [verificationCases, setVerificationCases] = useState<VerificationCaseView[]>([]);
  const [recoveryCases, setRecoveryCases] = useState<RecoveryCaseView[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialConnectId) {
      setSelectedConnectId(initialConnectId);
      setActiveTab('messages');
    }
  }, [initialConnectId]);

  useEffect(() => {
    if (activeTab === 'overview') {
      setActiveTab('explore');
      onTabChange?.('explore');
      return;
    }
    onTabChange?.(activeTab);
  }, [activeTab, onTabChange]);

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [unreadCount, onUnreadCountChange]);

  const loadDashboardData = useCallback(async () => {
    if (!user) return;
    setError(null);
    try {
      const [statsRes, myReportsRes, matchesRes, verRes, recRes, notifRes] =
        await Promise.all([
          apiRequest<{ stats: UserDashboardStats }>('/api/dashboard/stats'),
          apiRequest<{ items: ItemReport[] }>('/api/reports?reportType=lost&mine=true&limit=60'),
          apiRequest<{ matches: MatchRecord[] }>('/api/matches'),
          apiRequest<{ cases: VerificationCaseView[] }>('/api/verification'),
          apiRequest<{ cases: RecoveryCaseView[] }>('/api/recovery'),
          apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
        ]);
      setDashboardStats(statsRes.stats);
      setItems(myReportsRes.items);
      setMatches(matchesRes.matches);
      setVerificationCases(verRes.cases);
      setRecoveryCases(recRes.cases);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard workspace.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && !user) {
      onNavigate('/auth');
      return;
    }
    if (user) {
      void ensureRegisteredLocalDevice(user.id).catch(() => null);
      void loadDashboardData();
    }
  }, [authLoading, user, loadDashboardData, onNavigate]);

  const handleMarkNotificationRead = async (id: string) => {
    try {
      await apiRequest(`/api/notifications/${id}`, { method: 'PATCH' });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-[#D4D8DD] p-8 max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-6">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredItems = q
    ? items.filter((i) =>
        `${i.itemName} ${i.referenceCode} ${i.generalLocation} ${i.category}`.toLowerCase().includes(q)
      )
    : items;
  const filteredMatches = q
    ? matches.filter((m) =>
        `${m.lostItem?.itemName ?? ''} ${m.foundItem?.itemName ?? ''} ${m.explanation}`.toLowerCase().includes(q)
      )
    : matches;

  return (
    <DashboardShell
      activeTab={activeTab}
      onSelectTab={(tab) => setActiveTab(tab)}
      onNavigate={onNavigate}
      notifications={notifications}
      unreadCount={unreadCount}
      onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
      onMarkAllRead={() => void handleMarkAllRead()}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
    >
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : error ? (
        <EmptyState
          title="Unable to load workspace"
          description={error}
          actionLabel="Retry"
          onAction={() => void loadDashboardData()}
        />
      ) : activeTab === 'overview' ? (
        <OverviewView
          stats={dashboardStats}
          items={filteredItems}
          matches={filteredMatches}
          recoveryCases={recoveryCases}
          notifications={notifications}
          onSelectTab={(tab) => setActiveTab(tab)}
          onNavigate={onNavigate}
          onSelectMatch={(id) => setSelectedMatchId(id)}
        />
      ) : activeTab === 'explore' ? (
        <ExplorePage onNavigate={onNavigate} />
      ) : activeTab === 'lost' ? (
        <MyItemsView
          items={filteredItems}
          onRefresh={loadDashboardData}
          onNavigate={onNavigate}
        />
      ) : activeTab === 'matches' ? (
        <MatchesView
          matches={filteredMatches}
          selectedMatchId={selectedMatchId}
          onSelectMatch={setSelectedMatchId}
          onRefresh={loadDashboardData}
          onSelectTab={(tab) => setActiveTab(tab)}
          onOpenConnectConversation={(convId) => {
            setSelectedConnectId(convId);
            setActiveTab('messages');
            onNavigate(`/dashboard?tab=messages&connect=${encodeURIComponent(convId)}`);
          }}
        />
      ) : activeTab === 'verification' ? (
        <VerificationView
          cases={verificationCases}
          onRefresh={loadDashboardData}
          onSelectTab={(tab) => setActiveTab(tab)}
        />
      ) : activeTab === 'recovery' ? (
        <RecoveryTrackerView
          cases={recoveryCases}
          onRefresh={loadDashboardData}
          onSelectTab={(tab) => setActiveTab(tab)}
        />
      ) : activeTab === 'messages' ? (
        <MessagesView initialConnectId={selectedConnectId} />
      ) : activeTab === 'notifications' ? (
        <NotificationsView
          notifications={notifications}
          unreadCount={unreadCount}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onMarkAllRead={() => void handleMarkAllRead()}
          onSelectTab={(tab) => setActiveTab(tab)}
          onNavigate={onNavigate}
        />
      ) : activeTab === 'settings' ? (
        <SettingsView
          stats={dashboardStats}
          items={filteredItems}
          matches={filteredMatches}
          recoveryCases={recoveryCases}
          notifications={notifications}
          onSelectTab={(tab) => setActiveTab(tab)}
          onNavigate={onNavigate}
          onSelectMatch={(id) => setSelectedMatchId(id)}
        />
      ) : activeTab === 'admin' ? (
        <AdminConsoleView />
      ) : null}
    </DashboardShell>
  );
}
