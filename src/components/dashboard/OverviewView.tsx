import { ArrowRight, Calendar, Compass, FileSearch, PackageCheck, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import type {
  ItemReport,
  MatchRecord,
  NotificationItem,
  RecoveryCaseView,
  UserDashboardStats,
} from '../../types/reclaim.ts';
import type { DashboardTab } from '../layout/Sidebar.tsx';
import { ConfidenceMeter } from '../ui/ConfidenceMeter.tsx';
import { StatusIndicator } from '../ui/StatusBadge.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { ItemImage } from '../ui/ItemImage.tsx';

interface OverviewViewProps {
  stats: UserDashboardStats;
  items: ItemReport[];
  matches: MatchRecord[];
  recoveryCases: RecoveryCaseView[];
  notifications: NotificationItem[];
  onSelectTab: (tab: DashboardTab) => void;
  onNavigate: (path: string) => void;
  onSelectMatch: (matchId: string) => void;
}

export function OverviewView({
  stats,
  items,
  matches,
  recoveryCases,
  notifications,
  onSelectTab,
  onNavigate,
  onSelectMatch,
}: OverviewViewProps) {
  const { user } = useAuth();
  const recommendedMatches = matches.filter((m) => m.status !== 'rejected');
  const recentLostItems = items.filter((i) => i.reportType === 'lost').slice(0, 3);
  const formattedDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="space-y-8">
      {/* Top Personalized Welcome Header */}
      <div className="rounded-2xl border border-[#C5CDD1] bg-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
        <div>
          <p className="inline-flex items-center gap-1.5 font-num text-xs font-medium text-[#64717D]">
            <Calendar className="w-3.5 h-3.5 text-[#2E4156]" aria-hidden="true" />
            <span>{formattedDate}</span>
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold text-[#1A2D42]">
            Welcome back, {user?.fullName ?? 'Detective'}
          </h1>
          <p className="mt-1 text-sm text-[#64717D]">
            Monitor your lost item filings, AI match intelligence, ownership verification, and active recoveries.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/report/lost')}
            className="px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap"
          >
            Report Lost Item
          </button>
        </div>
      </div>

      {/* 4 Overview Stat Cards (Real DB counts) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onSelectTab('lost')}
          className="text-left rounded-2xl border border-[#C5CDD1] bg-white p-5 hover:border-[#2E4156] transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64717D]">
            <span>Total Lost Reports</span>
            <FileSearch className="w-4 h-4 text-[#1A2D42]" aria-hidden="true" />
          </div>
          <p className="mt-3 font-num text-3xl font-bold text-[#1A2D42] tabular-nums">
            {stats.totalLostReports}
          </p>
          <p className="mt-1 text-xs text-[#64717D]">All your lost item filings</p>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('lost')}
          className="text-left rounded-2xl border border-[#C5CDD1] bg-white p-5 hover:border-[#2E4156] transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64717D]">
            <span>Active Reports</span>
            <Compass className="w-4 h-4 text-[#D5A65B]" aria-hidden="true" />
          </div>
          <p className="mt-3 font-num text-3xl font-bold text-[#2E4156] tabular-nums">
            {stats.activeReports}
          </p>
          <p className="mt-1 text-xs text-[#64717D]">Currently open &amp; monitored</p>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('matches')}
          className="text-left rounded-2xl border border-[#C5CDD1] bg-white p-5 hover:border-[#2E4156] transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64717D]">
            <span>Potential AI Matches</span>
            <Sparkles className="w-4 h-4 text-[#638AAE]" aria-hidden="true" />
          </div>
          <p className="mt-3 font-num text-3xl font-bold text-[#1A2D42] tabular-nums">
            {stats.potentialAiMatches}
          </p>
          <p className="mt-1 text-xs text-[#64717D]">Confidence ≥ 50%</p>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('lost')}
          className="text-left rounded-2xl border border-[#3B4D60] bg-[#1A2D42] text-white p-5 hover:bg-[#2E4156] transition-colors shadow-md"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#D4D8DD]">
            <span>Successfully Found Items</span>
            <PackageCheck className="w-4 h-4 text-[#86C9B6]" aria-hidden="true" />
          </div>
          <p className="mt-3 font-num text-3xl font-bold text-white tabular-nums">
            {stats.successfullyFoundItems}
          </p>
          <p className="mt-1 text-xs text-[#C0C8CA]">Marked found &amp; recovered</p>
        </button>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 Cols: Dark Slate AI Match Feature Panel + Active Investigations + Recent Lost Items */}
        <div className="lg:col-span-7 space-y-6">
          {/* AI Match Recommendations (Dark Slate Feature Panel) */}
          <section className="rounded-3xl border border-[#3B4D60] bg-[#2E4156] text-white p-6 space-y-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-num text-[11px] font-semibold uppercase tracking-wider text-[#C0C8CA]">
                  AI Intelligence
                </p>
                <h2 className="text-lg font-display font-bold text-white">
                  AI Match Recommendations
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('matches')}
                className="text-xs font-semibold text-[#D4D8DD] hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>All Matches</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {recommendedMatches.length === 0 ? (
              <div className="rounded-2xl border border-[#3B4D60] bg-[#1A2D42] p-6 text-center space-y-3">
                <Sparkles className="w-6 h-6 text-[#A5C4E0] mx-auto" aria-hidden="true" />
                <p className="text-sm font-display font-bold text-white">
                  No active match recommendations yet
                </p>
                <p className="text-xs text-[#C0C8CA] max-w-md mx-auto">
                  Submit a lost item report to trigger FINDIGO&apos;s hybrid visual and semantic investigation.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('/report/lost')}
                  className="px-4 py-2 rounded-[10px] bg-white text-[#1A2D42] text-xs font-semibold hover:bg-[#D4D8DD]"
                >
                  Report a Lost Item
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {recommendedMatches.slice(0, 3).map((match) => (
                  <div
                    key={match.id}
                    className="rounded-2xl border border-[#3B4D60] bg-[#1A2D42] p-4 flex flex-col sm:flex-row gap-4"
                  >
                    <ItemImage
                      src={match.foundItem?.imageUrls[0] || match.lostItem?.imageUrls[0]}
                      alt={match.lostItem?.itemName ?? 'Matched item'}
                      className="w-full sm:w-28 h-28 rounded-[10px] shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-display font-bold text-white truncate">
                          {match.lostItem?.itemName}
                        </h3>
                        <span className="px-2 py-0.5 rounded-[6px] bg-[#2E4156] border border-[#3B4D60] text-[11px] font-medium text-[#D4D8DD] whitespace-nowrap shrink-0">
                          {match.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <ConfidenceMeter
                        score={match.confidenceScore}
                        classification={match.classification}
                        compact
                        dark
                      />
                      <p className="text-xs text-[#C0C8CA] line-clamp-2">{match.explanation}</p>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-[#AAB7B7] truncate">
                          {match.foundItem?.generalLocation}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectMatch(match.id);
                            onSelectTab('matches');
                          }}
                          className="text-xs font-semibold text-white hover:underline whitespace-nowrap"
                        >
                          View Investigation
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent Lost Items */}
          <section className="rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-4 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold text-[#1A2D42]">
                Recent Lost Items
              </h2>
              <button
                type="button"
                onClick={() => onSelectTab('lost')}
                className="text-xs font-semibold text-[#2E4156] hover:text-[#1A2D42] hover:underline"
              >
                View Lost Items
              </button>
            </div>
            {recentLostItems.length === 0 ? (
              <EmptyState
                icon={FileSearch}
                title="No lost reports logged yet"
                description="Create a structured lost report to begin automated visual and semantic matching."
                actionLabel="Report Lost Item"
                onAction={() => onNavigate('/report/lost')}
              />
            ) : (
              <div className="space-y-3">
                {recentLostItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/30 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ItemImage
                        src={item.imageUrls[0]}
                        alt={item.itemName}
                        category={item.category}
                        compact
                        className="w-12 h-12 rounded-[10px] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-num text-[11px] font-semibold text-[#2E4156]">
                            {item.referenceCode}
                          </span>
                          <span className="text-[11px] text-[#64717D]">· {item.category}</span>
                        </div>
                        <p className="text-sm font-semibold text-[#263442] truncate">
                          {item.itemName}
                        </p>
                        <p className="text-xs text-[#64717D] truncate">{item.generalLocation}</p>
                      </div>
                    </div>
                    <StatusIndicator status={item.status} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Active Investigations / Recovery Cases */}
          <section className="rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-3 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold text-[#1A2D42]">
                Active Investigations
              </h2>
              <button
                type="button"
                onClick={() => onSelectTab('recovery')}
                className="text-xs font-semibold text-[#2E4156] hover:text-[#1A2D42] hover:underline"
              >
                Open Tracker
              </button>
            </div>
            {recoveryCases.length === 0 ? (
              <div className="rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-4 text-xs text-[#64717D]">
                No active recovery timelines yet. Start ownership verification on a match or mark your item found in Lost Items.
              </div>
            ) : (
              <div className="space-y-2.5">
                {recoveryCases.slice(0, 3).map((rc) => (
                  <div
                    key={rc.id}
                    className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/30 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-[#64717D]">
                        <span className="font-num font-semibold text-[#1A2D42]">{rc.caseReference}</span>
                        <span>·</span>
                        <span className="truncate font-medium text-[#263442]">{rc.match?.lostItem?.itemName}</span>
                      </div>
                      <p className="text-xs text-[#64717D] mt-1 capitalize">
                        Stage: {rc.status.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectTab('recovery')}
                      className="px-3 py-1.5 rounded-[10px] bg-[#2E4156] text-white text-xs font-semibold hover:bg-[#1A2D42] whitespace-nowrap shrink-0"
                    >
                      Track Case
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Cols: Quick Actions & Recent Activity */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <h2 className="text-base font-display font-bold text-[#1A2D42]">Quick Actions</h2>
            <div className="mt-4 grid grid-cols-1 gap-2.5">
              <button
                type="button"
                onClick={() => onSelectTab('lost')}
                className="w-full text-left px-4 py-3 rounded-[10px] bg-[#1A2D42] hover:bg-[#2E4156] flex items-center justify-between text-sm font-semibold text-white transition-colors"
              >
                <span>Open Lost Items</span>
                <ArrowRight className="w-4 h-4 text-white" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/report/lost')}
                className="w-full text-left px-4 py-3 rounded-[10px] bg-[#2E4156] hover:bg-[#1A2D42] flex items-center justify-between text-sm font-medium text-white transition-colors"
              >
                <span>File a Lost Item Report</span>
                <ArrowRight className="w-4 h-4 text-white" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('verification')}
                className="w-full text-left px-4 py-3 rounded-[10px] bg-[#D4D8DD]/70 border border-[#C5CDD1] hover:bg-[#C0C8CA] flex items-center justify-between text-sm font-medium text-[#263442] transition-colors"
              >
                <span>Open Verification Center</span>
                <ShieldCheck className="w-4 h-4 text-[#1A2D42]" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/explore')}
                className="w-full text-left px-4 py-3 rounded-[10px] bg-[#D4D8DD]/70 border border-[#C5CDD1] hover:bg-[#C0C8CA] flex items-center justify-between text-sm font-medium text-[#263442] transition-colors"
              >
                <span>Search Public Reports</span>
                <FileSearch className="w-4 h-4 text-[#1A2D42]" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold text-[#1A2D42]">
                Recent Activity &amp; Alerts
              </h2>
              <button
                type="button"
                onClick={() => onSelectTab('notifications')}
                className="text-xs font-semibold text-[#2E4156] hover:text-[#1A2D42] hover:underline"
              >
                View all
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {notifications.length === 0 ? (
                <p className="text-xs text-[#64717D]">
                  No recent alerts. Activity updates will appear here as reports are investigated or marked found.
                </p>
              ) : (
                notifications.slice(0, 5).map((n) => (
                  <div
                    key={n.id}
                    className="pb-3 border-b border-[#D4D8DD] last:border-b-0 last:pb-0"
                  >
                    <p className="text-xs font-semibold text-[#263442]">{n.title}</p>
                    <p className="text-xs text-[#64717D] mt-0.5 line-clamp-2">{n.message}</p>
                    <span className="mt-1 block font-num text-[11px] text-[#87929B]">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
