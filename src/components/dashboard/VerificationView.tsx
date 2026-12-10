import React, { useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck, XCircle } from 'lucide-react';
import type { VerificationCaseView } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { StatusIndicator } from '../ui/StatusBadge.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import type { DashboardTab } from '../layout/Sidebar.tsx';

interface VerificationViewProps {
  cases: VerificationCaseView[];
  onRefresh: () => Promise<void>;
  onSelectTab: (tab: DashboardTab) => void;
}

export function VerificationView({ cases, onRefresh, onSelectTab }: VerificationViewProps) {
  const { user, pushToast } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(cases[0]?.id ?? null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const activeCase = cases.find((c) => c.id === selectedId) ?? cases[0] ?? null;

  const handleSubmitAnswers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/verification/answer', {
        method: 'POST',
        body: JSON.stringify({
          verificationCaseId: activeCase.id,
          answers,
        }),
      });
      pushToast('success', 'Verification answers encrypted, submitted, and evaluated.');
      setAnswers({});
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to submit answers.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewDecision = async (
    decision: 'confirm_ownership' | 'request_more_info' | 'reject'
  ) => {
    if (!activeCase) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/verification/review', {
        method: 'POST',
        body: JSON.stringify({
          verificationCaseId: activeCase.id,
          decision,
        }),
      });
      pushToast(
        decision === 'reject' ? 'info' : 'success',
        decision === 'confirm_ownership'
          ? 'Human ownership confirmation recorded.'
          : decision === 'request_more_info'
            ? 'Requested additional details from claimant.'
            : 'Verification claim rejected.'
      );
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Review action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Dark Navy Header Panel */}
      <div className="rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-6 shadow-md">
        <div className="flex items-center gap-2 text-xs font-num font-semibold text-[#A5C4E0]">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>DETECTIVE OWNERSHIP GATE</span>
        </div>
        <h1 className="mt-1 font-display text-2xl font-bold text-white">
          Verification Center
        </h1>
        <p className="mt-1 text-sm text-[#C0C8CA] max-w-2xl">
          Private verification questions derived from encrypted hidden attributes. Human confirmation is always required before custody release.
        </p>
      </div>

      {cases.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No verification cases yet"
          description="Open a candidate match in AI Matches and click Start Ownership Verification to generate private detective questions."
          actionLabel="View AI Matches"
          onAction={() => onSelectTab('matches')}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Case Selector */}
          <div className="lg:col-span-4 space-y-3">
            {cases.map((vc) => {
              const selected = activeCase?.id === vc.id;
              return (
                <button
                  key={vc.id}
                  type="button"
                  onClick={() => setSelectedId(vc.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)] ${
                    selected
                      ? 'border-[#1A2D42] bg-[#2E4156] text-white'
                      : 'border-[#C5CDD1] bg-white hover:border-[#2E4156] text-[#263442]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-num font-semibold ${
                        selected ? 'text-[#D4D8DD]' : 'text-[#2E4156]'
                      }`}
                    >
                      {vc.match?.lostItem?.referenceCode ?? 'CASE'}
                    </span>
                    <StatusIndicator status={vc.verificationStatus} variant={selected ? 'dark' : 'light'} />
                  </div>
                  <h2
                    className={`mt-2 text-sm font-display font-bold truncate ${
                      selected ? 'text-white' : 'text-[#1A2D42]'
                    }`}
                  >
                    {vc.match?.lostItem?.itemName ?? 'Ownership Verification'}
                  </h2>
                  <p
                    className={`mt-1 text-xs font-num tabular-nums ${
                      selected ? 'text-[#C0C8CA]' : 'text-[#64717D]'
                    }`}
                  >
                    Attempts: {vc.attemptCount}/{vc.maxAttempts} · {vc.questions.length} questions
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Verification Detail */}
          {activeCase && (
            <div className="lg:col-span-8 rounded-2xl border border-[#C5CDD1] bg-white p-6 space-y-6 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#D4D8DD]">
                <div>
                  <h2 className="text-lg font-display font-bold text-[#1A2D42]">
                    {activeCase.match?.lostItem?.itemName}
                  </h2>
                  <p className="text-xs text-[#64717D] mt-1 font-num">
                    Rate-limited private verification ({activeCase.attemptCount}/{activeCase.maxAttempts} attempts used)
                  </p>
                </div>
                <StatusIndicator status={activeCase.verificationStatus} />
              </div>

              {/* Evaluation Result Banner */}
              {activeCase.evaluation && (
                <div className="rounded-2xl border border-[#C5CDD1] bg-[#C0C8CA]/35 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1A2D42]">
                      Structured Verification Assessment
                    </span>
                    <span className="font-num text-sm font-bold text-[#438C78] tabular-nums">
                      Alignment: {activeCase.evaluation.overallScore}%
                    </span>
                  </div>
                  <p className="text-xs text-[#263442] leading-relaxed">
                    {activeCase.evaluation.rationale}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
                    <div>
                      <p className="font-semibold text-[#438C78] mb-1">Verified Cues</p>
                      {activeCase.evaluation.correctDetails.length === 0 ? (
                        <p className="text-[#64717D]">None yet</p>
                      ) : (
                        <ul className="space-y-1 text-[#263442]">
                          {activeCase.evaluation.correctDetails.map((d) => (
                            <li key={d}>• {d}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <p className="font-semibold text-[#C86D72] mb-1">Discrepancies</p>
                      {activeCase.evaluation.contradictions.length === 0 ? (
                        <p className="text-[#64717D]">No contradictions</p>
                      ) : (
                        <ul className="space-y-1 text-[#263442]">
                          {activeCase.evaluation.contradictions.map((d) => (
                            <li key={d}>• {d}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Claimant Answer Form */}
              {user?.id === activeCase.claimantId &&
                activeCase.verificationStatus !== 'confirmed_by_human' &&
                activeCase.verificationStatus !== 'rejected' && (
                  <form onSubmit={handleSubmitAnswers} className="space-y-4">
                    <div className="flex items-center gap-2 text-xs text-[#2E4156] font-medium">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        Your answers are encrypted before storage and compared against the private record.
                      </span>
                    </div>

                    {activeCase.questions.map((q, idx) => (
                      <div key={q.id} className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-4 space-y-2">
                        <div className="flex items-center justify-between text-xs text-[#2E4156] font-medium">
                          <span className="font-num font-bold">Question 0{idx + 1}</span>
                          <span>{q.category}</span>
                        </div>
                        <label htmlFor={`q-${q.id}`} className="block text-sm font-semibold text-[#1A2D42]">
                          {q.prompt}
                        </label>
                        <textarea
                          id={`q-${q.id}`}
                          rows={2}
                          required
                          value={answers[q.id] ?? ''}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder="Enter specific ownership detail..."
                          className="glass-input w-full px-3.5 py-2.5 text-sm"
                        />
                      </div>
                    ))}

                    <button
                      type="submit"
                      disabled={submitting || activeCase.attemptCount >= activeCase.maxAttempts}
                      className="px-5 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-50"
                    >
                      {submitting ? 'Encrypting & Evaluating...' : 'Submit Private Verification Answers'}
                    </button>
                  </form>
                )}

              {/* Human Confirmation Controls */}
              <div className="pt-4 border-t border-[#D4D8DD] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#64717D]">
                    Human Confirmation Gate:{' '}
                    <strong className="text-[#1A2D42]">
                      Owner {activeCase.ownerConfirmed ? 'Confirmed' : 'Pending'} · Finder{' '}
                      {activeCase.finderConfirmed ? 'Confirmed' : 'Pending'}
                    </strong>
                  </span>
                </div>

                {activeCase.verificationStatus !== 'rejected' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleReviewDecision('confirm_ownership')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>Confirm Ownership (Human Sign-Off)</span>
                    </button>

                    {(user?.id === activeCase.match?.foundItem?.ownerId || user?.role === 'admin') && (
                      <>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleReviewDecision('request_more_info')}
                          className="px-4 py-2 rounded-[10px] bg-[#D4D8DD] text-xs font-medium text-[#263442] hover:bg-[#C0C8CA]"
                        >
                          Request More Details
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleReviewDecision('reject')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] border border-[#C86D72]/60 bg-white text-xs font-medium text-[#8B353B] hover:bg-[#C86D72]/12"
                        >
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reject Claim</span>
                        </button>
                      </>
                    )}

                    {activeCase.verificationStatus === 'confirmed_by_human' && (
                      <button
                        type="button"
                        onClick={() => onSelectTab('recovery')}
                        className="px-4 py-2 rounded-[10px] bg-[#2E4156] text-white text-xs font-semibold hover:bg-[#1A2D42]"
                      >
                        Proceed to Recovery Tracker
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
