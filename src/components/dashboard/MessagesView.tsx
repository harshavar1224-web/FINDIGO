import React, { useCallback, useEffect, useState } from 'react';
import { Lock, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import type { ConversationView, MessageItem } from '../../types/reclaim.ts';
import { EmptyState } from '../ui/EmptyState.tsx';
import { ConnectChatWorkspace } from '../connect/ConnectChatWorkspace.tsx';

interface MessagesViewProps {
  initialConnectId?: string | null;
}

export function MessagesView({ initialConnectId = null }: MessagesViewProps) {
  const { user, pushToast } = useAuth();
  const [channelMode, setChannelMode] = useState<'connect' | 'legacy'>('connect');
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (initialConnectId) {
      setChannelMode('connect');
    }
  }, [initialConnectId]);

  const loadConversations = useCallback(async () => {
    try {
      const data = await apiRequest<{ conversations: ConversationView[] }>('/api/conversations');
      setConversations(data.conversations);
      setSelectedConvId((prev) => prev ?? data.conversations[0]?.id ?? null);
    } catch {
      // handled by empty state
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMessages = useCallback(async (convId: string) => {
    try {
      const data = await apiRequest<{ messages: MessageItem[] }>(
        `/api/conversations/${convId}/messages`
      );
      setMessages(data.messages);
    } catch {
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    if (channelMode === 'legacy') {
      void loadConversations();
    }
  }, [channelMode, loadConversations]);

  useEffect(() => {
    if (channelMode === 'legacy' && selectedConvId) {
      void loadMessages(selectedConvId);
    }
  }, [channelMode, selectedConvId, loadMessages]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || !draft.trim()) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: MessageItem }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ conversationId: selectedConvId, content: draft.trim() }),
      });
      setMessages((prev) => [...prev, res.message]);
      setDraft('');
      await loadConversations();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const activeConv = conversations.find((c) => c.id === selectedConvId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
              FINDIGO CONNECT
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#1A2D42] text-white text-[11px] font-semibold">
              <ShieldCheck className="w-3 h-3 text-emerald-300" aria-hidden="true" />
              E2EE
            </span>
          </div>
          <p className="mt-1 text-sm text-[#64717D]">
            End-to-end encrypted Finder-to-Owner recovery chat, consent-based India live location, ownership verification, and safe handover.
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-[12px] bg-white border border-[#C5CDD1] self-start">
          <button
            type="button"
            onClick={() => setChannelMode('connect')}
            className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold transition-colors cursor-pointer ${
              channelMode === 'connect'
                ? 'bg-[#1A2D42] text-white'
                : 'text-[#64717D] hover:text-[#1A2D42]'
            }`}
          >
            Encrypted Connect
          </button>
          <button
            type="button"
            onClick={() => setChannelMode('legacy')}
            className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold transition-colors cursor-pointer ${
              channelMode === 'legacy'
                ? 'bg-[#1A2D42] text-white'
                : 'text-[#64717D] hover:text-[#1A2D42]'
            }`}
          >
            Case Threads
          </button>
        </div>
      </div>

      {channelMode === 'connect' ? (
        <ConnectChatWorkspace initialConversationId={initialConnectId} />
      ) : loading ? (
        <div className="rounded-2xl border border-[#C5CDD1] bg-white p-8 text-sm text-[#64717D]">
          Loading private case threads...
        </div>
      ) : conversations.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="No private case conversations yet"
          description="Conversations are created automatically once ownership verification begins on a matched pair."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[480px]">
          <div className="lg:col-span-4 rounded-2xl border border-[#C5CDD1] bg-white divide-y divide-[#D4D8DD] overflow-hidden h-fit shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            {conversations.map((conv) => {
              const selected = conv.id === selectedConvId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedConvId(conv.id)}
                  className={`w-full text-left p-4 transition-colors ${
                    selected ? 'bg-[#2E4156] text-white' : 'hover:bg-[#D4D8DD]/45 text-[#263442]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-num font-semibold ${
                        selected ? 'text-[#D4D8DD]' : 'text-[#2E4156]'
                      }`}
                    >
                      {conv.caseReference}
                    </span>
                    {conv.unreadCount > 0 && (
                      <span
                        className={`font-num text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                          selected
                            ? 'bg-white text-[#1A2D42]'
                            : 'bg-[#1A2D42] text-white'
                        }`}
                      >
                        {conv.unreadCount} unread
                      </span>
                    )}
                  </div>
                  <p
                    className={`mt-1 text-sm font-display font-bold truncate ${
                      selected ? 'text-white' : 'text-[#1A2D42]'
                    }`}
                  >
                    {conv.itemName}
                  </p>
                  <p
                    className={`mt-1 text-xs truncate ${
                      selected ? 'text-[#C0C8CA]' : 'text-[#64717D]'
                    }`}
                  >
                    {conv.lastMessage || 'No messages yet'}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-8 rounded-2xl border border-[#C5CDD1] bg-white flex flex-col overflow-hidden shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            {activeConv && (
              <>
                <div className="px-5 py-4 border-b border-[#3B4D60] bg-[#2E4156] text-white flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-display font-bold text-white">{activeConv.itemName}</p>
                    <p className="text-xs text-[#C0C8CA]">
                      {activeConv.caseReference} · Participants: {activeConv.participantNames.join(' & ')}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D4D8DD]">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Private Thread</span>
                  </span>
                </div>

                <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[360px] bg-[#D4D8DD]/45">
                  {messages.length === 0 ? (
                    <p className="text-xs text-[#64717D] text-center py-8">
                      No messages sent yet. Coordinate a safe public desk pickup below.
                    </p>
                  ) : (
                    messages.map((m) => {
                      const mine = m.senderId === user?.id;
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                        >
                          <span className="text-[11px] text-[#64717D] mb-1">
                            {m.senderName} ·{' '}
                            <span className="font-num">
                              {new Date(m.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </span>
                          <div
                            className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${
                              mine
                                ? 'bg-[#1A2D42] text-white font-medium'
                                : 'bg-white border border-[#C5CDD1] text-[#263442]'
                            }`}
                          >
                            {m.content}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleSend} className="p-4 border-t border-[#C5CDD1] glass-stage-bg flex items-center gap-3">
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Coordinate pickup at a public security desk..."
                    aria-label="Message content"
                    className="glass-input flex-1 px-4 py-2.5 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>Send</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
