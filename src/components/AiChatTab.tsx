import { useRef, useState } from 'react';
import { Bot, Play, Send, Sparkles } from 'lucide-react';
import type { AiChatMessage } from '../types/project';
import { formatTimecode } from '../lib/timeMap';
import { loadKjvIndex } from '../analysis/kjvIndex';
import { runAiEditorChatTurn } from '../llm/chatAssistant';
import { useProjectStore } from '../store/useProjectStore';

interface AiChatTabProps {
  onSeek: (sourceSec: number) => void;
}

const SAMPLE_PROMPTS = [
  'Find where he announces the topic "Back to Base" and set clip end ~32 minutes later.',
  'Find all references to "graduate" or "2012" and cut out the whole story sentence.',
  'Where did he read John 1:12? Jump there and verify the verse.',
];

export function AiChatTab({ onSeek }: AiChatTabProps) {
  const project = useProjectStore((s) => s.project);
  const apiKeys = useProjectStore((s) => s.apiKeys);
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const applyAiChatActions = useProjectStore((s) => s.applyAiChatActions);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const provider = project.settings.llmProvider;
  const activeKey = provider === 'gemini' ? apiKeys.geminiKey : apiKeys.claudeKey;

  const sendQuery = async (rawText?: string) => {
    const query = (rawText ?? input).trim();
    if (!query || sending) return;

    if (!activeKey.trim()) {
      setError(`Paste your ${provider === 'gemini' ? 'Gemini' : 'Claude'} API key in Settings first.`);
      return;
    }

    const userMsg: AiChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: query,
      timestamp: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!rawText) setInput('');
    setError(null);
    setSending(true);

    try {
      const kjv = await loadKjvIndex().catch(() => null);
      const res = await runAiEditorChatTurn({
        query,
        history: nextHistory,
        project,
        playheadSec,
        apiKey: activeKey,
        kjv,
        bibleVersions,
      });

      const applied = res.actions.length > 0 ? applyAiChatActions(res.actions) : [];
      if (applied.length > 0) {
        setStatusMessage(`AI Chat: ${applied.join('; ')}`);
      }
      if (res.jumpSec !== null) {
        onSeek(res.jumpSec);
      }

      const assistantMsg: AiChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: res.reply,
        timestamp: Date.now(),
        actionsApplied: applied,
        jumpSec: res.jumpSec ?? undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      requestAnimationFrame(() => {
        if (listRef.current) {
          listRef.current.scrollTop = listRef.current.scrollHeight;
        }
      });
    } catch (err) {
      setError((err as Error).message || 'AI chat request failed.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 text-xs overflow-hidden">
      {/* Scrollable conversation history, suggestions & status */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto space-y-2 sc-scroll pr-1 pb-1">
        <div className="rounded-lg border border-white/10 bg-[#18181b] p-2.5 space-y-0.5 shrink-0">
          <div className="flex items-center gap-1.5 font-semibold text-[#f4f4f5]">
            <Bot className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            <span>Editor Assistant ({provider.toUpperCase()})</span>
          </div>
          <p className="text-[11px] text-[#a1a1aa]">
            Ask questions about the sermon or instruct it to set Clip Start/End, cut a section, or adjust overlays.
          </p>
        </div>

        {messages.length === 0 && (
          <div className="space-y-1 pt-1">
            <p className="text-[10px] uppercase tracking-wider text-[#989ab0] font-semibold">Try asking:</p>
            {SAMPLE_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void sendQuery(prompt)}
                className="w-full text-left rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/10 px-2.5 py-1.5 text-[11px] text-[#d9dbe6] transition-colors line-clamp-2"
              >
                “{prompt}”
              </button>
            ))}
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-xl p-2.5 space-y-1.5 ${
              msg.role === 'user'
                ? 'bg-[#FF6B2B]/15 border border-[#FF6B2B]/35 text-[#f7f4ec] ml-4'
                : 'bg-[#090a0f] border border-white/10 text-[#d9dbe6] mr-2'
            }`}
          >
            <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
            {msg.actionsApplied && msg.actionsApplied.length > 0 && (
              <ul className="space-y-0.5 pt-1 border-t border-white/10 text-[10px] text-emerald-300 font-mono">
                {msg.actionsApplied.map((a, idx) => (
                  <li key={idx}>✓ {a}</li>
                ))}
              </ul>
            )}
            {typeof msg.jumpSec === 'number' && (
              <button
                type="button"
                onClick={() => onSeek(msg.jumpSec!)}
                className="inline-flex items-center gap-1 rounded bg-white/10 hover:bg-white/20 px-2 py-0.5 text-[10px] font-mono text-[#FF6B2B]"
              >
                <Play className="w-2.5 h-2.5" aria-hidden="true" />
                Jump to {formatTimecode(msg.jumpSec)}
              </button>
            )}
          </div>
        ))}

        {sending && (
          <div className="rounded-xl bg-[#090a0f] border border-white/10 p-2 text-[11px] text-[#989ab0] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-teal-300 animate-pulse" aria-hidden="true" />
            <span>Reading transcript &amp; applying edits…</span>
          </div>
        )}

        {error && (
          <p role="alert" className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-400/30 rounded-lg px-2.5 py-1.5">
            {error}
          </p>
        )}
      </div>

      {/* Quick Action Shortcut Pills */}
      <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto sc-scroll py-1.5 border-t border-white/10 bg-[#111113]">
        <button
          type="button"
          onClick={() => void sendQuery('Find where he announces the topic and set clip range ~32 minutes later.')}
          className="rounded-md bg-white/5 hover:bg-white/10 px-2.5 py-1 border border-white/10 text-[#d4d4d8] whitespace-nowrap text-[10px] font-medium transition-colors"
        >
          Set ~32m Range
        </button>
        <button
          type="button"
          onClick={() => void sendQuery('Find personal banter or off-topic stories and suggest cuts for them.')}
          className="rounded-md bg-white/5 hover:bg-white/10 px-2.5 py-1 border border-white/10 text-[#d4d4d8] whitespace-nowrap text-[10px] font-medium transition-colors"
        >
          Cut Banter
        </button>
        <button
          type="button"
          onClick={() => void sendQuery('Detect all scripture references in the sermon and jump to the first one.')}
          className="rounded-md bg-white/5 hover:bg-white/10 px-2.5 py-1 border border-white/10 text-[#d4d4d8] whitespace-nowrap text-[10px] font-medium transition-colors"
        >
          Find Scriptures
        </button>
      </div>

      {/* Always-visible, sticky input form at the bottom */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuery();
        }}
        className="shrink-0 pt-1.5 flex gap-1.5 bg-[#0e1017]"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask AI to find, cut, or edit…"
          aria-label="Ask AI editor assistant"
          className="flex-1 min-w-0 rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2 text-xs focus:border-[#FF6B2B] outline-none"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="Send chat prompt"
          className="rounded-lg bg-[#FF6B2B] text-[#090a0f] hover:bg-[#FF8552] px-3 py-2 font-semibold disabled:opacity-40 shrink-0"
        >
          <Send className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
