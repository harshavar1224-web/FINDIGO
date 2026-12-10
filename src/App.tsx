import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext.tsx';
import { TopNav } from './components/layout/TopNav.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { ExplorePage } from './pages/ExplorePage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { ReportWizardPage } from './pages/ReportWizardPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import type { DashboardTab } from './components/layout/Sidebar.tsx';
import { FloatingAiAssistant } from './components/assistant/FloatingAiAssistant.tsx';
import { apiRequest } from './lib/api.ts';

import { useAuth } from './context/AuthContext.tsx';

function AppRouter() {
  const { user, loading: authLoading } = useAuth();
  const [locationUrl, setLocationUrl] = useState(() => window.location.pathname + window.location.search);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [currentDashboardTab, setCurrentDashboardTab] = useState<DashboardTab | 'admin' | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const onPop = () => {
      setLocationUrl(window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const navigate = useCallback((to: string) => {
    if (to !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', to);
      setLocationUrl(to);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const [pathname, searchStr = ''] = locationUrl.split('?');
  const search = new URLSearchParams(searchStr);

  // Explore-First Authenticated Experience: Whenever authenticated user visits root or /auth, redirect to /explore
  useEffect(() => {
    if (!authLoading && user && (pathname === '/' || pathname === '/auth')) {
      navigate('/explore');
    }
  }, [user, authLoading, pathname, navigate]);

  // Redirect legacy /report/found URL cleanly to /report/lost
  useEffect(() => {
    if (pathname === '/report/found') {
      window.history.replaceState({}, '', '/report/lost');
      setLocationUrl('/report/lost');
    }
  }, [pathname]);

  useEffect(() => {
    const titleMap: Record<string, string> = {
      '/': 'FINDIGO — Your Lost Item. Its Way Back.',
      '/explore': 'Explore Lost Reports | FINDIGO',
      '/auth': 'Sign In | FINDIGO',
      '/report/lost': 'Report Lost Item | FINDIGO',
      '/dashboard': 'Detective Workspace | FINDIGO',
      '/admin': 'Admin Console | FINDIGO',
    };
    document.title = titleMap[pathname] ?? 'FINDIGO — Your Lost Item. Its Way Back.';
  }, [pathname]);

  const isDashboardRoute =
    Boolean(user) && (pathname === '/explore' || pathname === '/dashboard' || pathname === '/admin');

  // Keep unread notification count synced even on authenticated routes outside DashboardPage (e.g. /report/lost)
  useEffect(() => {
    if (authLoading || !user) {
      setUnreadCount(0);
      return;
    }
    if (isDashboardRoute) return;
    let cancelled = false;
    void apiRequest<{ unreadCount: number }>('/api/notifications')
      .then((res) => {
        if (!cancelled) setUnreadCount(res.unreadCount);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [authLoading, user, isDashboardRoute, pathname]);

  // Authenticated workspace handling: /dashboard, /admin, or /explore when logged in
  if (isDashboardRoute) {
    const rawTab = pathname === '/admin' ? 'admin' : pathname === '/explore' ? 'explore' : search.get('tab');
    const validTabs = new Set<DashboardTab | 'admin'>([
      'explore',
      'lost',
      'matches',
      'verification',
      'recovery',
      'messages',
      'notifications',
      'settings',
      'admin',
    ]);
    const initialTab: DashboardTab | 'admin' =
      rawTab && validTabs.has(rawTab as DashboardTab | 'admin')
        ? (rawTab as DashboardTab | 'admin')
        : 'explore';
    const initialMatchId = search.get('match');
    const initialConnectId = search.get('connect');
    return (
      <>
        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <DashboardPage
          initialTab={initialTab}
          initialMatchId={initialMatchId}
          initialConnectId={initialConnectId}
          onNavigate={navigate}
          onTabChange={setCurrentDashboardTab}
          onUnreadCountChange={setUnreadCount}
        />
        {user && !authLoading && (
          <FloatingAiAssistant
            currentPath={pathname}
            activeTab={currentDashboardTab ?? initialTab}
            unreadCount={unreadCount}
            onNavigate={navigate}
          />
        )}
      </>
    );
  }

  const modeParam = search.get('mode');
  const authMode =
    modeParam === 'register' || modeParam === 'forgot' || modeParam === 'reset'
      ? modeParam
      : 'login';

  return (
    <div className="min-h-screen bg-[#D4D8DD] text-[#263442] flex flex-col">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <TopNav currentPath={pathname} onNavigate={navigate} />
      <main className="flex-1">
        {pathname === '/explore' ? (
          <ExplorePage onNavigate={navigate} />
        ) : pathname === '/auth' ? (
          <AuthPage initialMode={authMode} onSuccess={() => navigate('/explore')} />
        ) : pathname === '/report/lost' || pathname === '/report/found' ? (
          <ReportWizardPage reportType="lost" onNavigate={navigate} />
        ) : (
          <LandingPage onNavigate={navigate} />
        )}
      </main>
      {user && !authLoading && (
        <FloatingAiAssistant
          currentPath={pathname}
          activeTab={null}
          unreadCount={unreadCount}
          onNavigate={navigate}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
