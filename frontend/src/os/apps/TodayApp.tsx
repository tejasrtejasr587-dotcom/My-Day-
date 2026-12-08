import { Flame, Laptop, Smartphone, Sparkles, Target, Utensils } from "lucide-react";
import type { DashboardResponse } from "../../types/chronos";
import { QuickLogBar } from "../../components/QuickLogBar";

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function hoursLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/* ------------------------------------------------------------------ hero arc */

function DaylightArc({ hud }: { hud: DashboardResponse["hud"] }) {
  const size = 176;
  const stroke = 11;
  const r = (size - stroke) / 2 - 4;
  const c = 2 * Math.PI * r;
  const pct = Math.min(1, Math.max(0, hud.daylight_progress_pct / 100));
  const remainingMin = hud.waking_hours_remaining * 60;
  const goodPace = hud.deep_work_minutes >= (hud.focus_target_minutes * pct) / 2;

  return (
    <div className="os-card flex flex-col p-4">
      <div className="flex items-start justify-between">
        <div>
          <span className="ui-label">Daylight</span>
          <p className="mt-0.5 text-[12px] text-[#64748B]">
            {hud.wake_time_local} → {hud.target_sleep_time_local}
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            hud.is_past_bedtime
              ? "bg-[#FBEDEB] text-[#C05B4D]"
              : goodPace
                ? "bg-[#EEF4EF] text-[#4F7A5F]"
                : "bg-[#FBF3E3] text-[#B77A1E]"
          }`}
        >
          {hud.is_past_bedtime ? `+${hud.bedtime_overrun_minutes}m over` : goodPace ? "On pace" : "Drifting"}
        </span>
      </div>

      <div className="relative mx-auto mt-2 flex h-[176px] w-[176px] items-center justify-center">
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <defs>
            <linearGradient id="daylight-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E7B75F" />
              <stop offset="60%" stopColor="#B77A1E" />
              <stop offset="100%" stopColor="#8A5A16" />
            </linearGradient>
          </defs>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(15,23,42,0.07)" strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="url(#daylight-grad)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - pct)}
            style={{ transition: "stroke-dashoffset 800ms cubic-bezier(0.16,1,0.3,1)" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="mono text-[26px] font-semibold tracking-tight text-[#0F172A]">
            {hoursLabel(remainingMin)}
          </span>
          <span className="ui-label mt-0.5">left today</span>
          <span className="mt-1 text-[11px] text-[#94A3B8]">
            {Math.round(hud.daylight_progress_pct)}% of waking window
          </span>
        </div>
      </div>

      <div className="mt-1 grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-2.5">
        <div>
          <span className="ui-label">Deep work</span>
          <p className="mono text-[13px] font-semibold text-[#4F7A5F]">
            {(hud.deep_work_minutes / 60).toFixed(1)}
            <span className="ml-0.5 text-[10px] font-medium text-[#94A3B8]">/{(hud.focus_target_minutes / 60).toFixed(0)}h</span>
          </p>
        </div>
        <div className="text-right">
          <span className="ui-label">Distraction</span>
          <p className="mono text-[13px] font-semibold text-[#C05B4D]">{Math.round(hud.distraction_minutes)}m</p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ screen-time split */

function ScreenTimeSplit({ dash }: { dash: DashboardResponse }) {
  const perSource = (source: "laptop" | "android") => {
    const evs = dash.timeline_events.filter((e) => e.source === source);
    const deep = evs
      .filter((e) => e.category === "deep_work" || e.category === "college")
      .reduce((s, e) => s + e.duration_sec / 60, 0);
    const dist = evs.filter((e) => e.category === "distraction").reduce((s, e) => s + e.duration_sec / 60, 0);
    return { deep, dist, total: deep + dist };
  };
  const laptop = perSource("laptop");
  const phone = perSource("android");
  const grand = Math.max(1, laptop.total + phone.total);
  const deepShare = ((laptop.deep + phone.deep) / grand) * 100;

  const Row = ({
    icon: Icon,
    label,
    deep,
    dist,
  }: {
    icon: typeof Laptop;
    label: string;
    deep: number;
    dist: number;
  }) => {
    const total = Math.max(1, deep + dist);
    return (
      <div>
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="flex items-center gap-1.5 font-medium text-[#334155]">
            <Icon className="h-3.5 w-3.5 text-[#64748B]" />
            {label}
          </span>
          <span className="mono text-[11px] text-[#64748B]">
            {hoursLabel(deep + dist)}
          </span>
        </div>
        <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-[#0F172A]/6">
          <span className="h-full bg-[#4F7A5F]" style={{ width: `${(deep / total) * 100}%` }} />
          <span className="h-full bg-[#C05B4D]" style={{ width: `${(dist / total) * 100}%` }} />
        </div>
      </div>
    );
  };

  return (
    <div className="os-card flex flex-col p-4">
      <div className="flex items-start justify-between">
        <div>
          <span className="ui-label">Screen-time split</span>
          <p className="mt-0.5 text-[12px] text-[#64748B]">Laptop vs. phone · merged wall clock</p>
        </div>
        <span className="mono text-[11px] font-semibold text-[#4F7A5F]">{Math.round(deepShare)}% focus</span>
      </div>

      <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-[#0F172A]/6">
        <span
          className="h-full bg-[#4F7A5F]"
          style={{ width: `${((laptop.deep + phone.deep) / grand) * 100}%`, transition: "width 600ms ease" }}
        />
        <span
          className="h-full bg-[#C05B4D]"
          style={{ width: `${((laptop.dist + phone.dist) / grand) * 100}%`, transition: "width 600ms ease" }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[#94A3B8]">
        <span className="flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-[#4F7A5F]" /> Deep work {hoursLabel(laptop.deep + phone.deep)}
        </span>
        <span className="flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-[#C05B4D]" /> Distraction {hoursLabel(laptop.dist + phone.dist)}
        </span>
      </div>

      <div className="mt-4 space-y-3">
        <Row icon={Laptop} label="Laptop (ActivityWatch)" deep={laptop.deep} dist={laptop.dist} />
        <Row icon={Smartphone} label="Phone (Android sync)" deep={phone.deep} dist={phone.dist} />
      </div>

      <p className="mt-auto pt-3 text-[11px] leading-relaxed text-[#94A3B8]">
        Distraction takes precedence when both devices overlap, so focus + distraction never exceed elapsed time.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ bio-energy */

function BioEnergyCard({ dash }: { dash: DashboardResponse }) {
  const { hud, energy } = dash;
  const size = 132;
  const stroke = 10;
  const r = (size - stroke) / 2 - 3;
  const c = 2 * Math.PI * r;
  const balance = hud.intake_kcal - energy.blended_tdee_kcal;
  const pct = Math.min(1, Math.max(0, hud.intake_kcal / Math.max(1, energy.blended_tdee_kcal)));
  const proteinPct = Math.min(100, (hud.protein_g / Math.max(1, hud.target_protein_g)) * 100);

  return (
    <div className="os-card flex flex-col p-4">
      <div className="flex items-start justify-between">
        <div>
          <span className="ui-label">Bio-energy</span>
          <p className="mt-0.5 text-[12px] text-[#64748B]">Intake vs. approximate burn</p>
        </div>
        <span className="flex items-center gap-1 text-[10px] font-medium text-[#4F5BD5]">
          <Sparkles className="h-3 w-3" />
          {energy.is_calibrated ? "Adaptive TDEE" : "±10% est."}
        </span>
      </div>

      <div className="mt-1 flex items-center gap-3">
        <div className="relative h-[132px] w-[132px] shrink-0">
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
              style={{ transition: "stroke-dashoffset 800ms cubic-bezier(0.16,1,0.3,1)" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="mono text-[19px] font-semibold text-[#0F172A]">{nf.format(hud.intake_kcal)}</span>
            <span className="text-[9.5px] uppercase tracking-wide text-[#94A3B8]">kcal in</span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div>
            <span className="ui-label">Burn</span>
            <p className="mono text-[14px] font-semibold text-[#0F172A]">{nf.format(energy.blended_tdee_kcal)}</p>
          </div>
          <div>
            <span className="ui-label">Net</span>
            <p className={`mono text-[14px] font-semibold ${balance <= 0 ? "text-[#4F7A5F]" : "text-[#B77A1E]"}`}>
              {balance <= 0 ? "−" : "+"}
              {nf.format(Math.abs(balance))}
            </p>
          </div>
          <p className="text-[10.5px] leading-tight text-[#94A3B8]">
            {energy.is_calibrated
              ? `${energy.valid_calibration_days} valid days · ±${energy.uncertainty_pct}%`
              : "Needs 14 days to calibrate"}
          </p>
        </div>
      </div>

      <div className="mt-auto border-t border-[var(--hairline)] pt-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="flex items-center gap-1 font-medium text-[#334155]">
            <Utensils className="h-3 w-3 text-[#B77A1E]" /> Protein
          </span>
          <span className="mono text-[11px] text-[#64748B]">
            {Math.round(hud.protein_g)} / {Math.round(hud.target_protein_g)} g
          </span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#0F172A]/7">
          <span
            className="block h-full rounded-full bg-[#B77A1E]"
            style={{ width: `${proteinPct}%`, transition: "width 600ms ease" }}
          />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ screen */

export function TodayApp({
  dash,
  onChanged,
}: {
  dash: DashboardResponse;
  onChanged: () => void | Promise<void>;
}) {
  const { hud } = dash;
  const goal = dash.goals[0];
  const adherence = Math.round(hud.routine_adherence_pct);

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        <DaylightArc hud={hud} />
        <ScreenTimeSplit dash={dash} />
        <BioEnergyCard dash={dash} />
      </div>

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <div className="os-card px-3.5 py-2.5">
          <span className="ui-label">Focus ratio</span>
          <p className="mono text-[17px] font-semibold text-[#4F7A5F]">{Math.round(hud.deep_work_ratio_pct)}%</p>
        </div>
        <div className="os-card px-3.5 py-2.5">
          <span className="ui-label">Adherence</span>
          <p className="mono text-[17px] font-semibold text-[#0F172A]">{adherence}%</p>
        </div>
        <div className="os-card px-3.5 py-2.5">
          <span className="ui-label">Workout load</span>
          <p className="mono flex items-center gap-1 text-[17px] font-semibold text-[#C05B4D]">
            <Flame className="h-3.5 w-3.5" />
            {nf.format(dash.energy.eat_workout_kcal)}
            <span className="text-[10px] font-medium text-[#94A3B8]">net kcal</span>
          </p>
        </div>
        <div className="os-card px-3.5 py-2.5">
          <span className="ui-label">Steps</span>
          <p className="mono text-[17px] font-semibold text-[#0F172A]">{nf.format(dash.energy.steps_count)}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <QuickLogBar
            onLogged={async () => {
              await onChanged();
            }}
          />
        </div>

        <div className="os-card flex flex-col p-4">
          <span className="ui-label flex items-center gap-1.5">
            <Target className="h-3 w-3" /> Active goal
          </span>
          {goal ? (
            <>
              <p className="mt-1 text-[13px] font-semibold leading-snug text-[#0F172A]">{goal.title}</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#0F172A]/7">
                <span
                  className="block h-full rounded-full bg-[#4F5BD5]"
                  style={{
                    width: `${Math.min(100, Math.max(4, (goal.current_value / Math.max(goal.target_value, 1)) * 100))}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 flex justify-between text-[11px] text-[#64748B]">
                <span className="mono">{goal.current_value.toFixed(1)}</span>
                <span className="mono">{goal.target_value.toFixed(1)}</span>
              </div>
              <p className="mt-auto pt-2 text-[11px] leading-relaxed text-[#94A3B8]">
                Required velocity {goal.required_velocity > 0 ? "+" : ""}
                {goal.required_velocity}/wk · currently {goal.current_velocity > 0 ? "+" : ""}
                {goal.current_velocity}/wk · due {goal.deadline_date}
              </p>
            </>
          ) : (
            <p className="mt-2 text-[12px] text-[#94A3B8]">No goal tracked yet. Add one from the local API.</p>
          )}
        </div>
      </div>
    </div>
  );
}
