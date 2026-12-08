import { useCallback, useEffect, useRef, useState } from "react";
import { CloudRain, ShieldCheck, Square, Timer, Waves, X } from "lucide-react";
import { api } from "../../api/client";

type NoiseKind = "off" | "brown" | "rain";

function makeNoiseBuffer(ctx: AudioContext, kind: "brown" | "rain"): AudioBuffer {
  const seconds = 4;
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  if (kind === "brown") {
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
  } else {
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = 0.86 * last + 0.14 * white;
      data[i] = last * 1.4;
    }
  }
  return buffer;
}

export function ZenFocus({
  minutes,
  goalTitle,
  distractionMinutes,
  onClose,
  onLogged,
}: {
  minutes: number;
  goalTitle: string;
  distractionMinutes: number;
  onClose: () => void;
  onLogged: () => void | Promise<void>;
}) {
  const totalSec = Math.max(60, Math.round(minutes * 60));
  const [remaining, setRemaining] = useState(totalSec);
  const [running, setRunning] = useState(true);
  const [noise, setNoise] = useState<NoiseKind>("off");
  const [logged, setLogged] = useState(false);
  const endsAt = useRef<number>(Date.now() + totalSec * 1000);

  const audioRef = useRef<{
    ctx: AudioContext;
    source: AudioBufferSourceNode;
    gain: GainNode;
    filter: BiquadFilterNode;
  } | null>(null);

  const stopNoise = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    try {
      a.gain.gain.setTargetAtTime(0, a.ctx.currentTime, 0.05);
      a.source.stop(a.ctx.currentTime + 0.2);
    } catch {
      /* already stopped */
    }
    window.setTimeout(() => void a.ctx.close().catch(() => undefined), 260);
    audioRef.current = null;
  }, []);

  const startNoise = useCallback(
    (kind: "brown" | "rain") => {
      stopNoise();
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const source = ctx.createBufferSource();
      source.buffer = makeNoiseBuffer(ctx, kind);
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      if (kind === "rain") {
        filter.type = "bandpass";
        filter.frequency.value = 1400;
        filter.Q.value = 0.6;
      } else {
        filter.type = "lowpass";
        filter.frequency.value = 620;
        filter.Q.value = 0.4;
      }

      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start();
      gain.gain.setTargetAtTime(kind === "rain" ? 0.11 : 0.14, ctx.currentTime, 0.4);
      audioRef.current = { ctx, source, gain, filter };
    },
    [stopNoise]
  );

  const toggleNoise = (kind: "brown" | "rain") => {
    if (noise === kind) {
      stopNoise();
      setNoise("off");
      return;
    }
    startNoise(kind);
    setNoise(kind);
  };

  // Countdown driven by a wall-clock target so throttled tabs cannot drift.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.round((endsAt.current - Date.now()) / 1000));
      setRemaining(left);
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);

  const logSession = useCallback(
    async (mins: number) => {
      if (logged || mins < 1) return;
      setLogged(true);
      try {
        await api.logFocusSession({ duration_min: Math.round(mins), label: "Zen Focus session" });
        await onLogged();
      } catch {
        /* keep the overlay usable even if logging fails */
      }
    },
    [logged, onLogged]
  );

  // Complete -> log back into life_events.
  useEffect(() => {
    if (remaining === 0 && running) {
      setRunning(false);
      void logSession(totalSec / 60);
    }
  }, [remaining, running, logSession, totalSec]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => () => stopNoise(), [stopNoise]);

  const pct = 1 - remaining / totalSec;
  const size = 260;
  const stroke = 8;
  const r = (size - stroke) / 2 - 6;
  const c = 2 * Math.PI * r;
  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col"
      style={{ background: "var(--canvas)" }}
      role="dialog"
      aria-modal="true"
      aria-label="Zen Focus mode"
    >
      <div className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2">
          <Timer className="h-4 w-4 text-[#4F7A5F]" />
          <span className="text-[12.5px] font-semibold tracking-tight text-[#0F172A]">Zen Focus</span>
          <span className="rounded-full bg-[#EEF4EF] px-2 py-0.5 text-[10px] font-semibold text-[#4F7A5F]">
            <ShieldCheck className="mr-1 inline h-2.5 w-2.5" />
            Distraction shield armed
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => toggleNoise("brown")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
              noise === "brown"
                ? "border-[#4F7A5F] bg-[#EEF4EF] text-[#4F7A5F]"
                : "border-[var(--hairline-strong)] text-[#475569] hover:bg-white"
            }`}
          >
            <Waves className="h-3 w-3" /> Brown noise
          </button>
          <button
            type="button"
            onClick={() => toggleNoise("rain")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
              noise === "rain"
                ? "border-[#4F5BD5] bg-[#EEF0FB] text-[#4F5BD5]"
                : "border-[var(--hairline-strong)] text-[#475569] hover:bg-white"
            }`}
          >
            <CloudRain className="h-3 w-3" /> Rain
          </button>
          <button
            type="button"
            onClick={() => {
              stopNoise();
              onClose();
            }}
            aria-label="Exit Zen Focus"
            className="cursor-pointer rounded-lg border border-[var(--hairline-strong)] p-1.5 text-[#475569] hover:bg-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-16">
        <p className="text-[12px] font-medium uppercase tracking-[0.14em] text-[#94A3B8]">Active goal</p>
        <h2 className="mt-1 max-w-xl text-center text-[17px] font-semibold tracking-tight text-[#0F172A]">
          {goalTitle}
        </h2>

        <div className="relative mt-7 flex h-[260px] w-[260px] items-center justify-center">
          <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(15,23,42,0.07)" strokeWidth={stroke} />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="#4F7A5F"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={c * (1 - pct)}
              style={{ transition: "stroke-dashoffset 900ms linear" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="mono text-[52px] font-semibold leading-none tracking-tight text-[#0F172A]">
              {mm}:{ss}
            </span>
            <span className="mt-2 text-[11px] text-[#94A3B8]">
              {remaining === 0 ? "Session complete" : running ? "Protecting this block" : "Paused"}
            </span>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (running) {
                setRemaining(Math.max(0, Math.round((endsAt.current - Date.now()) / 1000)));
                setRunning(false);
              } else {
                endsAt.current = Date.now() + remaining * 1000;
                setRunning(true);
              }
            }}
            className="cursor-pointer rounded-xl bg-[#0F172A] px-4 py-2 text-[12px] font-semibold text-white"
          >
            {running ? "Pause" : remaining === 0 ? "Done" : "Resume"}
          </button>
          <button
            type="button"
            onClick={() => {
              const elapsedMin = (totalSec - remaining) / 60;
              stopNoise();
              void logSession(elapsedMin);
              onClose();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--hairline-strong)] px-3 py-2 text-[12px] font-medium text-[#475569] hover:bg-white"
          >
            <Square className="h-3 w-3" /> End early
          </button>
        </div>

        <p className="mt-5 max-w-md text-center text-[11px] leading-relaxed text-[#94A3B8]">
          {distractionMinutes > 0
            ? `${Math.round(distractionMinutes)}m of distraction logged earlier today — this block is the counterweight.`
            : "No distraction drift logged so far today. Keep the surface quiet."}{" "}
          On completion the session is written back to <span className="mono">life_events</span>.
        </p>
      </div>
    </div>
  );
}
