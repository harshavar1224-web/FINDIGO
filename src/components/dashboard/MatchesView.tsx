import { useState } from 'react';
import { AlertCircle, CheckCircle2, HandHeart, HelpCircle, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import type { ItemReport, MatchRecord } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { isItemPubliclyDiscoverable } from '../../lib/verification/evaluator.ts';
import { ConfidenceMeter } from '../ui/ConfidenceMeter.tsx';
import { ItemImage } from '../ui/ItemImage.tsx';
import { StatusIndicator } from '../ui/StatusBadge.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { FoundItemContactModal } from '../connect/FoundItemContactModal.tsx';
import type { DashboardTab } from '../layout/Sidebar.tsx';

interface MatchesViewProps {
  matches: MatchRecord[];
  selectedMatchId: string | null;
  onSelectMatch: (id: string) => void;
  onRefresh: () => Promise<void>;
  onSelectTab: (tab: DashboardTab) => void;
  onOpenConnectConversation?: (conversationId: string) => void;
}

export function MatchesView({
  matches,
  selectedMatchId,
  onSelectMatch,
  onRefresh,
  onSelectTab,
  onOpenConnectConversation,
}: MatchesViewProps) {
  const { user, pushToast } = useAuth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [contactTarget, setContactTarget] = useState<ItemReport | null>(null);

  const visibleMatches = matches.filter((m) => m.confidenceScore >= 50);
  const activeMatch =
    visibleMatches.find((m) => m.id === selectedMatchId) ?? visibleMatches[0] ?? null;

  const handleStartVerification = async (matchId: string) => {
    setBusyId(matchId);
    try {
      await apiRequest('/api/verification/start', {
        method: 'POST',
        body: JSON.stringify({ matchId }),
      });
      pushToast('success', 'Detective ownership verification questions generated.');
      await onRefresh();
      onSelectTab('verification');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to start verification.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (matchId: string) => {
    setBusyId(matchId);
    try {
      await apiRequest(`/api/matches/${matchId}/dismiss`, { method: 'POST' });
      pushToast('info', 'Match dismissed.');
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to dismiss match.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
          AI Matches &amp; Investigation Panel
        </h1>
        <p className="mt-1 text-sm text-[#64717D]">
          Inspect multi-signal confidence scores, matching attributes, conflicts, and initiate detective ownership verification.
        </p>
      </div>

      {visibleMatches.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No candidate matches at or above 50% confidence"
          description="As reports are analyzed, FINDIGO automatically evaluates visual and semantic signals across active items."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Match List */}
          <div className="lg:col-span-5 space-y-3">
            {visibleMatches.map((match) => {
              const selected = activeMatch?.id === match.id;
              return (
                <button
                  key={match.id}
                  type="button"
                  onClick={() => onSelectMatch(match.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)] ${
                    selected
                      ? 'border-[#1A2D42] bg-[#1A2D42] text-white'
                      : 'border-[#C5CDD1] bg-white hover:border-[#2E4156] text-[#263442]'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <ItemImage
                      src={match.foundItem?.imageUrls[0] || match.lostItem?.imageUrls[0]}
                      alt={match.lostItem?.itemName ?? 'Candidate item'}
                      className="w-20 h-20 rounded-[10px] shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-num text-[11px] font-semibold ${
                            selected ? 'text-[#C0C8CA]' : 'text-[#2E4156]'
                          }`}
                        >
                          {match.lostItem?.referenceCode} ↔ {match.foundItem?.referenceCode}
                        </span>
                        <StatusIndicator status={match.status} variant={selected ? 'dark' : 'light'} />
                      </div>
                      <h2
                        className={`text-sm font-display font-bold truncate ${
                          selected ? 'text-white' : 'text-[#1A2D42]'
                        }`}
                      >
                        {match.lostItem?.itemName}
                      </h2>
                      <ConfidenceMeter
                        score={match.confidenceScore}
                        classification={match.classification}
                        compact
                        dark={selected}
                      />
                      <p
                        className={`text-[11px] truncate ${
                          selected ? 'text-[#AAB7B7]' : 'text-[#64717D]'
                        }`}
                      >
                        {match.foundItem?.generalLocation} · {match.foundItem?.reportedAt}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Dark Slate AI Intelligence Investigation Panel */}
          {activeMatch && (
            <div className="lg:col-span-7 rounded-3xl border border-[#3B4D60] bg-[#2E4156] text-white p-6 space-y-6 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#3B4D60]">
                <div>
                  <p className="font-num text-xs font-semibold text-[#C0C8CA]">
                    AI INVESTIGATION PANEL · {activeMatch.lostItem?.referenceCode} ↔{' '}
                    {activeMatch.foundItem?.referenceCode}
                  </p>
                  <h2 className="mt-1 text-xl font-display font-bold text-white">
                    {activeMatch.lostItem?.itemName}
                  </h2>
                </div>
                <StatusIndicator status={activeMatch.status} variant="dark" />
              </div>

              {/* Dual Photos */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-[#3B4D60] bg-[#1A2D42] overflow-hidden">
                  <ItemImage
                    src={activeMatch.lostItem?.imageUrls[0]}
                    alt={activeMatch.lostItem?.itemName ?? 'Lost item'}
                    className="w-full h-36"
                  />
                  <div className="p-3.5 text-xs">
                    <span className="font-num font-bold text-[#D5A65B]">LOST REPORT</span>
                    <p className="mt-1 text-white font-semibold truncate">
                      {activeMatch.lostItem?.generalLocation}
                    </p>
                    <p className="text-[#C0C8CA] font-num">{activeMatch.lostItem?.reportedAt}</p>
                  </div>
                </div>
                <div className="rounded-2xl border border-[#3B4D60] bg-[#1A2D42] overflow-hidden">
                  <ItemImage
                    src={activeMatch.foundItem?.imageUrls[0]}
                    alt={activeMatch.foundItem?.itemName ?? 'Matched item'}
                    className="w-full h-36"
                  />
                  <div className="p-3.5 text-xs">
                    <span className="font-num font-bold text-[#86C9B6]">MATCHED EVIDENCE</span>
                    <p className="mt-1 text-white font-semibold truncate">
                      {activeMatch.foundItem?.generalLocation}
                    </p>
                    <p className="text-[#C0C8CA] font-num">{activeMatch.foundItem?.reportedAt}</p>
                  </div>
                </div>
              </div>

              {/* Confidence & 6-Signal Breakdown */}
              <div className="space-y-4">
                <ConfidenceMeter
                  score={activeMatch.confidenceScore}
                  classification={activeMatch.classification}
                  dark
                />

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    { label: 'Semantic (25%)', val: activeMatch.signalBreakdown.semanticSimilarity },
                    { label: 'Visual (25%)', val: activeMatch.signalBreakdown.visualCharacteristics },
                    { label: 'Category & Brand (15%)', val: activeMatch.signalBreakdown.categoryAndBrand },
                    { label: 'Distinctive (15%)', val: activeMatch.signalBreakdown.distinctiveFeatures },
                    { label: 'Location (10%)', val: activeMatch.signalBreakdown.locationProximity },
                    { label: 'Time Window (10%)', val: activeMatch.signalBreakdown.timeProximity },
                  ].map((s) => (
                    <div key={s.label} className="rounded-[10px] border border-[#3B4D60] bg-[#1A2D42] p-3">
                      <span className="text-[11px] text-[#C0C8CA] block">{s.label}</span>
                      <span className="font-num text-sm font-bold text-white tabular-nums">
                        {s.val}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[#3B4D60] bg-[#1A2D42] p-4 text-xs text-[#D4D8DD] leading-relaxed">
                {activeMatch.explanation}
              </div>

              {/* Matching / Conflicting / Missing Evidence */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div className="space-y-2">
                  <p className="font-semibold text-[#86C9B6] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Matching Evidence</span>
                  </p>
                  {activeMatch.matchingAttributes.length === 0 ? (
                    <p className="text-[#AAB7B7]">None logged</p>
                  ) : (
                    <ul className="space-y-1 text-[#D4D8DD]">
                      {activeMatch.matchingAttributes.map((attr) => (
                        <li key={attr}>• {attr}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="font-semibold text-[#E8A5A8] flex items-center gap-1.5">
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Conflicts</span>
                  </p>
                  {activeMatch.conflictingAttributes.length === 0 ? (
                    <p className="text-[#AAB7B7]">No conflicts detected</p>
                  ) : (
                    <ul className="space-y-1 text-[#D4D8DD]">
                      {activeMatch.conflictingAttributes.map((attr) => (
                        <li key={attr}>• {attr}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="font-semibold text-[#E7C281] flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Missing Info</span>
                  </p>
                  {activeMatch.missingInformation.length === 0 ? (
                    <p className="text-[#AAB7B7]">All primary fields present</p>
                  ) : (
                    <ul className="space-y-1 text-[#D4D8DD]">
                      {activeMatch.missingInformation.map((attr) => (
                        <li key={attr}>• {attr}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Recommended Next Action */}
              <div className="pt-4 border-t border-[#3B4D60] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-2 text-xs text-white">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#A5C4E0]" aria-hidden="true" />
                  <div>
                    <span className="font-semibold block">Recommended Action</span>
                    <span className="text-[#C0C8CA]">{activeMatch.recommendedAction}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {activeMatch.lostItem &&
                    user &&
                    user.id !== activeMatch.lostItem.ownerId &&
                    isItemPubliclyDiscoverable(activeMatch.lostItem) && (
                      <button
                        type="button"
                        onClick={() => setContactTarget(activeMatch.lostItem!)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] border border-[#86C9B6]/60 bg-[#438C78] text-white text-xs font-semibold hover:bg-[#357563] cursor-pointer"
                      >
                        <HandHeart className="w-4 h-4" aria-hidden="true" />
                        <span>I Found This Item</span>
                      </button>
                    )}

                  {activeMatch.status !== 'rejected' && !activeMatch.verificationCaseId && (
                    <button
                      type="button"
                      disabled={busyId === activeMatch.id}
                      onClick={() => void handleDismiss(activeMatch.id)}
                      className="px-3.5 py-2 rounded-[10px] border border-[#3B4D60] bg-[#1A2D42] text-xs font-medium text-[#D4D8DD] hover:text-white hover:border-[#C86D72]"
                    >
                      Not My Item
                    </button>
                  )}

                  {activeMatch.verificationCaseId ? (
                    <button
                      type="button"
                      onClick={() => onSelectTab('verification')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-white text-[#1A2D42] text-xs font-semibold hover:bg-[#D4D8DD]"
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Open Verification Case</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === activeMatch.id || activeMatch.status === 'rejected'}
                      onClick={() => void handleStartVerification(activeMatch.id)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-white text-[#1A2D42] text-xs font-semibold hover:bg-[#D4D8DD] disabled:opacity-50"
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>{busyId === activeMatch.id ? 'Generating Questions...' : 'Start Ownership Verification'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {contactTarget && (
        <FoundItemContactModal
          item={contactTarget}
          onClose={() => setContactTarget(null)}
          onOpenedConversation={(convId, pendingDraft) => {
            if (pendingDraft && typeof window !== 'undefined') {
              window.sessionStorage.setItem(`findigo_connect_draft:${convId}`, pendingDraft);
            }
            setContactTarget(null);
            if (onOpenConnectConversation) {
              onOpenConnectConversation(convId);
            } else {
              onSelectTab('messages');
            }
          }}
        />
      )}
    </div>
  );
}
