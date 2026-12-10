import React, { useState } from 'react';
import { Lock, Send, ShieldCheck, X } from 'lucide-react';
import type {
  ConnectConversationView,
  DecryptedConnectPayload,
  ItemReport,
  UserDevicePublic,
} from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { ensureRegisteredLocalDevice, incrementDeviceSeq } from '../../lib/crypto/deviceStore.ts';
import { encryptEnvelopeForDevices } from '../../lib/crypto/e2ee.ts';
import { ItemImage } from '../ui/ItemImage.tsx';

export const SUGGESTED_FINDER_MESSAGE =
  "Hi! I believe I found your lost item. I'd like to help you recover it. Can we verify a few details?";

interface FoundItemContactModalProps {
  item: ItemReport;
  onClose: () => void;
  onOpenedConversation: (conversationId: string, pendingDraft?: string) => void;
}

export function FoundItemContactModal({
  item,
  onClose,
  onOpenedConversation,
}: FoundItemContactModalProps) {
  const { user, pushToast } = useAuth();
  const [messageText, setMessageText] = useState(SUGGESTED_FINDER_MESSAGE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSubmitting(true);
    setError(null);

    try {
      const { localDevice, devices: myDevices } = await ensureRegisteredLocalDevice(user.id);
      const keyRes = await apiRequest<{
        ownerId: string;
        ownerDevices: UserDevicePublic[];
        myDevices: UserDevicePublic[];
      }>(`/api/connect/items/${item.id}/recipient-keys`);

      const trimmed = messageText.trim();
      const allRecipientDevices = [...keyRes.ownerDevices, ...myDevices];

      let initialEnvelope = undefined;
      let pendingDraft: string | undefined = undefined;

      if (trimmed && keyRes.ownerDevices.length > 0) {
        const seqNum = await incrementDeviceSeq(user.id);
        const payload: DecryptedConnectPayload = {
          v: 1,
          type: 'text',
          text: trimmed,
        };
        initialEnvelope = await encryptEnvelopeForDevices({
          conversationId: `init:${item.id}:${user.id}`,
          contextId: 'initial',
          senderDevice: localDevice,
          recipientDevices:
            allRecipientDevices.length > 0 ? allRecipientDevices : [
              ...keyRes.ownerDevices,
              ...myDevices,
            ],
          payload,
          seqNum,
        });
      } else if (trimmed) {
        pendingDraft = trimmed;
      }

      // Note: When initiating a new conversation, we encrypt with the server-assigned conversationId
      // after creation if ownerDevices exist, OR send initialEnvelope? Wait: AAD binds conversationId!
      // Let's handle exact conversationId AAD cleanly: initiate first, then send encrypted message with exact conversationId!
      void initialEnvelope;
      const initRes = await apiRequest<{
        conversation: ConnectConversationView;
        created: boolean;
      }>('/api/connect/conversations/initiate', {
        method: 'POST',
        body: JSON.stringify({ itemId: item.id }),
      });

      const convId = initRes.conversation.id;

      if (trimmed && keyRes.ownerDevices.length > 0) {
        const seqNum = await incrementDeviceSeq(user.id);
        const msgId = globalThis.crypto.randomUUID();
        const payload: DecryptedConnectPayload = {
          v: 1,
          type: 'text',
          text: trimmed,
        };
        const envelope = await encryptEnvelopeForDevices({
          conversationId: convId,
          contextId: msgId,
          senderDevice: localDevice,
          recipientDevices: [
            ...keyRes.ownerDevices,
            ...myDevices.filter((d) => !d.revokedAt),
          ],
          payload,
          seqNum,
        });

        await apiRequest(`/api/connect/conversations/${convId}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            messageId: msgId,
            messageKind: 'chat',
            envelope,
          }),
        });
      }

      pushToast(
        'success',
        initRes.created
          ? 'Encrypted recovery conversation started with the owner.'
          : 'Opened your existing recovery conversation with the owner.'
      );
      onOpenedConversation(convId, pendingDraft);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start recovery conversation.';
      setError(msg);
      pushToast('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="found-contact-title"
    >
      <div className="w-full max-w-lg rounded-[20px] border border-[#C5CDD1] bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#1A2D42] text-white flex items-center justify-between border-b border-[#3B4D60]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Lock className="w-4 h-4 text-[#86C9B6] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="found-contact-title" className="font-display text-sm font-bold truncate">
                FINDIGO CONNECT · Contact Item Owner
              </h2>
              <p className="text-[11px] text-[#C0C8CA] truncate">
                End-to-end encrypted private recovery thread
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close contact dialog"
            className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Associated Lost Item Summary Card */}
          <div className="flex items-center gap-3.5 p-3 rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/35">
            <ItemImage
              src={item.imageUrls[0]}
              alt={item.itemName}
              category={item.category}
              className="w-16 h-16 rounded-xl shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="font-num text-[11px] font-semibold text-[#2E4156]">
                {item.referenceCode} · {item.category}
              </p>
              <p className="font-display text-sm font-bold text-[#1A2D42] truncate">
                {item.itemName}
              </p>
              <p className="text-xs text-[#64717D] truncate">{item.generalLocation}</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#3B4D60] bg-[#2E4156] p-3 text-xs text-white flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#86C9B6] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Your message is encrypted on your device before upload. Personal emails, phone numbers, and home addresses stay hidden unless you choose to share details.
            </span>
          </div>

          <div>
            <label
              htmlFor="finder-initial-message"
              className="block text-xs font-semibold text-[#263442] mb-1.5"
            >
              Editable Initial Message
            </label>
            <textarea
              id="finder-initial-message"
              rows={4}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              maxLength={1500}
              className="glass-input w-full px-3.5 py-2.5 text-sm leading-relaxed"
              placeholder="Write a helpful message to start verifying this item with its owner..."
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-[#8B353B] bg-[#C86D72]/15 border border-[#C86D72]/40 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 rounded-[10px] bg-[#D4D8DD] text-sm font-medium text-[#263442] hover:bg-[#C0C8CA] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-55 cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>{submitting ? 'Encrypting & Opening...' : 'Start Encrypted Chat'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
