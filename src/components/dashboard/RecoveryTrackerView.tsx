import { useState } from 'react';
import { CheckCircle2, Clock, Compass, MessageSquare, ShieldCheck } from 'lucide-react';
import { RECOVERY_STAGES, type RecoveryCaseView, type RecoveryStage } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { ItemImage } from '../ui/ItemImage.tsx';
import { StatusIndicator } from '../ui/StatusBadge.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import type { DashboardTab } from '../layout/Sidebar.tsx';

interface RecoveryTrackerViewProps {
  cases: RecoveryCaseView[];
  onRefresh: () => Promise<void>;
  onSelectTab: (tab: DashboardTab) => void;
}

const MILESTONE_GROUPS: Array<{ label: string; minStageIdx: number; maxStageIdx: number }> = [
  { label: 'Report Submitted', minStageIdx: 0, maxStageIdx: 0 },
  { label: 'AI Investigation', minStageIdx: 1, maxStageIdx: 1 },
  { label: 'Potential Match', minStageIdx: 2, maxStageIdx: 3 },
  { label: 'Ownership Verification', minStageIdx: 4, maxStageIdx: 7 },
  { label: 'Recovery Coordination', minStageIdx: 8, maxStageIdx: 8 },
  { label: 'Successfully Recovered', minStageIdx: 9, maxStageIdx: 10 },
];

export function RecoveryTrackerView({
  cases,
  onRefresh,
  onSelectTab,
}: RecoveryTrackerViewProps) {
  const { pushToast } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(cases[0]?.id ?? null);
  const [busy, setBusy] = useState(false);

  const activeCase = cases.find((c) => c.id === selectedId) ?? cases[0] ?? null;

  const handleConfirmParty = async (caseId: string) => {
    setBusy(true);
    try {
      await apiRequest(`/api/recovery/${caseId}/confirm`, { method: 'POST' });
      pushToast('success', 'Confirmation recorded on recovery case.');
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Confirmation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceStage = async (caseId: string, stage: RecoveryStage) => {
    setBusy(true);
    try {
      await apiRequest(`/api/recovery/${caseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ stage }),
      });
      pushToast('success', `Recovery stage updated to ${stage.replace(/_/g, ' ')}.`);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to advance stage.');
    } finally {
      setBusy(false);
    }
  };

  const currentStageIdx = activeCase
    ? RECOVERY_STAGES.findIndex((s) => s.key === activeCase.status)
    : -1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
          Recovery Tracker
        </h1>
        <p className="mt-1 text-sm text-[#64717D]">
          Follow every stage from initial intake through verification, safe coordination, and confirmed return.
        </p>
      </div>

      {cases.length === 0 ? (
        <EmptyState
          icon={Compass}
          title="No active recovery timelines"
          description="Initiate verification on a candidate match to open a tracked recovery case and private coordination channel."
          actionLabel="View AI Matches"
          onAction={() => onSelectTab('matches')}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Case List */}
          <div className="lg:col-span-4 space-y-3">
            {cases.map((rc) => {
              const selected = activeCase?.id === rc.id;
              return (
                <button
                  key={rc.id}
                  type="button"
                  onClick={() => setSelectedId(rc.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)] ${
                    selected
                      ? 'border-[#1A2D42] bg-[#1A2D42] text-white'
                      : 'border-[#C5CDD1] bg-white hover:border-[#2E4156] text-[#263442]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-num font-semibold ${
                        selected ? 'text-[#D4D8DD]' : 'text-[#2E4156]'
                      }`}
                    >
                      {rc.caseReference}
                    </span>
                    {selected ? (
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#2E4156] border border-[#3B4D60] text-[11px] font-medium text-white whitespace-nowrap">
                        {rc.status === 'recovery_completed' ? 'Recovered' : 'Investigating'}
                      </span>
                    ) : (
                      <StatusIndicator
                        status={rc.status === 'recovery_completed' ? 'recovered' : 'investigating'}
                      />
                    )}
                  </div>
                  <h2
                    className={`mt-2 text-sm font-display font-bold truncate ${
                      selected ? 'text-white' : 'text-[#1A2D42]'
                    }`}
                  >
                    {rc.match?.lostItem?.itemName ?? 'Recovery Case'}
                  </h2>
                  <p
                    className={`mt-1 text-xs capitalize ${
                      selected ? 'text-[#C0C8CA]' : 'text-[#64717D]'
                    }`}
                  >
                    {rc.status.replace(/_/g, ' ')}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Detailed Timeline & Safe Coordination */}
          {activeCase && (
            <div className="lg:col-span-8 rounded-2xl border border-[#C5CDD1] bg-white p-6 space-y-6 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <div className="flex flex-col sm:flex-row gap-4 pb-5 border-b border-[#D4D8DD]">
                <ItemImage
                  src={
                    activeCase.match?.foundItem?.imageUrls[0] ||
                    activeCase.match?.lostItem?.imageUrls[0]
                  }
                  alt={activeCase.match?.lostItem?.itemName ?? 'Recovered item'}
                  className="w-full sm:w-28 h-28 rounded-[10px] shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-num text-xs font-semibold text-[#2E4156]">
                      {activeCase.caseReference}
                    </span>
                    <span className="font-num text-xs text-[#64717D] tabular-nums">
                      Updated {new Date(activeCase.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                    {activeCase.match?.lostItem?.itemName}
                  </h2>
                  <p className="text-xs text-[#64717D] leading-relaxed">
                    {activeCase.caseSummary || activeCase.safeHandoverInstructions}
                  </p>
                </div>
              </div>

              {/* 6-Milestone Summary Timeline (Midnight Navy Done, Slate Blue Active, Muted Mist Pending) */}
              <div>
                <h3 className="text-sm font-display font-bold text-[#1A2D42] mb-3">
                  Recovery Milestone Timeline
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {MILESTONE_GROUPS.map((m, idx) => {
                    const completed = currentStageIdx > m.maxStageIdx || (idx === MILESTONE_GROUPS.length - 1 && currentStageIdx >= m.minStageIdx);
                    const active =
                      !completed &&
                      currentStageIdx >= m.minStageIdx &&
                      currentStageIdx <= m.maxStageIdx;
                    return (
                      <div
                        key={m.label}
                        className={`rounded-[10px] border p-3 text-xs transition-colors ${
                          completed
                            ? 'bg-[#1A2D42] border-[#1A2D42] text-white font-semibold'
                            : active
                              ? 'bg-[#2E4156] border-[#3B4D60] text-white font-semibold ring-2 ring-[#638AAE]/40'
                              : 'bg-[#D4D8DD]/55 border-[#C5CDD1] text-[#64717D]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-num text-[10px] font-bold">
                            0{idx + 1}
                          </span>
                          {completed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#86C9B6] shrink-0" aria-hidden="true" />
                          ) : active ? (
                            <Clock className="w-3.5 h-3.5 text-[#A5C4E0] shrink-0" aria-hidden="true" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-[#AAB7B7]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="mt-1.5 leading-snug">{m.label}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 11-Stage Progress Stepper */}
              <div>
                <h3 className="text-sm font-display font-bold text-[#1A2D42] mb-3">
                  11-Stage Investigation Lifecycle
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {RECOVERY_STAGES.map((stage, idx) => {
                    const completed = idx < currentStageIdx;
                    const isCurrent = idx === currentStageIdx;
                    return (
                      <div
                        key={stage.key}
                        className={`rounded-[10px] border px-3 py-2 text-xs ${
                          isCurrent
                            ? 'border-[#3B4D60] bg-[#2E4156] text-white font-semibold'
                            : completed
                              ? 'border-[#1A2D42] bg-[#1A2D42] text-white'
                              : 'border-[#C5CDD1] bg-[#D4D8DD]/45 text-[#64717D]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-num text-[10px] font-bold">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {completed || isCurrent ? (
                            <CheckCircle2
                              className={`w-3 h-3 shrink-0 ${
                                isCurrent ? 'text-[#A5C4E0]' : 'text-[#86C9B6]'
                              }`}
                              aria-hidden="true"
                            />
                          ) : (
                            <Clock className="w-3 h-3 text-[#AAB7B7] shrink-0" aria-hidden="true" />
                          )}
                        </div>
                        <p className="mt-1 truncate">{stage.shortLabel}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Safe Handover Instructions & Controls */}
              <div className="rounded-2xl border border-[#C5CDD1] bg-[#C0C8CA]/35 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1A2D42]">
                  <ShieldCheck className="w-4 h-4 text-[#2E4156]" aria-hidden="true" />
                  <span>Safe Handover Protocol</span>
                </div>
                <p className="text-xs text-[#263442] leading-relaxed">
                  {activeCase.safeHandoverInstructions}
                </p>
                <div className="text-xs text-[#64717D]">
                  Confirmation Status:{' '}
                  <span className="text-[#1A2D42] font-semibold">
                    Owner {activeCase.ownerConfirmed ? 'Confirmed' : 'Pending'} · Finder{' '}
                    {activeCase.finderConfirmed ? 'Confirmed' : 'Pending'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {activeCase.status !== 'recovery_completed' && activeCase.status !== 'case_archived' && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmParty(activeCase.id)}
                        className="px-4 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-semibold text-[#263442] hover:bg-[#D4D8DD]"
                      >
                        Confirm My Party Sign-Off
                      </button>
                      {activeCase.status !== 'recovery_coordination_started' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleAdvanceStage(activeCase.id, 'recovery_coordination_started')
                          }
                          className="px-4 py-2 rounded-[10px] bg-[#2E4156] text-xs font-semibold text-white hover:bg-[#1A2D42]"
                        >
                          Start Handover Coordination
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAdvanceStage(activeCase.id, 'recovery_completed')}
                        className="px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156]"
                      >
                        Mark Item Recovered
                      </button>
                    </>
                  )}

                  {activeCase.conversationId && (
                    <button
                      type="button"
                      onClick={() => onSelectTab('messages')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442] hover:bg-[#D4D8DD]"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[#1A2D42]" aria-hidden="true" />
                      <span>Open Case Messages</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Chronological Audit Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                <div>
                  <h3 className="text-sm font-display font-bold text-[#1A2D42] mb-3">Case History</h3>
                  <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                    {activeCase.timeline.map((entry, idx) => (
                      <div key={`${entry.stage}-${idx}`} className="border-b border-[#D4D8DD] pb-2.5 last:border-b-0">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#263442]">{entry.label}</span>
                          <span className="font-num text-[11px] text-[#64717D]">
                            {new Date(entry.timestamp).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#64717D]">{entry.note}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-display font-bold text-[#1A2D42] mb-3">Agent Tool Audit Log</h3>
                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {(activeCase.agentLogs ?? []).length === 0 ? (
                      <p className="text-xs text-[#64717D]">No agent actions recorded on this case yet.</p>
                    ) : (
                      activeCase.agentLogs!.map((log) => (
                        <div key={log.id} className="rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/40 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-num font-semibold text-[#1A2D42] truncate">{log.action}</span>
                            <span className="text-[11px] font-num text-[#438C78] font-semibold">{log.executionStatus}</span>
                          </div>
                          <p className="mt-1 text-[#64717D]">{log.outputSummary}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
