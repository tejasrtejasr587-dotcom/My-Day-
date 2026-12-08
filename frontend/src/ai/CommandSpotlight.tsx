import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Command, CornerDownLeft, Loader2, Mic, MicOff, Search, Sparkles } from "lucide-react";
import { api } from "../api/client";
import type { AiCommandResponse, MetricCitation, SimulatorRequest } from "../types/chronos";
import {
  BriefingCard,
  FocusLaunchCard,
  MealActivityCard,
  RuleDiffCard,
  TrajectoryDeltaCard,
} from "./cards";

interface SpeechResultLike {
  results: { length: number; 0: { 0: { transcript: string } } };
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechResultLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}
type SpeechCtor = new () => SpeechRecognitionLike;

const COMMANDS = [
  { cmd: "/log", hint: "Log a meal, workout or wake time", example: "/log 2 idli, sambar and 1 boiled egg" },
  { cmd: "/simulate", hint: "What-if trajectory delta", example: "/simulate what if I cut Instagram by 45 min a day" },
  { cmd: "/brief", hint: "Grounded briefing with clickable citations", example: "/brief how am I doing today" },
  { cmd: "/focus", hint: "Launch Zen Focus", example: "/focus 45m" },
  { cmd: "/rule", hint: "Create a trigger rule in plain English", example: "/rule if I use Instagram more than 45 min, ask me" },
];

function useStreamedText(text: string, enabled: boolean): string {
  const [out, setOut] = useState(enabled ? "" : text);
  useEffect(() => {
    if (!enabled) {
      setOut(text);
      return;
    }
    setOut("");
    let i = 0;
    const id = window.setInterval(() => {
      i += 4;
      setOut(text.slice(0, i));
      if (i >= text.length) window.clearInterval(id);
    }, 16);
    return () => window.clearInterval(id);
  }, [text, enabled]);
  return out;
}

export function CommandSpotlight({
  open,
  onClose,
  onSaved,
  onOpenFuture,
  onCite,
  onStartFocus,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onOpenFuture: (req: SimulatorRequest) => void;
  onCite: (c: MetricCitation) => void;
  onStartFocus: (minutes: number) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiCommandResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setError(null);
      setText("");
      recognitionRef.current?.stop();
      setListening(false);
    }
  }, [open]);

  const submit = useCallback(
    async (raw?: string) => {
      const value = (raw ?? text).trim();
      if (!value || busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await api.aiCommand(value);
        setResult(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "The AI command router is unreachable.");
      } finally {
        setBusy(false);
      }
    },
    [text, busy]
  );

  const toggleVoice = () => {
    const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setError("Voice input is not available in this browser. Type the command instead — everything else works.");
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setText(transcript);
      void submit(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  if (!open) return null;

  const streamedMessage = useStreamedText(result?.message ?? "", result?.intent === "brief");
  const showCommands = text.trim() === "" || text.trim().startsWith("/");

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#0F172A]/25 px-3 pt-[9vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="AI command spotlight"
    >
      <div className="w-[min(96vw,660px)] overflow-hidden rounded-[22px] border border-[var(--hairline)] bg-white shadow-[var(--elev-3)]">
        <div className="flex items-center gap-2 border-b border-[var(--hairline)] px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#94A3B8]" />
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
              if (e.key === "Escape") onClose();
            }}
            placeholder="Ask My-Day or type /log, /simulate, /brief, /focus, /rule…"
            aria-label="AI command"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#0F172A] outline-none placeholder:text-[#94A3B8]"
          />
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={listening ? "Stop voice input" : "Start voice input"}
            title={listening ? "Listening…" : "Voice input"}
            className={`shrink-0 cursor-pointer rounded-lg border p-1.5 transition ${
              listening
                ? "border-[#F3D6D1] bg-[#FBEDEB] text-[#C05B4D]"
                : "border-[var(--hairline)] text-[#64748B] hover:bg-[#F8FAFC]"
            }`}
          >
            {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          </button>
          <kbd className="mono hidden shrink-0 rounded border border-[var(--hairline)] bg-[#F8FAFC] px-1.5 py-0.5 text-[10px] text-[#64748B] sm:block">
            esc
          </kbd>
        </div>

        <div className="max-h-[62vh] overflow-y-auto thin-scrollbar px-3.5 py-3">
          {busy && (
            <div className="flex items-center gap-2 text-[12px] text-[#64748B]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Routing through the deterministic engines…
            </div>
          )}

          {error && !busy && (
            <div className="rounded-lg border border-[#F3D6D1] bg-[#FBEDEB] px-2.5 py-2 text-[11.5px] text-[#C05B4D]">
              {error}
            </div>
          )}

          {!busy && !result && showCommands && (
            <div>
              <span className="ui-label">Slash commands</span>
              <div className="mt-1.5 space-y-1">
                {COMMANDS.map((c) => (
                  <button
                    key={c.cmd}
                    type="button"
                    onClick={() => {
                      setText(`${c.cmd} `);
                      inputRef.current?.focus();
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-[#F8FAFC]"
                  >
                    <span className="flex items-center gap-2">
                      <span className="mono rounded bg-[#0F172A]/5 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#334155]">
                        {c.cmd}
                      </span>
                      <span className="text-[11.5px] text-[#475569]">{c.hint}</span>
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-[#CBD5E1]" />
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#EEF0FB] px-2 py-1.5">
                <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#4F5BD5]" />
                <p className="text-[10.5px] leading-relaxed text-[#4F5BD5]">
                  Ask in plain language too — “ate 2 idli and walked 30 mins”, “what if I sleep at 22:45?”.
                  Answers stay grounded in your deterministic metrics.
                </p>
              </div>
            </div>
          )}

          {!busy && result && (
            <div className="space-y-2.5">
              <p className="text-[12.5px] leading-relaxed text-[#334155]">
                {result.intent === "brief" ? streamedMessage : result.message}
                {result.intent === "brief" && streamedMessage.length < result.message.length && (
                  <span className="ml-0.5 inline-block h-3 w-1 animate-pulse bg-[#4F5BD5] align-middle" />
                )}
              </p>

              {result.intent === "unknown" && (
                <div className="flex flex-wrap gap-1">
                  {COMMANDS.map((c) => (
                    <button
                      key={c.cmd}
                      type="button"
                      onClick={() => {
                        setText(`${c.cmd} `);
                        inputRef.current?.focus();
                      }}
                      className="mono cursor-pointer rounded border border-[var(--hairline-strong)] px-1.5 py-0.5 text-[10px] text-[#475569] hover:bg-[#F8FAFC]"
                    >
                      {c.cmd}
                    </button>
                  ))}
                </div>
              )}

              {result.card_payload?.kind === "meal_activity" && (
                <MealActivityCard
                  card={result.card_payload}
                  onSaved={onSaved}
                  onDone={() => {
                    onClose();
                  }}
                />
              )}
              {result.card_payload?.kind === "trajectory_delta" && (
                <TrajectoryDeltaCard
                  card={result.card_payload}
                  onOpenFuture={(req) => {
                    onOpenFuture(req);
                    onClose();
                  }}
                />
              )}
              {result.card_payload?.kind === "briefing" && (
                <BriefingCard card={result.card_payload} onCite={onCite} />
              )}
              {result.card_payload?.kind === "focus_launch" && (
                <FocusLaunchCard
                  card={result.card_payload}
                  onStart={(m) => {
                    onStartFocus(m);
                    onClose();
                  }}
                />
              )}
              {result.card_payload?.kind === "rule_diff" && (
                <RuleDiffCard
                  card={result.card_payload}
                  onSaved={onSaved}
                  onDone={() => {
                    onClose();
                  }}
                />
              )}

              {result.citations.length > 0 && result.intent !== "brief" && (
                <div className="flex flex-wrap gap-1 border-t border-[var(--hairline)] pt-2">
                  {result.citations.slice(0, 5).map((c, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        onCite(c);
                        onClose();
                      }}
                      className="cursor-pointer rounded border border-[var(--hairline)] bg-[#FBFBFD] px-1.5 py-0.5 text-[9.5px] font-medium text-[#475569] hover:bg-[#F1F5F9]"
                    >
                      [{c.label}: {c.value}]
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--hairline)] bg-[#FCFCFD] px-3.5 py-1.5">
          <span className="flex items-center gap-1 text-[10px] text-[#94A3B8]">
            <Command className="h-2.5 w-2.5" />K to open · Enter to run
          </span>
          <span className="flex items-center gap-1 text-[10px] text-[#94A3B8]">
            deterministic first · LLM only rephrases
            <CornerDownLeft className="h-2.5 w-2.5" />
          </span>
        </div>
      </div>
    </div>
  );
}
