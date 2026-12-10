import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Download,
  Edit3,
  FileText,
  Flag,
  Handshake,
  History,
  Image as ImageIcon,
  Lock,
  MapPin,
  Mic,
  MoreVertical,
  Navigation,
  Paperclip,
  Reply,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Sparkles,
  Square,
  Trash2,
  UserX,
  Video,
  X,
} from 'lucide-react';
import type {
  ConnectConversationView,
  ConnectHandoverRecord,
  ConnectLocationSessionRecord,
  ConnectMessageRecord,
  ConnectVerificationRecord,
  DecryptedConnectPayload,
  UserDevicePublic,
} from '../../types/reclaim.ts';
import { isWithinIndia } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import {
  ensureRegisteredLocalDevice,
  incrementDeviceSeq,
} from '../../lib/crypto/deviceStore.ts';
import {
  decryptAttachmentBytes,
  decryptEnvelopeWithDevice,
  encryptAttachmentBytes,
  encryptEnvelopeForDevices,
  type LocalDeviceIdentity,
} from '../../lib/crypto/e2ee.ts';
import { ItemImage } from '../ui/ItemImage.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { IndiaMiniMapPreview } from './IndiaMiniMapPreview.tsx';
import { ConnectSecurityModal } from './ConnectSecurityModal.tsx';
import {
  ConnectLocationModal,
  type ConfirmedLocationShareInput,
} from './ConnectLocationModal.tsx';
import {
  ConnectVerificationPanel,
  type DecryptedVerificationItem,
} from './ConnectVerificationPanel.tsx';
import {
  ConnectHandoverPanel,
  type DecryptedHandoverItem,
} from './ConnectHandoverPanel.tsx';

const QUICK_EMOJIS = ['👍', '❤️', '🙏', '📍', '✅', '🙌', '😊', '🔍'];
const COMPOSER_EMOJIS = [
  '😊', '🙏', '👍', '❤️', '🙌', '📍', '✅', '🔍',
  '🎒', '🎧', '📱', '🔑', '💼', '🪪', '🤝', '⏰',
];

interface DecryptedMessageState {
  raw: ConnectMessageRecord;
  payload: DecryptedConnectPayload | null;
  decryptError: string | null;
  signatureVerified: boolean;
  decryptedEdits: Array<{ text: string; editedAt: string }>;
  decryptedReactions: Array<{ id: string; userId: string; emoji: string }>;
}

interface DecryptedLocationState {
  session: ConnectLocationSessionRecord;
  location: DecryptedConnectPayload['location'] | null;
}

interface ConnectChatWorkspaceProps {
  initialConversationId?: string | null;
}

function EncryptedMediaViewer({
  attachment,
}: {
  attachment: NonNullable<DecryptedConnectPayload['attachment']>;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    async function loadAndDecrypt() {
      try {
        const res = await fetch(`/api/connect/attachments/${attachment.attachmentId}`, {
          credentials: 'include',
        });
        if (!res.ok) {
          throw new Error('Unable to fetch encrypted attachment.');
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        const plainBytes = await decryptAttachmentBytes(
          buf,
          attachment.fileKeyB64,
          attachment.fileIvB64
        );
        const blob = new Blob([plainBytes], { type: attachment.mimeType || 'application/octet-stream' });
        createdUrl = URL.createObjectURL(blob);
        if (active) {
          setBlobUrl(createdUrl);
        }
      } catch (e) {
        if (active) {
          setErr(e instanceof Error ? e.message : 'Unable to decrypt attachment.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAndDecrypt();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attachment.attachmentId, attachment.fileKeyB64, attachment.fileIvB64, attachment.mimeType]);

  if (loading) {
    return (
      <div className="mt-2 rounded-xl border border-[#C5CDD1]/60 bg-black/10 px-3 py-2 text-xs opacity-80">
        Decrypting {attachment.mediaClass} on device...
      </div>
    );
  }

  if (err || !blobUrl) {
    return (
      <div className="mt-2 rounded-xl border border-[#C86D72]/50 bg-[#C86D72]/15 px-3 py-2 text-xs text-[#8B353B]">
        {err || 'Encrypted file unavailable.'}
      </div>
    );
  }

  if (attachment.mediaClass === 'image') {
    return (
      <a href={blobUrl} target="_blank" rel="noopener noreferrer" className="block mt-2">
        <img
          src={blobUrl}
          alt={attachment.fileName}
          className="max-h-60 w-auto rounded-xl border border-white/20 object-cover"
        />
      </a>
    );
  }

  if (attachment.mediaClass === 'video') {
    return (
      <video
        src={blobUrl}
        controls
        className="mt-2 max-h-60 w-full rounded-xl border border-white/20 bg-black"
      />
    );
  }

  if (attachment.mediaClass === 'audio') {
    return (
      <div className="mt-2 space-y-1">
        <audio src={blobUrl} controls className="w-full max-w-[260px] h-9" />
        <p className="text-[10px] opacity-75">
          Encrypted Voice Message{attachment.durationSec ? ` · ${attachment.durationSec}s` : ''}
        </p>
      </div>
    );
  }

  return (
    <a
      href={blobUrl}
      download={attachment.fileName}
      className="mt-2 inline-flex items-center gap-2 rounded-xl border border-current/25 bg-black/10 px-3 py-2 text-xs font-semibold hover:bg-black/20"
    >
      <FileText className="w-4 h-4 shrink-0" />
      <span className="truncate max-w-[180px]">{attachment.fileName}</span>
      <Download className="w-3.5 h-3.5 shrink-0" />
    </a>
  );
}

export function ConnectChatWorkspace({ initialConversationId = null }: ConnectChatWorkspaceProps) {
  const { user, pushToast } = useAuth();
  const [conversations, setConversations] = useState<ConnectConversationView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [loadingConvs, setLoadingConvs] = useState(true);

  const [localDevice, setLocalDevice] = useState<LocalDeviceIdentity | null>(null);
  const [myDevices, setMyDevices] = useState<UserDevicePublic[]>([]);
  const [counterpartyDevices, setCounterpartyDevices] = useState<UserDevicePublic[]>([]);

  const [messages, setMessages] = useState<DecryptedMessageState[]>([]);
  const [locationSessions, setLocationSessions] = useState<DecryptedLocationState[]>([]);
  const [verifications, setVerifications] = useState<DecryptedVerificationItem[]>([]);
  const [handovers, setHandovers] = useState<DecryptedHandoverItem[]>([]);

  const [draft, setDraft] = useState('');
  const [searchLocal, setSearchLocal] = useState('');
  const [replyTo, setReplyTo] = useState<DecryptedMessageState | null>(null);
  const [editingMsg, setEditingMsg] = useState<DecryptedMessageState | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [activePanel, setActivePanel] = useState<'none' | 'verification' | 'handover'>('none');
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [aiConsentMsg, setAiConsentMsg] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [counterpartyTyping, setCounterpartyTyping] = useState(false);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordingSecs, setRecordingSecs] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingMediaClass, setPendingMediaClass] = useState<'image' | 'video' | 'document'>('image');

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId]
  );

  const deviceLookup = useMemo(() => {
    const map = new Map<string, UserDevicePublic>();
    for (const d of Array.isArray(myDevices) ? myDevices : []) {
      if (d?.id) map.set(d.id, d);
    }
    for (const d of Array.isArray(counterpartyDevices) ? counterpartyDevices : []) {
      if (d?.id) map.set(d.id, d);
    }
    return map;
  }, [myDevices, counterpartyDevices]);

  const activeRecipientDevices = useMemo(
    () =>
      [
        ...(Array.isArray(myDevices) ? myDevices : []),
        ...(Array.isArray(counterpartyDevices) ? counterpartyDevices : []),
      ].filter((d): d is UserDevicePublic => Boolean(d && d.id && !d.revokedAt)),
    [myDevices, counterpartyDevices]
  );

  // Load conversations & register local device
  const loadConversations = useCallback(async () => {
    if (!user) return;
    try {
      const [{ localDevice: ld }, convRes] = await Promise.all([
        ensureRegisteredLocalDevice(user.id),
        apiRequest<{ conversations: ConnectConversationView[] }>('/api/connect/conversations'),
      ]);
      const safeConvs = Array.isArray(convRes?.conversations) ? convRes.conversations : [];
      setLocalDevice(ld);
      setConversations(safeConvs);
      setSelectedId((prev) => {
        if (initialConversationId && safeConvs.some((c) => c.id === initialConversationId)) {
          return initialConversationId;
        }
        if (prev && safeConvs.some((c) => c.id === prev)) return prev;
        return safeConvs[0]?.id ?? null;
      });
    } catch {
      // handled cleanly in empty state
    } finally {
      setLoadingConvs(false);
    }
  }, [user, initialConversationId]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Restore any pending unsent draft stored when owner didn't have device yet
  useEffect(() => {
    if (!selectedId || typeof window === 'undefined') return;
    const saved = window.sessionStorage.getItem(`findigo_connect_draft:${selectedId}`);
    if (saved) {
      setDraft(saved);
      window.sessionStorage.removeItem(`findigo_connect_draft:${selectedId}`);
    }
  }, [selectedId]);

  const decryptMessageRecord = useCallback(
    async (
      raw: ConnectMessageRecord,
      convId: string,
      ld: LocalDeviceIdentity,
      lookup: Map<string, UserDevicePublic>
    ): Promise<DecryptedMessageState> => {
      if (raw.messageKind === 'system' || raw.deletedScope === 'everyone') {
        return {
          raw,
          payload: null,
          decryptError: null,
          signatureVerified: true,
          decryptedEdits: [],
          decryptedReactions: [],
        };
      }

      const senderDev = lookup.get(raw.senderDeviceId);
      let payload: DecryptedConnectPayload | null = null;
      let decryptError: string | null = null;
      let signatureVerified = false;

      try {
        const dec = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
          conversationId: convId,
          contextId: raw.id,
          envelope: {
            senderDeviceId: raw.senderDeviceId,
            ciphertextB64: raw.ciphertextB64,
            ivB64: raw.ivB64,
            wrappedKeys: raw.wrappedKeys,
            senderSigB64: raw.senderSigB64,
            seqNum: raw.seqNum,
          },
          localDevice: ld,
          senderDevice: senderDev,
        });
        payload = dec.payload;
        signatureVerified = dec.signatureVerified;
      } catch (err) {
        decryptError = err instanceof Error ? err.message : 'Unable to decrypt message.';
      }

      const decryptedEdits: Array<{ text: string; editedAt: string }> = [];
      const safeEditHistory = Array.isArray(raw.editHistory) ? raw.editHistory : [];
      for (const rev of safeEditHistory) {
        try {
          const revDec = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
            conversationId: convId,
            contextId: raw.id,
            envelope: {
              senderDeviceId: rev.senderDeviceId,
              ciphertextB64: rev.ciphertextB64,
              ivB64: rev.ivB64,
              wrappedKeys: rev.wrappedKeys,
              senderSigB64: rev.senderSigB64,
              seqNum: rev.seqNum,
            },
            localDevice: ld,
            senderDevice: lookup.get(rev.senderDeviceId),
          });
          if (revDec.payload.text) {
            decryptedEdits.push({ text: revDec.payload.text, editedAt: rev.editedAt });
          }
        } catch {
          decryptedEdits.push({ text: '[Unable to decrypt prior revision]', editedAt: rev.editedAt });
        }
      }

      const decryptedReactions: Array<{ id: string; userId: string; emoji: string }> = [];
      const safeReactions = Array.isArray(raw.reactions) ? raw.reactions : [];
      for (const rx of safeReactions) {
        try {
          const rxDec = await decryptEnvelopeWithDevice<{ emoji: string }>({
            conversationId: convId,
            contextId: `react:${raw.id}:${rx.id}`,
            envelope: {
              senderDeviceId: rx.deviceId,
              ciphertextB64: rx.ciphertextB64,
              ivB64: rx.ivB64,
              wrappedKeys: rx.wrappedKeys,
              senderSigB64: rx.senderSigB64,
              seqNum: 0,
            },
            localDevice: ld,
            senderDevice: lookup.get(rx.deviceId),
          });
          if (rxDec.payload?.emoji) {
            decryptedReactions.push({ id: rx.id, userId: rx.userId, emoji: rxDec.payload.emoji });
          }
        } catch {
          // ignore unreadable reaction from unknown key
        }
      }

      return {
        raw,
        payload,
        decryptError,
        signatureVerified,
        decryptedEdits,
        decryptedReactions,
      };
    },
    []
  );

  const loadActiveConversationDetails = useCallback(
    async (convId: string) => {
      if (!user) return;
      const { localDevice: ld } = await ensureRegisteredLocalDevice(user.id);
      setLocalDevice(ld);

      const [keysRes, msgRes, locRes, verRes, handRes] = await Promise.all([
        apiRequest<{
          finderId: string;
          ownerId: string;
          finderDevices: UserDevicePublic[];
          ownerDevices: UserDevicePublic[];
        }>(`/api/connect/conversations/${convId}/keys`),
        apiRequest<{ messages: ConnectMessageRecord[] }>(
          `/api/connect/conversations/${convId}/messages`
        ),
        apiRequest<{ sessions: ConnectLocationSessionRecord[] }>(
          `/api/connect/conversations/${convId}/location`
        ),
        apiRequest<{ verifications: ConnectVerificationRecord[] }>(
          `/api/connect/conversations/${convId}/verifications`
        ),
        apiRequest<{ handovers: ConnectHandoverRecord[] }>(
          `/api/connect/conversations/${convId}/handovers`
        ),
      ]);

      const finderDevices = Array.isArray(keysRes?.finderDevices) ? keysRes.finderDevices : [];
      const ownerDevices = Array.isArray(keysRes?.ownerDevices) ? keysRes.ownerDevices : [];
      const mine = user.id === keysRes?.finderId ? finderDevices : ownerDevices;
      const other = user.id === keysRes?.finderId ? ownerDevices : finderDevices;
      setMyDevices(mine);
      setCounterpartyDevices(other);

      const lookup = new Map<string, UserDevicePublic>();
      for (const d of [...mine, ...other]) {
        if (d?.id) lookup.set(d.id, d);
      }

      const safeMessages = Array.isArray(msgRes?.messages) ? msgRes.messages : [];
      const decMsgs = await Promise.all(
        safeMessages.map((m) => decryptMessageRecord(m, convId, ld, lookup))
      );
      setMessages(decMsgs);

      const safeSessions = Array.isArray(locRes?.sessions) ? locRes.sessions : [];
      const decLocs: DecryptedLocationState[] = await Promise.all(
        safeSessions.map(async (s) => {
          try {
            const dec = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
              conversationId: convId,
              contextId: 'location',
              envelope: s.latestEnvelope,
              localDevice: ld,
              senderDevice: lookup.get(s.latestEnvelope.senderDeviceId),
            });
            return { session: s, location: dec.payload.location ?? null };
          } catch {
            return { session: s, location: null };
          }
        })
      );
      setLocationSessions(decLocs);

      const safeVerifications = Array.isArray(verRes?.verifications) ? verRes.verifications : [];
      const decVers: DecryptedVerificationItem[] = await Promise.all(
        safeVerifications.map(async (v) => {
          const item: DecryptedVerificationItem = { record: v };
          try {
            const q = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
              conversationId: convId,
              contextId: 'verification:question',
              envelope: v.questionEnvelope,
              localDevice: ld,
              senderDevice: lookup.get(v.questionEnvelope.senderDeviceId),
            });
            item.question = q.payload.verification;
          } catch {
            // ignore
          }
          if (v.evidenceEnvelope) {
            try {
              const ev = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
                conversationId: convId,
                contextId: 'verification:evidence',
                envelope: v.evidenceEnvelope,
                localDevice: ld,
                senderDevice: lookup.get(v.evidenceEnvelope.senderDeviceId),
              });
              item.evidence = ev.payload.verification;
            } catch {
              // ignore
            }
          }
          if (v.decisionEnvelope) {
            try {
              const dc = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
                conversationId: convId,
                contextId: 'verification:decision',
                envelope: v.decisionEnvelope,
                localDevice: ld,
                senderDevice: lookup.get(v.decisionEnvelope.senderDeviceId),
              });
              item.decision = dc.payload.verification;
            } catch {
              // ignore
            }
          }
          return item;
        })
      );
      setVerifications(decVers);

      const safeHandovers = Array.isArray(handRes?.handovers) ? handRes.handovers : [];
      const decHands: DecryptedHandoverItem[] = await Promise.all(
        safeHandovers.map(async (h) => {
          try {
            const p = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
              conversationId: convId,
              contextId: 'handover:proposal',
              envelope: h.proposalEnvelope,
              localDevice: ld,
              senderDevice: lookup.get(h.proposalEnvelope.senderDeviceId),
            });
            return { record: h, proposal: p.payload.handover };
          } catch {
            return { record: h };
          }
        })
      );
      setHandovers(decHands);
    },
    [user, decryptMessageRecord]
  );

  useEffect(() => {
    if (!selectedId) return;
    setCounterpartyTyping(false);
    setReplyTo(null);
    setEditingMsg(null);
    void loadActiveConversationDetails(selectedId);
  }, [selectedId, loadActiveConversationDetails]);

  // Real-time WebSocket listener with exponential backoff reconnect
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;
    let closed = false;
    let retryMs = 1000;
    let reconnectTimer: number | null = null;

    function connectWs() {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/connect`);
      wsRef.current = ws;

      ws.onopen = () => {
        retryMs = 1000;
        if (selectedId) {
          ws.send(JSON.stringify({ type: 'subscribe', conversationId: selectedId }));
        }
      };

      ws.onmessage = (evt) => {
        try {
          const event = JSON.parse(String(evt.data)) as Record<string, unknown>;
          const evType = String(event.type ?? '');

          if (evType === 'conversation:update' && event.conversation) {
            const updated = event.conversation as ConnectConversationView;
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === updated.id);
              const next = exists
                ? prev.map((c) => (c.id === updated.id ? updated : c))
                : [updated, ...prev];
              return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            });
            return;
          }

          if (evType === 'typing:update' && event.conversationId === selectedId) {
            if (event.userId !== user?.id) {
              setCounterpartyTyping(Boolean(event.isTyping));
              if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
              if (event.isTyping) {
                typingTimeoutRef.current = window.setTimeout(() => setCounterpartyTyping(false), 3500);
              }
            }
            return;
          }

          if (evType === 'receipt:update' && event.conversationId === selectedId) {
            const msgId = String(event.messageId);
            const uid = String(event.userId);
            setMessages((prev) =>
              prev.map((m) => {
                if (m.raw.id !== msgId) return m;
                const deliveredTo = m.raw.deliveredTo.includes(uid)
                  ? m.raw.deliveredTo
                  : [...m.raw.deliveredTo, uid];
                const readBy =
                  event.readAt && !m.raw.readBy.includes(uid)
                    ? [...m.raw.readBy, uid]
                    : m.raw.readBy;
                return { ...m, raw: { ...m.raw, deliveredTo, readBy } };
              })
            );
            return;
          }

          const convId = selectedId;
          if (!convId) return;

          if (evType === 'message:new' && event.conversationId === convId && event.message) {
            const rawMsg = event.message as ConnectMessageRecord;
            if (localDevice) {
              void decryptMessageRecord(rawMsg, convId, localDevice, deviceLookup).then((dec) => {
                setMessages((prev) => {
                  if (prev.some((p) => p.raw.id === dec.raw.id)) return prev;
                  return [...prev, dec];
                });
                if (rawMsg.senderId !== user?.id && rawMsg.messageKind !== 'system') {
                  ws.send(
                    JSON.stringify({
                      type: 'receipt:ack',
                      conversationId: convId,
                      messageId: rawMsg.id,
                      kind: 'read',
                    })
                  );
                }
              });
            }
            return;
          }

          if (evType === 'message:edit' && event.conversationId === convId && event.message) {
            const rawMsg = event.message as ConnectMessageRecord;
            if (localDevice) {
              void decryptMessageRecord(rawMsg, convId, localDevice, deviceLookup).then((dec) => {
                setMessages((prev) => prev.map((p) => (p.raw.id === dec.raw.id ? dec : p)));
              });
            }
            return;
          }

          if (evType === 'message:delete' && event.conversationId === convId) {
            const messageId = String(event.messageId);
            if (event.scope === 'sender') {
              setMessages((prev) => prev.filter((p) => p.raw.id !== messageId));
            } else if (event.message) {
              const rawMsg = event.message as ConnectMessageRecord;
              if (localDevice) {
                void decryptMessageRecord(rawMsg, convId, localDevice, deviceLookup).then((dec) => {
                  setMessages((prev) => prev.map((p) => (p.raw.id === dec.raw.id ? dec : p)));
                });
              }
            }
            return;
          }

          if (evType === 'message:reaction' && event.conversationId === convId && event.reactions) {
            const messageId = String(event.messageId);
            const reactions = event.reactions as ConnectMessageRecord['reactions'];
            setMessages((prev) =>
              prev.map((p) => {
                if (p.raw.id !== messageId) return p;
                const updatedRaw = { ...p.raw, reactions };
                if (localDevice) {
                  void decryptMessageRecord(updatedRaw, convId, localDevice, deviceLookup).then((dec) => {
                    setMessages((cur) => cur.map((c) => (c.raw.id === messageId ? dec : c)));
                  });
                }
                return { ...p, raw: updatedRaw };
              })
            );
            return;
          }

          if (
            evType === 'location:update' ||
            evType === 'location:stopped' ||
            evType === 'verification:update' ||
            evType === 'handover:update' ||
            evType === 'device:revoked'
          ) {
            void loadActiveConversationDetails(convId);
          }
        } catch {
          // ignore malformed ws frames
        }
      };

      ws.onclose = () => {
        if (closed) return;
        reconnectTimer = window.setTimeout(() => {
          retryMs = Math.min(15000, retryMs * 2);
          connectWs();
        }, retryMs);
      };
    }

    connectWs();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [user, selectedId, localDevice, deviceLookup, decryptMessageRecord, loadActiveConversationDetails]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, counterpartyTyping]);

  // Live location background encrypted broadcaster (ONLY while sender explicitly has an active live session!)
  const myActiveLiveSession = useMemo(
    () =>
      locationSessions.find(
        (s) => s.session.senderId === user?.id && s.session.mode === 'live' && s.session.status === 'active'
      ) ?? null,
    [locationSessions, user?.id]
  );

  useEffect(() => {
    if (!myActiveLiveSession || !activeConv || !localDevice || !user) return;
    const sessionId = myActiveLiveSession.session.id;
    const convId = activeConv.id;
    const expiresAt = myActiveLiveSession.session.expiresAt;

    const pushLiveCoords = (lat: number, lng: number) => {
      if (!isWithinIndia(lat, lng)) return;
      void (async () => {
        try {
          const seqNum = await incrementDeviceSeq(user.id);
          const payload: DecryptedConnectPayload = {
            v: 1,
            type: 'location',
            location: {
              mode: 'live',
              latitude: lat,
              longitude: lng,
              label: myActiveLiveSession.location?.label || 'Live GPS Position',
              durationMinutes: myActiveLiveSession.session.durationMinutes,
              expiresAt,
              updatedAt: new Date().toISOString(),
            },
          };
          const envelope = await encryptEnvelopeForDevices({
            conversationId: convId,
            contextId: 'location',
            senderDevice: localDevice,
            recipientDevices: activeRecipientDevices,
            payload,
            seqNum,
          });
          await apiRequest(`/api/connect/conversations/${convId}/location/${sessionId}`, {
            method: 'PATCH',
            body: JSON.stringify({ envelope }),
          });
        } catch {
          // ignore transient network update error
        }
      })();
    };

    let watchId: number | null = null;
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => pushLiveCoords(pos.coords.latitude, pos.coords.longitude),
        () => null,
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 10_000 }
      );
    }

    const expiryCheck = window.setInterval(() => {
      if (expiresAt && Date.now() >= new Date(expiresAt).getTime()) {
        void loadActiveConversationDetails(convId);
      }
    }, 15_000);

    return () => {
      if (watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      window.clearInterval(expiryCheck);
    };
  }, [
    myActiveLiveSession,
    activeConv,
    localDevice,
    user,
    activeRecipientDevices,
    loadActiveConversationDetails,
  ]);

  const emitTyping = (isTyping: boolean) => {
    if (!selectedId || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSentRef.current < 1500) return;
    lastTypingSentRef.current = now;
    wsRef.current.send(
      JSON.stringify({ type: 'typing', conversationId: selectedId, isTyping })
    );
  };

  const handleSendTextOrEdit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user || !activeConv || !localDevice) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    if (
      (Array.isArray(counterpartyDevices) ? counterpartyDevices : []).filter(
        (d) => Boolean(d) && !d.revokedAt
      ).length === 0
    ) {
      pushToast(
        'error',
        `${activeConv.counterparty.fullName} has not registered an active E2EE device key yet. They will automatically register when opening FINDIGO.`
      );
      return;
    }

    setSending(true);
    emitTyping(false);

    try {
      const seqNum = await incrementDeviceSeq(user.id);
      if (editingMsg) {
        const payload: DecryptedConnectPayload = {
          v: 1,
          type: 'text',
          text: trimmed,
        };
        const envelope = await encryptEnvelopeForDevices({
          conversationId: activeConv.id,
          contextId: editingMsg.raw.id,
          senderDevice: localDevice,
          recipientDevices: activeRecipientDevices,
          payload,
          seqNum,
        });
        await apiRequest(`/api/connect/conversations/${activeConv.id}/messages/${editingMsg.raw.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ envelope }),
        });
        setEditingMsg(null);
        setDraft('');
        await loadActiveConversationDetails(activeConv.id);
      } else {
        const msgId = globalThis.crypto.randomUUID();
        const payload: DecryptedConnectPayload = {
          v: 1,
          type: 'text',
          text: trimmed,
        };
        const envelope = await encryptEnvelopeForDevices({
          conversationId: activeConv.id,
          contextId: msgId,
          senderDevice: localDevice,
          recipientDevices: activeRecipientDevices,
          payload,
          seqNum,
        });
        await apiRequest(`/api/connect/conversations/${activeConv.id}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            messageId: msgId,
            messageKind: 'chat',
            envelope,
            replyToId: replyTo?.raw.id ?? null,
          }),
        });
        setDraft('');
        setReplyTo(null);
        await loadActiveConversationDetails(activeConv.id);
      }
      await loadConversations();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to encrypt and send message.');
    } finally {
      setSending(false);
    }
  };

  const handleUploadEncryptedAttachment = async (
    file: File,
    mediaClass: 'image' | 'video' | 'audio' | 'document',
    durationSec?: number
  ) => {
    if (!user || !activeConv || !localDevice) return;
    if (file.size > 14 * 1024 * 1024) {
      pushToast('error', 'Attachments must be under 14 MB.');
      return;
    }
    setSending(true);
    try {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      const { ciphertextB64, fileKeyB64, fileIvB64 } = await encryptAttachmentBytes(rawBytes);

      const uploadRes = await apiRequest<{ attachmentId: string }>('/api/connect/attachments', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConv.id,
          mediaClass,
          ciphertextB64,
        }),
      });

      const msgId = globalThis.crypto.randomUUID();
      const seqNum = await incrementDeviceSeq(user.id);
      const payload: DecryptedConnectPayload = {
        v: 1,
        type: 'attachment',
        text: mediaClass === 'audio' ? 'Encrypted voice message' : file.name,
        attachment: {
          attachmentId: uploadRes.attachmentId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          byteSize: file.size,
          mediaClass,
          fileKeyB64,
          fileIvB64,
          durationSec,
        },
      };
      const envelope = await encryptEnvelopeForDevices({
        conversationId: activeConv.id,
        contextId: msgId,
        senderDevice: localDevice,
        recipientDevices: activeRecipientDevices,
        payload,
        seqNum,
      });

      await apiRequest(`/api/connect/conversations/${activeConv.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          messageId: msgId,
          messageKind: 'chat',
          envelope,
          attachmentId: uploadRes.attachmentId,
          replyToId: replyTo?.raw.id ?? null,
        }),
      });
      setReplyTo(null);
      await loadActiveConversationDetails(activeConv.id);
      pushToast('success', `Encrypted ${mediaClass} sent.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to send encrypted attachment.');
    } finally {
      setSending(false);
    }
  };

  const startVoiceRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      pushToast('error', 'Microphone recording is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
      setRecordingSecs(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSecs((s) => s + 1);
      }, 1000);
    } catch {
      pushToast('error', 'Microphone permission was denied.');
    }
  };

  const stopAndSendVoiceRecording = async (cancelOnly = false) => {
    const rec = mediaRecorderRef.current;
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecording(false);
    if (!rec) return;

    await new Promise<void>((resolve) => {
      const prevOnStop = rec.onstop;
      rec.onstop = (ev) => {
        if (typeof prevOnStop === 'function') prevOnStop.call(rec, ev);
        resolve();
      };
      rec.stop();
    });

    if (cancelOnly || audioChunksRef.current.length === 0) {
      audioChunksRef.current = [];
      return;
    }

    const mimeType = rec.mimeType || 'audio/webm';
    const blob = new Blob(audioChunksRef.current, { type: mimeType });
    const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
    const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mimeType });
    await handleUploadEncryptedAttachment(file, 'audio', recordingSecs);
  };

  const handleReactMessage = async (msgId: string, emoji: string) => {
    if (!user || !activeConv || !localDevice) return;
    const reactionId = globalThis.crypto.randomUUID();
    try {
      const seqNum = await incrementDeviceSeq(user.id);
      const envelope = await encryptEnvelopeForDevices({
        conversationId: activeConv.id,
        contextId: `react:${msgId}:${reactionId}`,
        senderDevice: localDevice,
        recipientDevices: activeRecipientDevices,
        payload: { emoji },
        seqNum,
      });
      await apiRequest(`/api/connect/conversations/${activeConv.id}/messages/${msgId}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ reactionId, envelope }),
      });
      setOpenMenuMsgId(null);
      await loadActiveConversationDetails(activeConv.id);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to react.');
    }
  };

  const handleDeleteMessage = async (msgId: string, scope: 'sender' | 'everyone') => {
    if (!activeConv) return;
    try {
      await apiRequest(`/api/connect/conversations/${activeConv.id}/messages/${msgId}`, {
        method: 'DELETE',
        body: JSON.stringify({ scope }),
      });
      setOpenMenuMsgId(null);
      await loadActiveConversationDetails(activeConv.id);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to delete message.');
    }
  };

  const handleShareLocation = async (input: ConfirmedLocationShareInput) => {
    if (!user || !activeConv || !localDevice) return;
    const seqNum = await incrementDeviceSeq(user.id);
    const expiresAt =
      input.mode === 'live'
        ? new Date(Date.now() + input.durationMinutes * 60_000).toISOString()
        : null;
    const payload: DecryptedConnectPayload = {
      v: 1,
      type: 'location',
      location: {
        mode: input.mode,
        latitude: input.latitude,
        longitude: input.longitude,
        label: input.label,
        area: input.area,
        city: input.city,
        durationMinutes: input.durationMinutes,
        expiresAt,
        updatedAt: new Date().toISOString(),
      },
    };
    const envelope = await encryptEnvelopeForDevices({
      conversationId: activeConv.id,
      contextId: 'location',
      senderDevice: localDevice,
      recipientDevices: activeRecipientDevices,
      payload,
      seqNum,
    });
    await apiRequest(`/api/connect/conversations/${activeConv.id}/location`, {
      method: 'POST',
      body: JSON.stringify({
        mode: input.mode,
        durationMinutes: input.durationMinutes,
        envelope,
      }),
    });
    await loadActiveConversationDetails(activeConv.id);
    pushToast('success', input.mode === 'live' ? 'Encrypted live location started.' : 'Encrypted location snapshot sent.');
  };

  const handleStopLiveLocation = async (sessionId: string) => {
    if (!activeConv) return;
    try {
      await apiRequest(`/api/connect/conversations/${activeConv.id}/location/${sessionId}/stop`, {
        method: 'POST',
      });
      await loadActiveConversationDetails(activeConv.id);
      pushToast('info', 'Live location sharing stopped.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to stop live sharing.');
    }
  };

  const handleAskVerification = async (prompt: string, hint: string) => {
    if (!user || !activeConv || !localDevice) return;
    const seqNum = await incrementDeviceSeq(user.id);
    const payload: DecryptedConnectPayload = {
      v: 1,
      type: 'verification_question',
      verification: {
        verificationId: 'new',
        prompt,
        hint,
      },
    };
    const envelope = await encryptEnvelopeForDevices({
      conversationId: activeConv.id,
      contextId: 'verification:question',
      senderDevice: localDevice,
      recipientDevices: activeRecipientDevices,
      payload,
      seqNum,
    });
    await apiRequest(`/api/connect/conversations/${activeConv.id}/verifications/ask`, {
      method: 'POST',
      body: JSON.stringify({ envelope }),
    });
    await loadActiveConversationDetails(activeConv.id);
    await loadConversations();
    pushToast('success', 'Private verification question sent.');
  };

  const handleSubmitEvidence = async (
    verificationId: string,
    answerText: string,
    photoFile: File | null
  ) => {
    if (!user || !activeConv || !localDevice) return;
    let attMeta:
      | {
          attachmentId: string;
          fileKeyB64: string;
          fileIvB64: string;
          fileName: string;
          mimeType: string;
        }
      | undefined;

    if (photoFile) {
      const rawBytes = new Uint8Array(await photoFile.arrayBuffer());
      const { ciphertextB64, fileKeyB64, fileIvB64 } = await encryptAttachmentBytes(rawBytes);
      const up = await apiRequest<{ attachmentId: string }>('/api/connect/attachments', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConv.id,
          mediaClass: 'image',
          ciphertextB64,
        }),
      });
      attMeta = {
        attachmentId: up.attachmentId,
        fileKeyB64,
        fileIvB64,
        fileName: photoFile.name,
        mimeType: photoFile.type || 'image/jpeg',
      };
    }

    const seqNum = await incrementDeviceSeq(user.id);
    const payload: DecryptedConnectPayload = {
      v: 1,
      type: 'verification_evidence',
      verification: {
        verificationId,
        answerText,
        ...attMeta,
      },
    };
    const envelope = await encryptEnvelopeForDevices({
      conversationId: activeConv.id,
      contextId: 'verification:evidence',
      senderDevice: localDevice,
      recipientDevices: activeRecipientDevices,
      payload,
      seqNum,
    });
    await apiRequest(`/api/connect/conversations/${activeConv.id}/verifications/evidence`, {
      method: 'POST',
      body: JSON.stringify({ verificationId, envelope }),
    });
    await loadActiveConversationDetails(activeConv.id);
    await loadConversations();
    pushToast('success', 'Encrypted verification evidence submitted.');
  };

  const handleOwnerVerificationDecision = async (
    verificationId: string,
    decision: 'confirmed' | 'rejected',
    note: string
  ) => {
    if (!user || !activeConv || !localDevice) return;
    const seqNum = await incrementDeviceSeq(user.id);
    const payload: DecryptedConnectPayload = {
      v: 1,
      type: 'verification_decision',
      verification: {
        verificationId,
        decision,
        note,
      },
    };
    const envelope = await encryptEnvelopeForDevices({
      conversationId: activeConv.id,
      contextId: 'verification:decision',
      senderDevice: localDevice,
      recipientDevices: activeRecipientDevices,
      payload,
      seqNum,
    });
    await apiRequest(`/api/connect/conversations/${activeConv.id}/verifications/decide`, {
      method: 'POST',
      body: JSON.stringify({ verificationId, decision, envelope }),
    });
    await loadActiveConversationDetails(activeConv.id);
    await loadConversations();
    pushToast(
      decision === 'confirmed' ? 'success' : 'info',
      decision === 'confirmed'
        ? 'Ownership match confirmed. Coordinate safe handover whenever ready.'
        : 'Ownership claim marked rejected.'
    );
  };

  const handleProposeHandover = async (input: {
    locationLabel: string;
    area?: string;
    city?: string;
    latitude?: number | null;
    longitude?: number | null;
    proposedTime: string;
    note?: string;
  }) => {
    if (!user || !activeConv || !localDevice) return;
    const seqNum = await incrementDeviceSeq(user.id);
    const payload: DecryptedConnectPayload = {
      v: 1,
      type: 'handover_proposal',
      handover: {
        handoverId: 'new',
        ...input,
      },
    };
    const envelope = await encryptEnvelopeForDevices({
      conversationId: activeConv.id,
      contextId: 'handover:proposal',
      senderDevice: localDevice,
      recipientDevices: activeRecipientDevices,
      payload,
      seqNum,
    });
    await apiRequest(`/api/connect/conversations/${activeConv.id}/handovers/propose`, {
      method: 'POST',
      body: JSON.stringify({ envelope }),
    });
    await loadActiveConversationDetails(activeConv.id);
    await loadConversations();
    pushToast('success', 'Encrypted safe handover proposal sent.');
  };

  const handleHandoverAction = async (
    handoverId: string,
    action: 'accept' | 'decline' | 'mark_handed_over' | 'owner_confirm_receipt'
  ) => {
    if (!activeConv) return;
    try {
      const res = await apiRequest<{ conversation: ConnectConversationView }>(
        `/api/connect/conversations/${activeConv.id}/handovers/${handoverId}/action`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      await loadActiveConversationDetails(activeConv.id);
      if (action === 'owner_confirm_receipt') {
        pushToast('success', 'Receipt confirmed! Your lost item has been marked FOUND and removed from public Explore.');
      } else {
        pushToast('success', 'Handover status updated.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to update handover.');
    }
  };

  const handleConversationControl = async (
    endpoint: 'accept' | 'decline' | 'close'
  ) => {
    if (!activeConv) return;
    try {
      const res = await apiRequest<{ conversation: ConnectConversationView }>(
        `/api/connect/conversations/${activeConv.id}/${endpoint}`,
        { method: 'POST' }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      await loadActiveConversationDetails(activeConv.id);
      pushToast('info', `Conversation updated (${endpoint}).`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to update conversation.');
    }
  };

  const filteredMessages = useMemo(() => {
    const q = searchLocal.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => {
      const txt = [
        m.payload?.text,
        m.payload?.attachment?.fileName,
        m.payload?.location?.label,
        m.payload?.verification?.prompt,
        m.payload?.verification?.answerText,
        m.payload?.handover?.locationLabel,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return txt.includes(q);
    });
  }, [messages, searchLocal]);

  const activeLiveLocations = useMemo(
    () => locationSessions.filter((l) => l.session.mode === 'live' && l.session.status === 'active'),
    [locationSessions]
  );

  if (loadingConvs) {
    return (
      <div className="rounded-2xl border border-[#C5CDD1] bg-white p-8 text-sm text-[#64717D]">
        Initializing FINDIGO CONNECT encryption keys and private channels...
      </div>
    );
  }

  if (conversations.length === 0) {
    return (
      <EmptyState
        icon={Lock}
        title="No FINDIGO CONNECT encrypted conversations yet"
        description='Click "I Found This Item" on any active lost report in Explore or AI Matches to start an end-to-end encrypted recovery chat with its owner.'
      />
    );
  }

  const chatDisabled =
    !activeConv || ['declined', 'closed', 'blocked'].includes(activeConv.status);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[600px]">
      {/* Left Conversation List */}
      <aside className="lg:col-span-4 rounded-2xl border border-[#C5CDD1] bg-white overflow-hidden flex flex-col max-h-[680px] shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
        <div className="px-4 py-3 border-b border-[#C5CDD1] bg-[#1A2D42] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-[#86C9B6]" />
            <span className="font-display text-xs font-bold tracking-wide uppercase">
              Encrypted Threads ({conversations.length})
            </span>
          </div>
          <span className="text-[10px] font-num text-[#C0C8CA]">E2EE Active</span>
        </div>

        <div className="divide-y divide-[#D4D8DD] overflow-y-auto flex-1">
          {conversations.map((conv) => {
            const selected = conv.id === selectedId;
            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => setSelectedId(conv.id)}
                className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#2E4156] text-white'
                    : 'hover:bg-[#D4D8DD]/40 text-[#263442]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <ItemImage
                    src={conv.item.imageUrl}
                    alt={conv.item.itemName}
                    category={conv.item.category}
                    className="w-12 h-12 rounded-xl shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`font-num font-semibold ${
                          selected ? 'text-[#86C9B6]' : 'text-[#2E4156]'
                        }`}
                      >
                        {conv.item.referenceCode}
                      </span>
                      {conv.unreadCount > 0 && (
                        <span
                          className={`font-num text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            selected ? 'bg-white text-[#1A2D42]' : 'bg-[#1A2D42] text-white'
                          }`}
                        >
                          {conv.unreadCount} new
                        </span>
                      )}
                    </div>
                    <p
                      className={`mt-0.5 text-sm font-display font-bold truncate ${
                        selected ? 'text-white' : 'text-[#1A2D42]'
                      }`}
                    >
                      {conv.item.itemName}
                    </p>
                    <p
                      className={`text-xs truncate ${
                        selected ? 'text-[#D4D8DD]' : 'text-[#64717D]'
                      }`}
                    >
                      {conv.counterparty.fullName} ({conv.counterparty.roleInChat})
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                      <span
                        className={`uppercase font-semibold ${
                          selected ? 'text-[#C0C8CA]' : 'text-[#64717D]'
                        }`}
                      >
                        {conv.status.replace('_', ' ')}
                      </span>
                      <span className="font-num opacity-75">
                        {new Date(conv.updatedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Active Chat Column */}
      <section className="lg:col-span-8 rounded-2xl border border-[#C5CDD1] bg-white flex flex-col overflow-hidden max-h-[680px] shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
        {activeConv && (
          <>
            {/* Top Associated Lost Item + Security Header */}
            <header className="px-4 py-3 border-b border-[#3B4D60] bg-[#1A2D42] text-white space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <ItemImage
                    src={activeConv.item.imageUrl}
                    alt={activeConv.item.itemName}
                    category={activeConv.item.category}
                    className="w-11 h-11 rounded-xl shrink-0 border border-[#3B4D60]"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-display text-sm font-bold text-white truncate">
                        {activeConv.item.itemName}
                      </h2>
                      <span className="font-num text-[11px] text-[#86C9B6] font-semibold">
                        {activeConv.item.referenceCode}
                      </span>
                    </div>
                    <p className="text-xs text-[#C0C8CA] truncate">
                      Chatting with <strong className="text-white">{activeConv.counterparty.fullName}</strong> (
                      {activeConv.counterparty.roleInChat}) · Lost near {activeConv.item.generalLocation}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setShowSecurityModal(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2E4156] border border-[#3B4D60] text-[11px] font-semibold text-[#86C9B6] hover:bg-[#3B4D60] cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>E2EE &amp; Safety</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setActivePanel((p) => (p === 'verification' ? 'none' : 'verification'))
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      activePanel === 'verification'
                        ? 'bg-white text-[#1A2D42] border-white'
                        : 'bg-[#2E4156] text-white border-[#3B4D60] hover:bg-[#3B4D60]'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Verify</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePanel((p) => (p === 'handover' ? 'none' : 'handover'))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      activePanel === 'handover'
                        ? 'bg-white text-[#1A2D42] border-white'
                        : 'bg-[#2E4156] text-white border-[#3B4D60] hover:bg-[#3B4D60]'
                    }`}
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    <span>Handover</span>
                  </button>

                  {!['closed', 'recovered', 'declined'].includes(activeConv.status) && (
                    <button
                      type="button"
                      onClick={() => void handleConversationControl('close')}
                      className="px-2.5 py-1.5 rounded-lg border border-[#3B4D60] text-[11px] font-medium text-[#D4D8DD] hover:bg-[#3B4D60] cursor-pointer"
                    >
                      End Chat
                    </button>
                  )}
                </div>
              </div>

              {/* Client-side Encrypted Search Bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#C0C8CA] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchLocal}
                  onChange={(e) => setSearchLocal(e.target.value)}
                  placeholder="Search decrypted messages locally on your device (never sent to server)..."
                  aria-label="Search decrypted messages locally"
                  className="w-full rounded-lg bg-[#2E4156] border border-[#3B4D60] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-[#AAB7B7] focus:outline-none focus:border-[#86C9B6]"
                />
              </div>
            </header>

            {/* Owner Pending Consent Bar */}
            {activeConv.myRole === 'owner' && activeConv.status === 'pending_owner' && (
              <div className="px-4 py-2.5 bg-[#638AAE]/15 border-b border-[#638AAE]/40 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                <span className="font-medium text-[#1A2D42]">
                  {activeConv.counterparty.fullName} initiated this recovery thread. Accept to continue or decline/report if suspicious.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConversationControl('accept')}
                    className="px-3 py-1 rounded-lg bg-[#1A2D42] text-white font-semibold hover:bg-[#2E4156] cursor-pointer"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConversationControl('decline')}
                    className="px-3 py-1 rounded-lg border border-[#C86D72] text-[#8B353B] font-semibold hover:bg-[#C86D72]/10 cursor-pointer"
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSecurityModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#C5CDD1] bg-white text-[#263442] font-medium cursor-pointer"
                  >
                    <Flag className="w-3 h-3" />
                    <span>Report</span>
                  </button>
                </div>
              </div>
            )}

            {/* Active Live Location Sharing Banner */}
            {activeLiveLocations.length > 0 && (
              <div className="px-4 py-2.5 bg-[#438C78]/12 border-b border-[#438C78]/35 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                {activeLiveLocations.map(({ session, location }) => (
                  <div key={session.id} className="flex items-center justify-between gap-3 w-full">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-[#438C78] animate-pulse shrink-0" />
                      <span className="font-semibold text-[#1A2D42] truncate">
                        Live Location Active ({session.senderName}): {location?.label || 'Encrypted GPS'}
                      </span>
                      {session.expiresAt && (
                        <span className="font-num text-[11px] text-[#296354] shrink-0 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Until {new Date(session.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    {session.senderId === user?.id && (
                      <button
                        type="button"
                        onClick={() => void handleStopLiveLocation(session.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#8B353B] text-white text-[11px] font-semibold hover:bg-[#70282D] shrink-0 cursor-pointer"
                      >
                        Stop Sharing Now
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Verification or Handover Expandable Panel */}
            {activePanel === 'verification' && (
              <ConnectVerificationPanel
                conversation={activeConv}
                verifications={verifications}
                onAskQuestion={handleAskVerification}
                onSubmitEvidence={handleSubmitEvidence}
                onOwnerDecision={handleOwnerVerificationDecision}
              />
            )}

            {activePanel === 'handover' && (
              <ConnectHandoverPanel
                conversation={activeConv}
                handovers={handovers}
                onProposeHandover={handleProposeHandover}
                onHandoverAction={handleHandoverAction}
              />
            )}

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-[#D4D8DD]/35">
              {filteredMessages.map((msg) => {
                const { raw, payload, decryptError, signatureVerified, decryptedEdits, decryptedReactions } = msg;

                if (raw.messageKind === 'system') {
                  const sysCopy: Record<string, string> = {
                    conversation_initiated: 'End-to-end encrypted recovery conversation created. Keys verified on device.',
                    owner_accepted: 'Owner accepted the recovery conversation.',
                    owner_declined: 'Owner declined this recovery conversation.',
                    conversation_closed: 'Recovery conversation closed. Active live locations stopped.',
                    user_blocked: 'Participant blocked. Messaging and location sharing disabled.',
                    recovery_confirmed: 'Owner confirmed receipt! Lost item marked FOUND and removed from public Explore.',
                  };
                  return (
                    <div key={raw.id} className="flex justify-center">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/85 border border-[#C5CDD1] text-[11px] font-medium text-[#2E4156]">
                        <Lock className="w-3 h-3 text-[#438C78]" />
                        <span>{sysCopy[raw.systemEvent ?? ''] ?? 'Encrypted thread event'}</span>
                      </span>
                    </div>
                  );
                }

                const mine = raw.senderId === user?.id;
                const quoted = raw.replyToId
                  ? messages.find((m) => m.raw.id === raw.replyToId)
                  : null;
                const isDeletedAll = raw.deletedScope === 'everyone';

                const matchedLocSession = raw.locationSessionId
                  ? locationSessions.find((ls) => ls.session.id === raw.locationSessionId)
                  : null;
                const effectiveLoc = matchedLocSession?.location ?? payload?.location ?? null;

                return (
                  <div
                    key={raw.id}
                    className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-[#64717D] mb-1">
                      <span className="font-semibold text-[#263442]">{raw.senderName}</span>
                      <span className="font-num">
                        {new Date(raw.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {raw.editedAt && !isDeletedAll && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHistoryId((id) => (id === raw.id ? null : raw.id))
                          }
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2E4156] hover:underline cursor-pointer"
                        >
                          <History className="w-3 h-3" />
                          <span>Edited</span>
                        </button>
                      )}
                      {signatureVerified && !isDeletedAll && (
                        <span title="Ed25519 signature & AES-GCM authenticated">
                          <Lock className="w-3 h-3 text-[#438C78]" />
                        </span>
                      )}
                    </div>

                    <div className="relative group max-w-[85%] sm:max-w-[78%]">
                      <div
                        className={`rounded-2xl px-4 py-2.5 text-sm shadow-xs ${
                          isDeletedAll
                            ? 'bg-white/70 border border-[#C5CDD1] text-[#64717D] italic'
                            : mine
                              ? 'bg-[#1A2D42] text-white'
                              : 'bg-white border border-[#C5CDD1] text-[#263442]'
                        }`}
                      >
                        {quoted && !isDeletedAll && (
                          <div
                            className={`mb-2 rounded-lg px-2.5 py-1.5 text-[11px] border-l-2 ${
                              mine
                                ? 'bg-[#2E4156] border-[#86C9B6] text-[#D4D8DD]'
                                : 'bg-[#D4D8DD]/40 border-[#1A2D42] text-[#64717D]'
                            }`}
                          >
                            <span className="font-semibold block">{quoted.raw.senderName}</span>
                            <span className="line-clamp-1">
                              {quoted.payload?.text || '[Encrypted message]'}
                            </span>
                          </div>
                        )}

                        {isDeletedAll ? (
                          <span>This message was deleted by its sender.</span>
                        ) : decryptError ? (
                          <div className="flex items-start gap-2 text-xs text-[#E8A5A8]">
                            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{decryptError}</span>
                          </div>
                        ) : (
                          <>
                            {payload?.type === 'verification_question' && payload.verification && (
                              <div className="space-y-1">
                                <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#638AAE]/25">
                                  Verification Question
                                </span>
                                <p className="font-semibold">{payload.verification.prompt}</p>
                              </div>
                            )}

                            {payload?.type === 'verification_evidence' && payload.verification && (
                              <div className="space-y-1.5">
                                <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#438C78]/25">
                                  Verification Evidence
                                </span>
                                <p>{payload.verification.answerText}</p>
                                {payload.verification.attachmentId &&
                                  payload.verification.fileKeyB64 &&
                                  payload.verification.fileIvB64 && (
                                    <EncryptedMediaViewer
                                      attachment={{
                                        attachmentId: payload.verification.attachmentId,
                                        fileName: payload.verification.fileName || 'proof.jpg',
                                        mimeType: payload.verification.mimeType || 'image/jpeg',
                                        byteSize: 0,
                                        mediaClass: 'image',
                                        fileKeyB64: payload.verification.fileKeyB64,
                                        fileIvB64: payload.verification.fileIvB64,
                                      }}
                                    />
                                  )}
                              </div>
                            )}

                            {payload?.type === 'verification_decision' && payload.verification && (
                              <div className="space-y-1">
                                <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/15">
                                  Owner Verification:{' '}
                                  {payload.verification.decision === 'confirmed'
                                    ? 'Confirmed'
                                    : 'Rejected'}
                                </span>
                                {payload.verification.note && <p>{payload.verification.note}</p>}
                              </div>
                            )}

                            {payload?.type === 'handover_proposal' && payload.handover && (
                              <div className="space-y-1.5">
                                <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#638AAE]/25">
                                  Public Handover Proposal
                                </span>
                                <p className="font-semibold">{payload.handover.locationLabel}</p>
                                <p className="text-xs opacity-85 font-num">
                                  {new Date(payload.handover.proposedTime).toLocaleString()}
                                </p>
                                {payload.handover.note && (
                                  <p className="text-xs opacity-90">{payload.handover.note}</p>
                                )}
                              </div>
                            )}

                            {effectiveLoc && (
                              <div className="space-y-2 min-w-[230px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider">
                                    <MapPin className="w-3.5 h-3.5" />
                                    {effectiveLoc.mode === 'live'
                                      ? matchedLocSession?.session.status === 'active'
                                        ? 'Live Location (Active)'
                                        : `Live Location (${matchedLocSession?.session.status ?? 'ended'})`
                                      : 'Location Snapshot'}
                                  </span>
                                </div>
                                <p className="text-xs font-semibold">{effectiveLoc.label}</p>
                                <IndiaMiniMapPreview
                                  latitude={effectiveLoc.latitude}
                                  longitude={effectiveLoc.longitude}
                                  label={effectiveLoc.label}
                                  heightClass="h-32"
                                />
                              </div>
                            )}

                            {payload?.type === 'attachment' && payload.attachment && (
                              <EncryptedMediaViewer attachment={payload.attachment} />
                            )}

                            {(payload?.type === 'text' || (!payload?.type && payload?.text)) && (
                              <p className="whitespace-pre-wrap break-words leading-relaxed">
                                {payload?.text}
                              </p>
                            )}
                          </>
                        )}

                        {expandedHistoryId === raw.id && decryptedEdits.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-current/15 text-[11px] space-y-1 opacity-85">
                            <p className="font-semibold">Previous encrypted versions:</p>
                            {decryptedEdits.map((ed, idx) => (
                              <div key={idx} className="flex items-center justify-between gap-2">
                                <span className="italic">&ldquo;{ed.text}&rdquo;</span>
                                <span className="font-num text-[10px]">
                                  {new Date(ed.editedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Encrypted Reactions Display */}
                      {decryptedReactions.length > 0 && (
                        <div className={`mt-1 flex flex-wrap gap-1 ${mine ? 'justify-end' : 'justify-start'}`}>
                          {decryptedReactions.map((rx) => (
                            <span
                              key={rx.id}
                              className="inline-flex items-center px-2 py-0.5 rounded-full bg-white border border-[#C5CDD1] text-xs shadow-2xs"
                            >
                              {rx.emoji}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Message Action Menu Toggle */}
                      {!isDeletedAll && !chatDisabled && (
                        <div
                          className={`mt-1 flex items-center gap-1.5 text-[11px] text-[#64717D] ${
                            mine ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setReplyTo(msg)}
                            className="hover:text-[#1A2D42] inline-flex items-center gap-0.5 cursor-pointer"
                            title="Reply"
                          >
                            <Reply className="w-3 h-3" />
                            <span>Reply</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuMsgId((id) => (id === raw.id ? null : raw.id))
                            }
                            className="hover:text-[#1A2D42] inline-flex items-center gap-0.5 cursor-pointer"
                            title="More actions"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>

                          {mine && (
                            <span className="inline-flex items-center gap-0.5 font-num text-[10px]">
                              {raw.readBy.some((id) => id !== user?.id) ? (
                                <>
                                  <CheckCheck className="w-3.5 h-3.5 text-[#438C78]" />
                                  <span>Read</span>
                                </>
                              ) : raw.deliveredTo.length > 0 ? (
                                <>
                                  <CheckCheck className="w-3.5 h-3.5 text-[#64717D]" />
                                  <span>Delivered</span>
                                </>
                              ) : (
                                <>
                                  <Check className="w-3 h-3 text-[#87929B]" />
                                  <span>Sent</span>
                                </>
                              )}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Popover Menu */}
                      {openMenuMsgId === raw.id && (
                        <div
                          className={`mt-1.5 rounded-xl border border-[#C5CDD1] bg-white shadow-lg p-2 space-y-1.5 z-20 ${
                            mine ? 'ml-auto' : 'mr-auto'
                          } w-56`}
                        >
                          <div className="flex items-center justify-between px-1 pb-1 border-b border-[#D4D8DD]">
                            {QUICK_EMOJIS.slice(0, 6).map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => void handleReactMessage(raw.id, em)}
                                className="text-sm hover:scale-125 transition-transform cursor-pointer"
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                          {mine && payload?.type === 'text' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsg(msg);
                                setDraft(payload.text ?? '');
                                setOpenMenuMsgId(null);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[#263442] hover:bg-[#D4D8DD]/40 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit Message</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteMessage(raw.id, 'sender')}
                            className="w-full flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[#263442] hover:bg-[#D4D8DD]/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete for Me</span>
                          </button>
                          {mine && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(raw.id, 'everyone')}
                              className="w-full flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[#8B353B] hover:bg-[#C86D72]/15 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete for Everyone</span>
                            </button>
                          )}
                          {payload?.text && (
                            <button
                              type="button"
                              onClick={() => {
                                setAiConsentMsg(payload.text ?? null);
                                setOpenMenuMsgId(null);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[#1A2D42] font-semibold hover:bg-[#638AAE]/15 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-[#2E4156]" />
                              <span>Ask AI about this message</span>
                            </button>
                          )}
                          {!mine && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuMsgId(null);
                                setShowSecurityModal(true);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[#8B353B] hover:bg-[#C86D72]/15 cursor-pointer"
                            >
                              <Flag className="w-3.5 h-3.5" />
                              <span>Report / Block User</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {counterpartyTyping && (
                <div className="flex items-center gap-2 text-xs text-[#64717D] italic">
                  <span>{activeConv.counterparty.fullName} is typing...</span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Reply / Edit Context Strip */}
            {(replyTo || editingMsg) && (
              <div className="px-4 py-2 bg-[#D4D8DD]/55 border-t border-[#C5CDD1] flex items-center justify-between gap-2 text-xs shrink-0">
                <div className="min-w-0">
                  <span className="font-semibold text-[#1A2D42]">
                    {editingMsg
                      ? 'Editing encrypted message:'
                      : `Replying to ${replyTo?.raw.senderName}:`}
                  </span>{' '}
                  <span className="text-[#64717D] truncate">
                    {editingMsg?.payload?.text || replyTo?.payload?.text || '[Attachment]'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    if (editingMsg) setDraft('');
                  }}
                  className="p-1 rounded hover:bg-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Blocked / Closed Banner or Encrypted Composer */}
            {chatDisabled ? (
              <div className="px-4 py-3 border-t border-[#C5CDD1] bg-[#D4D8DD]/40 text-xs text-[#64717D] flex items-center justify-between gap-2 shrink-0">
                <span>
                  This conversation is <strong>{activeConv.status.replace('_', ' ')}</strong>.
                  {activeConv.status === 'blocked' && activeConv.blockedBy === user?.id
                    ? ' You blocked this user.'
                    : ''}
                </span>
                {activeConv.status === 'blocked' && activeConv.blockedBy === user?.id && (
                  <button
                    type="button"
                    onClick={() => setShowSecurityModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#C5CDD1] bg-white text-[#1A2D42] font-semibold cursor-pointer"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Manage Block</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="relative p-3 border-t border-[#C5CDD1] bg-white shrink-0">
                {showEmojiPicker && (
                  <div className="absolute bottom-full left-3 mb-2 rounded-2xl border border-[#C5CDD1] bg-white shadow-xl p-2.5 grid grid-cols-8 gap-1.5 z-20">
                    {COMPOSER_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          setDraft((d) => `${d}${em}`);
                          setShowEmojiPicker(false);
                        }}
                        className="text-lg hover:scale-125 transition-transform cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                {showAttachMenu && (
                  <div className="absolute bottom-full left-12 mb-2 rounded-2xl border border-[#C5CDD1] bg-white shadow-xl p-2 space-y-1 z-20 w-52">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingMediaClass('image');
                        setShowAttachMenu(false);
                        fileInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD]/45 cursor-pointer"
                    >
                      <ImageIcon className="w-4 h-4 text-[#2E4156]" />
                      <span>Encrypted Photo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingMediaClass('video');
                        setShowAttachMenu(false);
                        fileInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD]/45 cursor-pointer"
                    >
                      <Video className="w-4 h-4 text-[#2E4156]" />
                      <span>Encrypted Video</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingMediaClass('document');
                        setShowAttachMenu(false);
                        fileInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD]/45 cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-[#2E4156]" />
                      <span>Encrypted Safe Document</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAttachMenu(false);
                        setShowLocationModal(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD]/45 cursor-pointer"
                    >
                      <Navigation className="w-4 h-4 text-[#438C78]" />
                      <span>Share Location (Consent)</span>
                    </button>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept={
                    pendingMediaClass === 'image'
                      ? 'image/jpeg,image/png,image/webp'
                      : pendingMediaClass === 'video'
                        ? 'video/mp4,video/webm'
                        : '.pdf,.txt,.doc,.docx'
                  }
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void handleUploadEncryptedAttachment(f, pendingMediaClass);
                  }}
                />

                {recording ? (
                  <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#8B353B]/10 border border-[#C86D72]/40">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#8B353B]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#8B353B] animate-pulse" />
                      <span>Recording encrypted voice note... {recordingSecs}s</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void stopAndSendVoiceRecording(true)}
                        className="px-3 py-1.5 rounded-lg border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void stopAndSendVoiceRecording(false)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        <span>Encrypt &amp; Send</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSendTextOrEdit} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowEmojiPicker((v) => !v);
                        setShowAttachMenu(false);
                      }}
                      aria-label="Emoji picker"
                      className="p-2 rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/40 text-[#2E4156] hover:bg-[#D4D8DD] cursor-pointer"
                    >
                      <Smile className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAttachMenu((v) => !v);
                        setShowEmojiPicker(false);
                      }}
                      aria-label="Attach encrypted file or location"
                      className="p-2 rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/40 text-[#2E4156] hover:bg-[#D4D8DD] cursor-pointer"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void startVoiceRecording()}
                      aria-label="Record encrypted voice message"
                      className="p-2 rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/40 text-[#2E4156] hover:bg-[#D4D8DD] cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        emitTyping(e.target.value.trim().length > 0);
                      }}
                      placeholder={
                        editingMsg
                          ? 'Update your encrypted message...'
                          : 'Write an end-to-end encrypted message...'
                      }
                      aria-label="Encrypted message input"
                      className="glass-input flex-1 px-3.5 py-2 text-sm"
                    />

                    <button
                      type="submit"
                      disabled={sending || !draft.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span className="hidden sm:inline">{editingMsg ? 'Save' : 'Send'}</span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {showSecurityModal && activeConv && localDevice && (
        <ConnectSecurityModal
          conversation={activeConv}
          myDevices={myDevices}
          counterpartyDevices={counterpartyDevices}
          localDeviceId={localDevice.deviceId}
          onRefreshKeys={() => loadActiveConversationDetails(activeConv.id)}
          onConversationUpdated={(updated) =>
            setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
          }
          onClose={() => setShowSecurityModal(false)}
        />
      )}

      {showLocationModal && (
        <ConnectLocationModal
          onConfirmShare={handleShareLocation}
          onClose={() => setShowLocationModal(false)}
        />
      )}

      {/* Explicit User Consent Modal for Sharing Single Decrypted Message with AI Assistant */}
      {aiConsentMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/70 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#1A2D42]">
              <Sparkles className="w-4 h-4 text-[#2E4156]" />
              <span>Explicit Consent: Share Single Message with AI?</span>
            </div>
            <p className="text-xs text-[#64717D] leading-relaxed">
              Your FINDIGO CONNECT chat is end-to-end encrypted and hidden from the AI Assistant. If you confirm below, <strong>only this single selected message</strong> will be sent to the FINDIGO AI Assistant for safety/recovery guidance.
            </p>
            <div className="rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-3 text-xs text-[#263442] italic">
              &ldquo;{aiConsentMsg}&rdquo;
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAiConsentMsg(null)}
                className="px-3.5 py-2 rounded-lg bg-[#D4D8DD] text-xs font-semibold text-[#263442] cursor-pointer"
              >
                Keep Encrypted
              </button>
              <button
                type="button"
                onClick={() => {
                  const textToShare = aiConsentMsg;
                  setAiConsentMsg(null);
                  window.dispatchEvent(
                    new CustomEvent('findigo:ask-ai-about-message', {
                      detail: {
                        messageText: textToShare,
                        itemName: activeConv?.item.itemName ?? 'Lost Item',
                      },
                    })
                  );
                }}
                className="px-3.5 py-2 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] cursor-pointer"
              >
                Confirm &amp; Ask AI
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
