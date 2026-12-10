import React, { useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Lock,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  ConnectConversationView,
  ConnectVerificationRecord,
  DecryptedConnectPayload,
} from '../../types/reclaim.ts';

export interface DecryptedVerificationItem {
  record: ConnectVerificationRecord;
  question?: DecryptedConnectPayload['verification'];
  evidence?: DecryptedConnectPayload['verification'];
  decision?: DecryptedConnectPayload['verification'];
}

interface ConnectVerificationPanelProps {
  conversation: ConnectConversationView;
  verifications: DecryptedVerificationItem[];
  onAskQuestion: (prompt: string, hint: string) => Promise<void>;
  onSubmitEvidence: (
    verificationId: string,
    answerText: string,
    photoFile: File | null
  ) => Promise<void>;
  onOwnerDecision: (
    verificationId: string,
    decision: 'confirmed' | 'rejected',
    note: string
  ) => Promise<void>;
}

export function ConnectVerificationPanel({
  conversation,
  verifications,
  onAskQuestion,
  onSubmitEvidence,
  onOwnerDecision,
}: ConnectVerificationPanelProps) {
  const isOwner = conversation.myRole === 'owner';
  const [questionPrompt, setQuestionPrompt] = useState('');
  const [questionHint, setQuestionHint] = useState('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [photoDrafts, setPhotoDrafts] = useState<Record<string, File | null>>({});
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!questionPrompt.trim()) return;
    setBusy(true);
    try {
      await onAskQuestion(questionPrompt.trim(), questionHint.trim());
      setQuestionPrompt('');
      setQuestionHint('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 space-y-4 bg-[#D4D8DD]/25 border-b border-[#C5CDD1] max-h-[340px] overflow-y-auto">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#1A2D42]" />
          <h3 className="text-xs font-display font-bold text-[#1A2D42] uppercase tracking-wider">
            Encrypted Ownership Verification
          </h3>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-white border border-[#C5CDD1] text-[#2E4156] capitalize">
          Status: {conversation.verificationStatus.replace('_', ' ')}
        </span>
      </div>

      <p className="text-[11px] text-[#64717D]">
        Verification questions, private evidence photos, and decisions are end-to-end encrypted. Only the human owner can confirm or reject an ownership match.
      </p>

      {isOwner && conversation.status !== 'recovered' && conversation.status !== 'closed' && (
        <form onSubmit={handleAsk} className="rounded-xl border border-[#C5CDD1] bg-white p-3 space-y-2.5">
          <p className="text-xs font-semibold text-[#1A2D42]">
            Ask Finder a Private Verification Question
          </p>
          <input
            type="text"
            value={questionPrompt}
            onChange={(e) => setQuestionPrompt(e.target.value)}
            placeholder="e.g. What initials or sticker are inside the front zippered pocket?"
            className="glass-input w-full px-3 py-2 text-xs"
            required
          />
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={questionHint}
              onChange={(e) => setQuestionHint(e.target.value)}
              placeholder="Optional hint (e.g. look under inner flap)"
              className="glass-input flex-1 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !questionPrompt.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Send Encrypted Question</span>
            </button>
          </div>
        </form>
      )}

      {verifications.length === 0 ? (
        <p className="text-xs text-[#64717D] italic">
          {isOwner
            ? 'Ask a private verification question above before scheduling a handover.'
            : 'Waiting for the owner to send a private verification check.'}
        </p>
      ) : (
        <div className="space-y-3">
          {verifications.map(({ record, question, evidence, decision }) => (
            <div key={record.id} className="rounded-xl border border-[#C5CDD1] bg-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-num font-semibold text-[#2E4156]">
                  Verification Check · {new Date(record.createdAt).toLocaleString()}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    record.status === 'confirmed'
                      ? 'bg-[#438C78]/15 text-[#296354]'
                      : record.status === 'rejected'
                        ? 'bg-[#C86D72]/20 text-[#8B353B]'
                        : 'bg-[#638AAE]/15 text-[#1A2D42]'
                  }`}
                >
                  {record.status.replace('_', ' ')}
                </span>
              </div>

              <div className="text-xs text-[#1A2D42] font-semibold">
                Q: {question?.prompt || '(Encrypted verification question)'}
              </div>
              {question?.hint && (
                <p className="text-[11px] text-[#64717D]">Hint: {question.hint}</p>
              )}

              {evidence && (
                <div className="rounded-lg bg-[#D4D8DD]/35 border border-[#C5CDD1] p-2.5 text-xs text-[#263442] space-y-1">
                  <p className="font-semibold text-[#1A2D42]">Finder Evidence:</p>
                  <p>{evidence.answerText}</p>
                  {evidence.attachmentId && (
                    <p className="text-[11px] text-[#2E4156] font-medium">
                      Attached encrypted proof photo: {evidence.fileName || 'proof-image'} (view in chat stream)
                    </p>
                  )}
                </div>
              )}

              {!isOwner && record.status === 'question_asked' && (
                <div className="space-y-2 pt-1">
                  <textarea
                    rows={2}
                    value={answerDrafts[record.id] ?? ''}
                    onChange={(e) =>
                      setAnswerDrafts((prev) => ({ ...prev, [record.id]: e.target.value }))
                    }
                    placeholder="Describe matching details or serial/identifying traits..."
                    className="glass-input w-full px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2E4156] cursor-pointer">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>
                        {photoDrafts[record.id]?.name
                          ? `Photo: ${photoDrafts[record.id]?.name}`
                          : 'Attach Encrypted Photo Proof (optional)'}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) =>
                          setPhotoDrafts((prev) => ({
                            ...prev,
                            [record.id]: e.target.files?.[0] ?? null,
                          }))
                        }
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy || !(answerDrafts[record.id] ?? '').trim()}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await onSubmitEvidence(
                            record.id,
                            (answerDrafts[record.id] ?? '').trim(),
                            photoDrafts[record.id] ?? null
                          );
                          setAnswerDrafts((p) => ({ ...p, [record.id]: '' }));
                          setPhotoDrafts((p) => ({ ...p, [record.id]: null }));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer"
                    >
                      Submit Encrypted Evidence
                    </button>
                  </div>
                </div>
              )}

              {isOwner && record.status === 'evidence_submitted' && (
                <div className="space-y-2 pt-1 border-t border-[#D4D8DD]">
                  <input
                    type="text"
                    value={decisionNotes[record.id] ?? ''}
                    onChange={(e) =>
                      setDecisionNotes((p) => ({ ...p, [record.id]: e.target.value }))
                    }
                    placeholder="Optional private confirmation or rejection note..."
                    className="glass-input w-full px-3 py-1.5 text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await onOwnerDecision(
                            record.id,
                            'confirmed',
                            decisionNotes[record.id] ?? 'Details match my lost item.'
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#438C78] text-white text-xs font-semibold hover:bg-[#357563] cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm Match</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await onOwnerDecision(
                            record.id,
                            'rejected',
                            decisionNotes[record.id] ?? 'Submitted details do not match.'
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C86D72] text-[#8B353B] text-xs font-semibold hover:bg-[#C86D72]/10 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              )}

              {decision && (
                <p className="text-[11px] font-medium text-[#2E4156]">
                  Owner Decision: {decision.decision === 'confirmed' ? 'Match Confirmed' : 'Rejected'}
                  {decision.note ? ` — "${decision.note}"` : ''}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
