import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Flag,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import type { ConnectConversationView, UserDevicePublic } from '../../types/reclaim.ts';
import { computeSafetyNumber } from '../../lib/crypto/e2ee.ts';
import { rotateAndSyncDeviceKeys } from '../../lib/crypto/deviceStore.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';

interface ConnectSecurityModalProps {
  conversation: ConnectConversationView;
  myDevices: UserDevicePublic[];
  counterpartyDevices: UserDevicePublic[];
  localDeviceId: string;
  onRefreshKeys: () => Promise<void>;
  onConversationUpdated: (conv: ConnectConversationView) => void;
  onClose: () => void;
}

const REPORT_REASONS = [
  { value: 'harassment_or_threats', label: 'Harassment, threats, or intimidation' },
  { value: 'extortion_or_ransom', label: 'Demanding money, ransom, or payment before verification' },
  { value: 'suspicious_link_or_scam', label: 'Phishing link, external scam, or fraud attempt' },
  { value: 'fake_claim_or_impersonation', label: 'Fake ownership claim or impersonation' },
  { value: 'unsafe_handover_location', label: 'Pressuring to meet at an unsafe private location' },
  { value: 'other', label: 'Other safety concern' },
] as const;

export function ConnectSecurityModal({
  conversation,
  myDevices,
  counterpartyDevices,
  localDeviceId,
  onRefreshKeys,
  onConversationUpdated,
  onClose,
}: ConnectSecurityModalProps) {
  const { user, pushToast } = useAuth();
  const [rotating, setRotating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportReason, setReportReason] = useState<(typeof REPORT_REASONS)[number]['value']>('suspicious_link_or_scam');
  const [reportDetails, setReportDetails] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const safetyNumber = useMemo(() => {
    if (!user) return '';
    return computeSafetyNumber(user.id, myDevices, conversation.counterparty.id, counterpartyDevices);
  }, [user, myDevices, conversation.counterparty.id, counterpartyDevices]);

  const trustStorageKey = `findigo_verified_safety:${conversation.id}`;
  const [trustedSafetyNumber, setTrustedSafetyNumber] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(trustStorageKey);
  });

  const isSafetyTrusted = trustedSafetyNumber !== null && trustedSafetyNumber === safetyNumber;
  const safetyChanged = trustedSafetyNumber !== null && trustedSafetyNumber !== safetyNumber;

  const handleCopySafety = async () => {
    try {
      await navigator.clipboard.writeText(safetyNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('info', 'Copy your safety number manually from the box.');
    }
  };

  const handleMarkSafetyVerified = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(trustStorageKey, safetyNumber);
    }
    setTrustedSafetyNumber(safetyNumber);
    pushToast('success', 'Safety number verified and pinned for this conversation.');
  };

  const handleRotateKeys = async () => {
    if (!user) return;
    setRotating(true);
    try {
      await rotateAndSyncDeviceKeys(user.id);
      await onRefreshKeys();
      pushToast('success', 'Signed prekey & one-time prekeys rotated successfully.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to rotate device keys.');
    } finally {
      setRotating(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setRevokingId(deviceId);
    try {
      await apiRequest(`/api/connect/devices/${deviceId}/revoke`, { method: 'POST' });
      await onRefreshKeys();
      pushToast('info', 'Device revoked. It can no longer receive newly encrypted messages.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to revoke device.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleBlockToggle = async () => {
    setBusyAction(true);
    try {
      const endpoint =
        conversation.status === 'blocked'
          ? `/api/connect/conversations/${conversation.id}/unblock`
          : `/api/connect/conversations/${conversation.id}/block`;
      const res = await apiRequest<{ conversation: ConnectConversationView }>(endpoint, {
        method: 'POST',
      });
      onConversationUpdated(res.conversation);
      pushToast(
        'info',
        res.conversation.status === 'blocked'
          ? 'User blocked and active location sharing stopped.'
          : 'Conversation unblocked.'
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to update block state.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      await apiRequest(`/api/connect/conversations/${conversation.id}/report`, {
        method: 'POST',
        body: JSON.stringify({
          reason: reportReason,
          details: reportDetails.trim(),
        }),
      });
      setShowReportForm(false);
      setReportDetails('');
      pushToast('success', 'Safety report submitted to FINDIGO moderators (message contents remain encrypted).');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-sec-title"
    >
      <div className="w-full max-w-2xl rounded-[20px] border border-[#C5CDD1] bg-white shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 bg-[#1A2D42] text-white flex items-center justify-between border-b border-[#3B4D60] shrink-0">
          <div className="flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-[#86C9B6]" />
            <div>
              <h2 id="connect-sec-title" className="font-display text-sm font-bold">
                Encryption, Key Verification &amp; Safety Controls
              </h2>
              <p className="text-[11px] text-[#C0C8CA]">
                X25519 + Ed25519 + HKDF-SHA256 + AES-256-GCM End-to-End Encryption
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security modal"
            className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Safety Number Verification */}
          <section className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1A2D42]" />
                <h3 className="text-sm font-display font-bold text-[#1A2D42]">
                  Conversation Safety Number
                </h3>
              </div>
              {isSafetyTrusted ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#438C78]/15 border border-[#438C78]/40 text-[11px] font-semibold text-[#296354]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verified
                </span>
              ) : safetyChanged ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#C86D72]/15 border border-[#C86D72]/50 text-[11px] font-semibold text-[#8B353B]">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Key Changed — Re-verify
                </span>
              ) : (
                <span className="text-[11px] font-medium text-[#64717D]">Not yet pinned</span>
              )}
            </div>

            <p className="text-xs text-[#64717D]">
              Compare these 60 digits with {conversation.counterparty.fullName} when meeting in person to verify there is no key substitution.
            </p>

            <div className="rounded-xl bg-[#1A2D42] text-white p-3.5 font-num text-xs sm:text-sm tracking-widest leading-relaxed grid grid-cols-3 sm:grid-cols-4 gap-2 text-center">
              {safetyNumber.split(' ').map((grp, idx) => (
                <span key={idx} className="py-1 rounded bg-[#2E4156] border border-[#3B4D60]">
                  {grp}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopySafety()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C5CDD1] bg-white text-xs font-semibold text-[#263442] hover:bg-[#D4D8DD]/40 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#438C78]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Safety Number'}</span>
              </button>
              <button
                type="button"
                onClick={handleMarkSafetyVerified}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{isSafetyTrusted ? 'Re-confirm Verification' : 'Mark Safety Number Verified'}</span>
              </button>
            </div>
          </section>

          {/* My Device Keys + Rotation + Revocation */}
          <section className="rounded-2xl border border-[#C5CDD1] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#1A2D42]" />
                <h3 className="text-sm font-display font-bold text-[#1A2D42]">
                  Your Encryption Devices ({(Array.isArray(myDevices) ? myDevices : []).filter((d) => Boolean(d) && !d.revokedAt).length} active)
                </h3>
              </div>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRotateKeys()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C5CDD1] bg-[#D4D8DD]/50 text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                <span>{rotating ? 'Rotating...' : 'Rotate Prekeys Now'}</span>
              </button>
            </div>

            <div className="space-y-2">
              {(Array.isArray(myDevices) ? myDevices : []).map((dev) => {
                const isCurrent = dev.id === localDeviceId;
                const isRevoked = Boolean(dev.revokedAt);
                return (
                  <div
                    key={dev.id}
                    className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                      isRevoked ? 'border-[#C86D72]/40 bg-[#C86D72]/8 opacity-75' : 'border-[#C5CDD1] bg-[#D4D8DD]/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Smartphone className="w-3.5 h-3.5 text-[#2E4156] shrink-0" />
                        <span className="font-semibold text-[#1A2D42]">{dev.deviceLabel}</span>
                        {isCurrent && (
                          <span className="px-1.5 py-0.5 rounded bg-[#1A2D42] text-white text-[10px] font-semibold">
                            This Device
                          </span>
                        )}
                        {isRevoked && (
                          <span className="px-1.5 py-0.5 rounded bg-[#C86D72]/20 text-[#8B353B] text-[10px] font-semibold">
                            Revoked
                          </span>
                        )}
                      </div>
                      <p className="font-num text-[11px] text-[#64717D] mt-1 truncate">
                        Fingerprint: {dev.fingerprint.slice(0, 16)}... · SPK #{dev.signedPrekeyId}
                      </p>
                    </div>
                    {!isRevoked && (
                      <button
                        type="button"
                        disabled={revokingId === dev.id}
                        onClick={() => void handleRevokeDevice(dev.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C86D72]/50 text-[#8B353B] text-[11px] font-semibold hover:bg-[#C86D72]/10 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{revokingId === dev.id ? 'Revoking...' : 'Revoke'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Counterparty Device Summary */}
          <section className="rounded-2xl border border-[#C5CDD1] bg-white p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#64717D]">
              {conversation.counterparty.fullName}&apos;s Verified Devices (
              {(Array.isArray(counterpartyDevices) ? counterpartyDevices : []).filter((d) => Boolean(d) && !d.revokedAt).length} active)
            </h3>
            {(Array.isArray(counterpartyDevices) ? counterpartyDevices : []).filter((d) => Boolean(d) && !d.revokedAt).length === 0 ? (
              <p className="text-xs text-[#8B353B]">
                Counterparty currently has no active E2EE device key registered. Messages cannot be wrapped until they sign in on FINDIGO CONNECT.
              </p>
            ) : (
              <div className="space-y-1.5">
                {(Array.isArray(counterpartyDevices) ? counterpartyDevices : [])
                  .filter((d) => Boolean(d) && !d.revokedAt)
                  .map((dev) => (
                    <div
                      key={dev.id}
                      className="flex items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg bg-[#D4D8DD]/25 border border-[#C5CDD1]/70"
                    >
                      <span className="font-medium text-[#263442]">{dev.deviceLabel}</span>
                      <span className="font-num text-[11px] text-[#64717D]">
                        {dev.fingerprint.slice(0, 12)}... · SPK #{dev.signedPrekeyId}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </section>

          {/* Block & Report Safety Actions */}
          <section className="rounded-2xl border border-[#C86D72]/40 bg-[#C86D72]/5 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#8B353B]">
              <ShieldAlert className="w-4 h-4" />
              <span>Safety, Blocking &amp; Moderation Reporting</span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {(conversation.status !== 'blocked' || conversation.blockedBy === user?.id) && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleBlockToggle()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C86D72] bg-white text-xs font-semibold text-[#8B353B] hover:bg-[#C86D72]/15 cursor-pointer"
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>
                    {conversation.status === 'blocked'
                      ? 'Unblock Participant'
                      : `Block ${conversation.counterparty.fullName}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowReportForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8B353B] text-white text-xs font-semibold hover:bg-[#70282D] cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5" />
                <span>Report Conversation / Behavior</span>
              </button>
            </div>

            {showReportForm && (
              <form onSubmit={handleSubmitReport} className="pt-2 space-y-3 border-t border-[#C86D72]/30">
                <div>
                  <label className="block text-xs font-semibold text-[#263442] mb-1">
                    Reason
                  </label>
                  <select
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
                    className="glass-input w-full px-3 py-2 text-xs"
                  >
                    {REPORT_REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#263442] mb-1">
                    Optional Context for Moderators
                  </label>
                  <textarea
                    rows={2}
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    placeholder="Describe the suspicious behavior (moderators cannot read your encrypted messages unless you describe it here)..."
                    className="glass-input w-full px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReportForm(false)}
                    className="px-3 py-1.5 rounded-lg border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="px-3.5 py-1.5 rounded-lg bg-[#8B353B] text-white text-xs font-semibold"
                  >
                    Submit Report
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
