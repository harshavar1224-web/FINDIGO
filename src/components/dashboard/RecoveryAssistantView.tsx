import React, { useState } from 'react';
import { Bot, Send, Sparkles, User } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';

interface ChatMessage {
  id: string;
  sender: 'user' | 'agent';
  content: string;
  timestamp: string;
}

const SUGGESTED_PROMPTS = [
  'Show my active lost items',
  'Any updates about my lost phone?',
  'Which item has the best potential match?',
  'Summarize my recovery progress',
  'Explain verification steps',
];

export function RecoveryAssistantView() {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      sender: 'agent',
      content: `Hello ${user?.fullName ?? 'Detective'}. I am your **FINDIGO Recovery Assistant**. I can help you review your active lost-item reports, inspect AI matches, explain verification steps, or check your recovery progress. How can I help you today?`,
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      sender: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const historyPayload = messages.map((m) => ({
        sender: m.sender,
        content: m.content,
      }));

      const res = await apiRequest<{ reply: string }>('/api/agent/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          history: historyPayload,
        }),
      });

      const agentMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'agent',
        content: res.reply || 'I have reviewed your request. Let me know if you need anything else.',
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, agentMsg]);
    } catch (err) {
      const errorMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'agent',
        content: err instanceof Error ? `Error: ${err.message}` : 'Unable to connect to FINDIGO Recovery Assistant at the moment.',
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Dark Navy Feature Header Panel */}
      <div className="rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-6 sm:p-8 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-[#2E4156] border border-[#3B4D60] text-[#A5C4E0] flex items-center justify-center shrink-0 shadow-md">
            <Bot className="w-7 h-7" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-num font-bold text-[#A5C4E0]">
              <Sparkles className="w-3.5 h-3.5 text-[#A5C4E0]" aria-hidden="true" />
              <span>AI PERSONAL DETECTIVE AGENT</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold text-white">
              FINDIGO Recovery Assistant
            </h1>
            <p className="mt-1 text-sm text-[#C0C8CA] max-w-xl">
              Securely analyze your lost reports, explain AI match confidence, guide ownership verification, and track active recoveries.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[12px] bg-[#2E4156] border border-[#3B4D60] text-xs font-semibold text-[#86C9B6] shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#86C9B6] animate-pulse" />
          <span>Agent Online · Private &amp; Authorized</span>
        </div>
      </div>

      {/* Suggested Prompts */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[#64717D] mr-1">Suggested prompts:</span>
        {SUGGESTED_PROMPTS.map((promptText) => (
          <button
            key={promptText}
            type="button"
            disabled={loading}
            onClick={() => void sendMessage(promptText)}
            className="px-3 py-1.5 rounded-[10px] bg-white border border-[#C5CDD1] text-xs font-medium text-[#263442] hover:bg-[#D4D8DD] transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
          >
            {promptText}
          </button>
        ))}
      </div>

      {/* Chat Conversation Box */}
      <div className="glass-stage-bg rounded-3xl border border-[#C5CDD1] overflow-hidden shadow-[0_8px_32px_rgba(26,45,66,0.08)] flex flex-col h-[520px]">
        <div className="flex-1 p-5 sm:p-6 overflow-y-auto space-y-4">
          {messages.map((m) => {
            const isUser = m.sender === 'user';
            return (
              <div
                key={m.id}
                className={`flex items-start gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isUser
                      ? 'bg-[#1A2D42] text-white font-bold text-xs'
                      : 'bg-[#2E4156] text-[#A5C4E0] border border-[#3B4D60]'
                  }`}
                >
                  {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
                </div>

                <div
                  className={`max-w-[82%] sm:max-w-[75%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-[#1A2D42] text-white font-medium rounded-tr-none shadow-sm'
                      : 'glass-surface-card text-[#263442] rounded-tl-none shadow-sm border border-[#C5CDD1]'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  <span
                    className={`block mt-2 font-num text-[10px] tabular-nums ${
                      isUser ? 'text-[#C0C8CA]' : 'text-[#87929B]'
                    }`}
                  >
                    {new Date(m.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#2E4156] border border-[#3B4D60] text-[#A5C4E0] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4 animate-spin" />
              </div>
              <div className="glass-surface-card rounded-2xl rounded-tl-none px-4 py-3 text-xs text-[#64717D] flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-[#2E4156] animate-pulse" />
                <span>FINDIGO Assistant is analyzing your reports and records...</span>
              </div>
            </div>
          )}
        </div>

        {/* Input Bar */}
        <form onSubmit={handleSubmit} className="p-4 border-t border-[#C5CDD1] bg-white/80 backdrop-blur-md flex items-center gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            placeholder="Ask Recovery Assistant about your lost items, matches, or verification steps..."
            aria-label="Recovery assistant message input"
            className="glass-input flex-1 px-4 py-3 text-sm"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer transition-colors shrink-0"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
