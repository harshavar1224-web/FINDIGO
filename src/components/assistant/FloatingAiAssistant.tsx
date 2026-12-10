import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  Loader2,
  MessageCircle,
  Minus,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import type { PlatformStats } from '../../types/reclaim.ts';
import type { DashboardTab } from '../layout/Sidebar.tsx';

export type AssistantPageContext =
  | 'explore'
  | 'lost'
  | 'matches'
  | 'verification'
  | 'recovery'
  | 'messages'
  | 'settings'
  | 'notifications'
  | 'report_wizard'
  | 'admin'
  | 'general';

interface ChatMessage {
  id: string;
  sender: 'user' | 'agent';
  content: string;
  timestamp: string;
  isError?: boolean;
}

interface FloatingAiAssistantProps {
  currentPath: string;
  activeTab?: DashboardTab | 'admin' | null;
  unreadCount?: number;
  onNavigate: (path: string) => void;
}

const CORE_QUICK_ACTIONS = [
  'How do I report a lost item?',
  'Help me find a matching item.',
  'How do I verify ownership?',
  'How does the recovery process work?',
  'Help me navigate FINDIGO.',
];

interface ContextConfig {
  label: string;
  contextualPrompt: string;
  welcomeHint: string;
}

const CONTEXT_CONFIG_MAP: Record<AssistantPageContext, ContextConfig> = {
  explore: {
    label: 'Explore',
    contextualPrompt: 'How do I discover and match items on Explore?',
    welcomeHint:
      'You are viewing Explore. I can help you filter public reports, find matching items, or start a lost item report.',
  },
  lost: {
    label: 'My Lost Items',
    contextualPrompt: 'Help me manage my lost item reports.',
    welcomeHint:
      'You are viewing My Lost Items. Ask me about your active filings, status updates, or how to mark a recovered item as found.',
  },
  matches: {
    label: 'AI Matches',
    contextualPrompt: 'Explain my available matching results.',
    welcomeHint:
      'You are in AI Matches. I can explain confidence scores, matching signals, and what to do next for each candidate.',
  },
  verification: {
    label: 'Verification Center',
    contextualPrompt: 'Explain how ownership verification works.',
    welcomeHint:
      'You are in the Verification Center. Ask me about detective verification questions, attempt limits, or human confirmation steps.',
  },
  recovery: {
    label: 'Recovery Tracker',
    contextualPrompt: 'Summarize my recovery tracker progress.',
    welcomeHint:
      'You are in the Recovery Tracker. I can summarize your active 11-stage recovery timelines and handover coordination steps.',
  },
  messages: {
    label: 'FINDIGO CONNECT',
    contextualPrompt: 'How do end-to-end encrypted recovery chats and safe handovers work?',
    welcomeHint:
      'You are in FINDIGO CONNECT. Your private chats are end-to-end encrypted and I never read them automatically. You can ask general safety or handover questions, or explicitly share a single message with me using "Ask AI about this message".',
  },
  settings: {
    label: 'Settings',
    contextualPrompt: 'Explain my account and privacy settings.',
    welcomeHint:
      'You are in Settings. I can help explain contact preferences, privacy controls, and map display preferences.',
  },
  notifications: {
    label: 'Notifications',
    contextualPrompt: 'What do my recovery notifications mean?',
    welcomeHint:
      'You are viewing Notifications. I can summarize your latest case activity and show where to follow up.',
  },
  report_wizard: {
    label: 'Report Lost Item',
    contextualPrompt: 'How do AI photo analysis and the India map picker work?',
    welcomeHint:
      'You are in the Lost Item Reporting Wizard. I can guide you through photo analysis, India map pin selection, and private verification clues.',
  },
  admin: {
    label: 'Admin Console',
    contextualPrompt: 'Explain admin review and moderation controls.',
    welcomeHint:
      'You are in the Admin Console. Ask about flagged claims, duplicate reviews, or audit activity.',
  },
  general: {
    label: 'Workspace',
    contextualPrompt: 'Help me navigate FINDIGO.',
    welcomeHint:
      'I can help you review your active lost-item reports, explain AI matches, guide ownership verification, and navigate FINDIGO.',
  },
};

function resolvePageContext(
  currentPath: string,
  activeTab?: DashboardTab | 'admin' | null
): AssistantPageContext {
  const cleanPath = currentPath.split('?')[0];
  if (cleanPath === '/report/lost' || cleanPath === '/report/found') {
    return 'report_wizard';
  }
  if (cleanPath === '/admin') {
    return 'admin';
  }
  if (cleanPath === '/explore') {
    return activeTab && activeTab !== 'explore' ? (activeTab as AssistantPageContext) : 'explore';
  }
  if (cleanPath === '/dashboard') {
    if (activeTab && activeTab in CONTEXT_CONFIG_MAP) {
      return activeTab as AssistantPageContext;
    }
    return 'explore';
  }
  return 'general';
}

function createWelcomeMessage(userName: string | undefined, context: AssistantPageContext): ChatMessage {
  const cfg = CONTEXT_CONFIG_MAP[context];
  return {
    id: `welcome-${Date.now()}`,
    sender: 'agent',
    content: `Hello ${userName || 'Detective'}. I am your FINDIGO AI Assistant. ${cfg.welcomeHint}`,
    timestamp: new Date().toISOString(),
  };
}

export function FloatingAiAssistant({
  currentPath,
  activeTab,
  unreadCount = 0,
  onNavigate,
}: FloatingAiAssistantProps) {
  const { user } = useAuth();
  const pageContext = useMemo(
    () => resolvePageContext(currentPath, activeTab),
    [currentPath, activeTab]
  );
  const contextConfig = CONTEXT_CONFIG_MAP[pageContext];

  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [aiServiceStatus, setAiServiceStatus] = useState<'unknown' | 'online' | 'unavailable'>('unknown');

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);
  const lastSubmissionRef = useRef<{ text: string; at: number } | null>(null);

  const panelVisible = isOpen && !isMinimized;

  const ensureInitialized = useCallback(() => {
    if (!initialized) {
      setMessages([createWelcomeMessage(user?.fullName, pageContext)]);
      setInitialized(true);
    }
  }, [initialized, pageContext, user?.fullName]);

  // Lazy status check only when the user actually opens the assistant panel
  useEffect(() => {
    if (!panelVisible || aiServiceStatus !== 'unknown') return;
    let cancelled = false;
    void apiRequest<PlatformStats>('/api/stats')
      .then((stats) => {
        if (cancelled) return;
        setAiServiceStatus(stats.geminiConfigured ? 'online' : 'unavailable');
      })
      .catch(() => {
        // Leave status as 'unknown' if stats request fails rather than fabricating status
      });
    return () => {
      cancelled = true;
    };
  }, [panelVisible, aiServiceStatus]);

  // Focus composer when panel opens
  useEffect(() => {
    if (!panelVisible) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [panelVisible]);

  // Escape key closes panel and returns keyboard focus to the floating button
  useEffect(() => {
    if (!panelVisible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        setIsMinimized(false);
        setConfirmClear(false);
        window.setTimeout(() => buttonRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [panelVisible]);

  // Auto-scroll chat area on new messages or loading state
  useEffect(() => {
    if (!panelVisible) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scrollEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [messages, loading, panelVisible]);

  const quickActions = useMemo(() => {
    const items = [contextConfig.contextualPrompt, ...CORE_QUICK_ACTIONS];
    return Array.from(new Set(items));
  }, [contextConfig.contextualPrompt]);

  const handleToggleButton = () => {
    if (!isOpen) {
      ensureInitialized();
      setIsOpen(true);
      setIsMinimized(false);
      return;
    }
    if (isMinimized) {
      setIsMinimized(false);
      return;
    }
    setIsOpen(false);
    setConfirmClear(false);
  };

  const handleMinimize = () => {
    setIsMinimized(true);
    setConfirmClear(false);
    window.setTimeout(() => buttonRef.current?.focus(), 0);
  };

  const handleClose = () => {
    setIsOpen(false);
    setIsMinimized(false);
    setConfirmClear(false);
    window.setTimeout(() => buttonRef.current?.focus(), 0);
  };

  const handleNewConversation = () => {
    if (loading) return;
    setConfirmClear(false);
    setMessages([createWelcomeMessage(user?.fullName, pageContext)]);
    setShowSuggestions(true);
    setInput('');
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleConfirmClear = () => {
    if (loading) return;
    setConfirmClear(false);
    setMessages([createWelcomeMessage(user?.fullName, pageContext)]);
    setShowSuggestions(true);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading || inFlightRef.current) return;

    const now = Date.now();
    if (
      lastSubmissionRef.current &&
      lastSubmissionRef.current.text === trimmed &&
      now - lastSubmissionRef.current.at < 1500
    ) {
      return;
    }

    ensureInitialized();
    inFlightRef.current = true;
    lastSubmissionRef.current = { text: trimmed, at: now };
    setConfirmClear(false);

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      sender: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    const currentHistory = messages.filter((m) => !m.isError);
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const historyPayload = currentHistory.slice(-10).map((m) => ({
        sender: m.sender,
        content: m.content,
      }));

      const res = await apiRequest<{
        reply: string;
        aiAvailable?: boolean;
      }>('/api/agent/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          history: historyPayload,
          pageContext,
        }),
      });

      if (typeof res.aiAvailable === 'boolean') {
        setAiServiceStatus(res.aiAvailable ? 'online' : 'unavailable');
      }

      const agentMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'agent',
        content:
          res.reply ||
          'I have reviewed your request. Let me know how else I can assist with FINDIGO.',
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, agentMsg]);
    } catch (err) {
      const friendlyMessage =
        err instanceof Error && err.message
          ? `I could not reach the assistant right now (${err.message}). Please try again in a moment.`
          : 'The FINDIGO AI service is temporarily unavailable. Please try again shortly.';
      const errorMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'agent',
        content: friendlyMessage,
        timestamp: new Date().toISOString(),
        isError: true,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  // Listen strictly for explicit user-approved "Ask AI about this message" events from FINDIGO CONNECT
  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ messageText?: string; itemName?: string }>;
      const msg = custom.detail?.messageText?.trim();
      if (!msg) return;
      const itemLabel = custom.detail?.itemName?.trim() || 'Lost Item';
      ensureInitialized();
      setIsOpen(true);
      setIsMinimized(false);
      const framedPrompt = `I chose to share this single message from my FINDIGO CONNECT chat regarding "${itemLabel}" for safety & recovery advice:\n\n"${msg}"\n\nPlease suggest safe next steps or verification questions.`;
      window.setTimeout(() => {
        void sendMessageRef.current(framedPrompt);
      }, 40);
    };
    window.addEventListener('findigo:ask-ai-about-message', handler);
    return () => window.removeEventListener('findigo:ask-ai-about-message', handler);
  }, [ensureInitialized]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  if (!user) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      {/* Floating Chat Panel anchored above bottom-right button */}
      {isOpen && !isMinimized && (
        <section
          id="findigo-floating-ai-panel"
          role="dialog"
          aria-label="FINDIGO AI Assistant"
          className="pointer-events-auto fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(max(1.25rem,env(safe-area-inset-bottom))+4.25rem)] sm:right-6 sm:bottom-[5.75rem] w-[calc(100vw-2rem)] sm:w-[380px] max-w-[400px] h-[min(74vh,520px)] sm:h-[520px] max-h-[calc(100vh-7.5rem)] rounded-2xl border border-[#C5CDD1] bg-[#EEF1F4]/92 backdrop-blur-xl shadow-[0_20px_48px_rgba(26,45,66,0.24)] flex flex-col overflow-hidden transition-[opacity,transform] duration-200 ease-out"
        >
          {/* Header */}
          <header className="bg-[#1A2D42] text-white px-4 py-3 border-b border-[#3B4D60] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#2E4156] border border-[#3B4D60] text-[#D4D8DD] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-white truncate">
                  FINDIGO AI Assistant
                </h2>
                <div className="flex items-center gap-1.5 text-[11px] text-[#C0C8CA] truncate">
                  <span>{contextConfig.label}</span>
                  {aiServiceStatus !== 'unknown' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          aiServiceStatus === 'online' ? 'text-[#86C9B6] font-medium' : 'text-[#E7C281] font-medium'
                        }
                      >
                        {aiServiceStatus === 'online' ? 'Online' : 'Limited mode'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleNewConversation}
                disabled={loading}
                title="New conversation"
                aria-label="Start new conversation"
                className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors disabled:opacity-45 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear((prev) => !prev)}
                disabled={loading || messages.length <= 1}
                title="Clear conversation"
                aria-label="Clear conversation"
                className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleMinimize}
                title="Minimize assistant"
                aria-label="Minimize assistant"
                className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors cursor-pointer"
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleClose}
                title="Close assistant"
                aria-label="Close assistant"
                className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Clear Confirmation Bar */}
          {confirmClear && (
            <div className="px-4 py-2.5 bg-white border-b border-[#C5CDD1] flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-medium text-[#263442]">Clear conversation history?</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-1 rounded-md border border-[#C5CDD1] bg-[#D4D8DD]/40 text-[#263442] font-medium hover:bg-[#D4D8DD] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmClear}
                  className="px-2.5 py-1 rounded-md bg-[#1A2D42] text-white font-semibold hover:bg-[#2E4156] cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Message Area */}
          <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 bg-gradient-to-b from-white/60 to-[#D4D8DD]/45">
            {messages.map((m) => {
              const isUser = m.sender === 'user';
              return (
                <div
                  key={m.id}
                  className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-xs ${
                      isUser
                        ? 'bg-[#1A2D42] text-white rounded-tr-xs'
                        : m.isError
                          ? 'bg-white border border-[#C86D72] text-[#8B353B] rounded-tl-xs'
                          : 'bg-white/95 border border-[#C5CDD1] text-[#263442] rounded-tl-xs'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.content}</p>
                    <span
                      className={`block mt-1.5 font-num tabular-nums text-[10px] ${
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
              <div className="flex items-start gap-2.5">
                <div className="rounded-2xl rounded-tl-xs bg-white/95 border border-[#C5CDD1] px-3.5 py-2.5 text-xs text-[#64717D] flex items-center gap-2 shadow-xs">
                  <Loader2 className="w-3.5 h-3.5 text-[#1A2D42] animate-spin shrink-0" aria-hidden="true" />
                  <span>Thinking...</span>
                </div>
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          {/* Quick-Action Suggestions & Context Shortcuts */}
          <div className="px-3 py-2 border-t border-[#C5CDD1]/80 bg-white/75 backdrop-blur-md shrink-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <button
                type="button"
                onClick={() => setShowSuggestions((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2E4156] hover:text-[#1A2D42] cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-[#2E4156]" aria-hidden="true" />
                <span>{showSuggestions ? 'Hide suggestions' : 'Show suggestions'}</span>
              </button>
              {pageContext !== 'report_wizard' && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('/report/lost');
                    setIsMinimized(true);
                  }}
                  className="text-[11px] font-semibold text-[#1A2D42] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Report Lost Item
                </button>
              )}
            </div>

            {showSuggestions && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {quickActions.map((promptText) => (
                  <button
                    key={promptText}
                    type="button"
                    disabled={loading}
                    onClick={() => void sendMessage(promptText)}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#C5CDD1] text-[11px] font-medium text-[#263442] hover:bg-[#D4D8DD]/70 hover:border-[#2E4156]/50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {promptText}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Input Area */}
          <form
            onSubmit={handleSubmit}
            className="p-3 border-t border-[#C5CDD1] bg-white/90 backdrop-blur-md flex items-end gap-2 shrink-0"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              disabled={loading}
              placeholder="Ask me anything about FINDIGO..."
              aria-label="Ask FINDIGO AI Assistant"
              className="glass-input flex-1 px-3.5 py-2.5 text-sm resize-none max-h-24 leading-snug"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="w-10 h-10 rounded-xl bg-[#1A2D42] text-white hover:bg-[#2E4156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2D42] focus-visible:ring-offset-2 disabled:opacity-45 transition-colors flex items-center justify-center shrink-0 cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </form>
        </section>
      )}

      {/* Floating Bottom-Right Action Button */}
      <div className="pointer-events-auto group fixed right-[max(1.25rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))] sm:right-6 sm:bottom-6">
        {!panelVisible && (
          <span
            role="tooltip"
            className="pointer-events-none absolute right-full mr-3 top-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold whitespace-nowrap shadow-md border border-[#3B4D60] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
          >
            Ask FINDIGO AI
          </span>
        )}
        <button
          ref={buttonRef}
          type="button"
          onClick={handleToggleButton}
          aria-label={
            unreadCount > 0
              ? `Ask FINDIGO AI (${unreadCount} unread notifications)`
              : 'Ask FINDIGO AI'
          }
          aria-expanded={panelVisible}
          aria-controls="findigo-floating-ai-panel"
          className="relative w-14 h-14 rounded-full bg-[#1A2D42] hover:bg-[#2E4156] text-white border border-[#3B4D60] shadow-[0_10px_28px_rgba(26,45,66,0.28)] hover:shadow-[0_14px_32px_rgba(26,45,66,0.34)] transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2D42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#D4D8DD] flex items-center justify-center cursor-pointer"
        >
          {panelVisible ? (
            <ChevronDown className="w-6 h-6 text-white" aria-hidden="true" />
          ) : (
            <MessageCircle className="w-6 h-6 text-white" aria-hidden="true" />
          )}

          {unreadCount > 0 && !panelVisible && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#638AAE] border-2 border-white text-[10px] font-bold font-num tabular-nums text-white flex items-center justify-center"
            >
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
