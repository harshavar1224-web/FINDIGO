import { useState } from 'react';
import { Bell, CheckCheck, Sparkles } from 'lucide-react';
import type { NotificationItem } from '../../types/reclaim.ts';
import type { DashboardTab } from '../layout/Sidebar.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSelectTab: (tab: DashboardTab) => void;
  onNavigate?: (path: string) => void;
}

export function NotificationsView({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  onSelectTab,
  onNavigate,
}: NotificationsViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const visible =
    filter === 'unread' ? notifications.filter((n) => !n.readAt) : notifications;

  const handleOpenNotification = (n: NotificationItem) => {
    if (!n.readAt) {
      onMarkRead(n.id);
    }
    if (n.deepLink.includes('messages')) {
      if (onNavigate) onNavigate(n.deepLink);
      onSelectTab('messages');
    } else if (n.deepLink.includes('verification')) onSelectTab('verification');
    else if (n.deepLink.includes('recovery')) onSelectTab('recovery');
    else if (n.deepLink.includes('matches')) onSelectTab('matches');
    else if (n.deepLink.includes('lost')) onSelectTab('lost');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
            Notifications
          </h1>
          <p className="mt-1 text-sm text-[#64717D]">
            Real-time alerts for recovery confirmations, AI match discoveries, and verification updates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-[10px] bg-white border border-[#C5CDD1]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
                filter === 'all'
                  ? 'bg-[#1A2D42] text-white font-semibold'
                  : 'text-[#64717D] hover:text-[#263442]'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
                filter === 'unread'
                  ? 'bg-[#1A2D42] text-white font-semibold'
                  : 'text-[#64717D] hover:text-[#263442]'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-semibold text-[#263442] hover:bg-[#C0C8CA]/45 transition-colors whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#1A2D42]" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={filter === 'unread' ? 'All caught up' : 'No notifications yet'}
          description={
            filter === 'unread'
              ? 'You have read all your notifications.'
              : 'Alerts appear here when your lost reports match evidence or when you confirm an item as found.'
          }
        />
      ) : (
        <div className="rounded-2xl border border-[#C5CDD1] bg-white divide-y divide-[#D4D8DD] overflow-hidden shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          {visible.map((n) => (
            <div
              key={n.id}
              className={`p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                !n.readAt ? 'bg-[#D4D8DD]/35' : 'bg-white'
              }`}
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-[10px] border flex items-center justify-center shrink-0 mt-0.5 ${
                    !n.readAt
                      ? 'bg-[#1A2D42] border-[#1A2D42] text-white'
                      : 'bg-[#D4D8DD]/60 border-[#C5CDD1] text-[#2E4156]'
                  }`}
                >
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-display font-bold text-[#1A2D42]">{n.title}</h2>
                    {!n.readAt && (
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#638AAE]/20 border border-[#638AAE]/45 text-[10px] font-semibold text-[#1A2D42]">
                        Unread
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#64717D] leading-relaxed">{n.message}</p>
                  <p className="mt-1.5 font-num text-xs text-[#87929B]">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {!n.readAt && (
                  <button
                    type="button"
                    onClick={() => onMarkRead(n.id)}
                    className="px-3 py-1.5 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-medium text-[#64717D] hover:text-[#263442] hover:bg-[#D4D8DD] whitespace-nowrap"
                  >
                    Mark read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenNotification(n)}
                  className="px-3 py-1.5 rounded-[10px] bg-[#1A2D42] text-xs font-semibold text-white hover:bg-[#2E4156] whitespace-nowrap"
                >
                  Open Section
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
