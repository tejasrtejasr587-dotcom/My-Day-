"""Deterministic 5-minute RULES.yaml evaluator (zero idle LLM token burn)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from pydantic_ai.models import Model

from backend.agent.config_loader import ConfigLoader
from backend.agent.gatekeeper import AutonomyGatekeeper
from backend.agent.runtime import AgentRuntime
from backend.engines.time_utils import get_zone, local_hhmm_to_utc, parse_utc_iso


def is_within_quiet_hours(now_local: datetime, quiet_cfg: dict[str, Any]) -> bool:
    """Midnight-safe quiet-hours check (e.g., 23:30 to 06:30)."""
    if not quiet_cfg or not quiet_cfg.get("enabled", False):
        return False
    start_s = str(quiet_cfg.get("start") or "23:30")
    end_s = str(quiet_cfg.get("end") or "06:30")
    cur_hhmm = now_local.strftime("%H:%M")
    if start_s <= end_s:
        return start_s <= cur_hhmm < end_s
    return cur_hhmm >= start_s or cur_hhmm < end_s


class AgentScheduler:
    """Evaluates RULES.yaml conditions deterministically against SQLite before invoking LLM."""

    def __init__(
        self,
        repo: Any,
        config_loader: ConfigLoader,
        gatekeeper: AutonomyGatekeeper,
        runtime: AgentRuntime,
    ) -> None:
        self.repo = repo
        self.config_loader = config_loader
        self.gatekeeper = gatekeeper
        self.runtime = runtime

    def evaluate_condition(self, trigger: dict[str, Any], now_utc: datetime) -> tuple[bool, str]:
        """Pure-Python deterministic condition check against SQLite."""
        cond = trigger.get("condition", {}) or {}
        ctype = str(cond.get("type") or "")
        profile = self.repo.get_profile()
        tz = get_zone(profile.timezone)
        now_local = now_utc.astimezone(tz)
        today_local = now_local.date()

        if ctype == "time_window":
            start_hhmm = str(cond.get("start_hhmm") or "07:00")
            end_hhmm = str(cond.get("end_hhmm") or "10:00")
            cur_hhmm = now_local.strftime("%H:%M")
            in_win = (
                (start_hhmm <= cur_hhmm <= end_hhmm)
                if start_hhmm <= end_hhmm
                else (cur_hhmm >= start_hhmm or cur_hhmm <= end_hhmm)
            )
            if not in_win:
                return False, f"Outside time window {start_hhmm}..{end_hhmm}"
            if cond.get("once_per_day", True) and self.gatekeeper.has_rule_run_on_date(
                str(trigger["id"]), today_local.isoformat()
            ):
                return False, "Already ran today"
            return True, f"Inside scheduled window {start_hhmm}..{end_hhmm}"

        if ctype == "distraction_minutes_recent":
            win_min = int(cond.get("window_minutes") or 60)
            thresh_min = float(cond.get("threshold_minutes") or 30)
            events = self.repo.get_events_in_utc_bounds(
                now_utc - timedelta(minutes=win_min),
                now_utc,
                clip_to_bounds=True,
            )
            dist_sec = sum(ev.duration_sec for ev in events if ev.category == "distraction")
            dist_min = dist_sec / 60.0
            if dist_min >= thresh_min:
                return True, f"Recent distraction {dist_min:.1f}m >= {thresh_min:.0f}m in last {win_min}m"
            return False, f"Recent distraction {dist_min:.1f}m < {thresh_min:.0f}m"

        if ctype == "protein_pct_below_after_hour":
            after_hr = int(cond.get("after_hour_local") or 16)
            min_pct = float(cond.get("min_protein_pct") or 55)
            if now_local.hour < after_hr:
                return False, f"Before {after_hr}:00 local"
            hud = self.repo.compute_daylight_hud(today_local, now_utc=now_utc)
            pct = (hud.protein_g / max(1.0, hud.target_protein_g)) * 100.0
            if pct < min_pct:
                return True, f"Protein at {pct:.1f}% (< {min_pct:.0f}%)"
            return False, f"Protein at {pct:.1f}% (>= {min_pct:.0f}%)"

        if ctype == "wake_drift_minutes_gte":
            thresh = float(cond.get("threshold_minutes") or 35)
            events = self.repo.get_timeline_events_for_local_date(today_local, profile.timezone)
            target_wake_utc = local_hhmm_to_utc(today_local, profile.target_wake_time, profile.timezone)
            for ev in events:
                if ev.category == "routine" and ev.metadata.get("routine_type") == "wake":
                    drift = (parse_utc_iso(ev.start_time) - target_wake_utc).total_seconds() / 60.0
                    if drift >= thresh:
                        return True, f"Wake drift +{drift:.0f}m >= {thresh:.0f}m"
                    return False, f"Wake drift {drift:+.0f}m < {thresh:.0f}m"
            return False, "No wake event logged today"

        return False, f"Unknown condition type '{ctype}'"

    async def evaluate_all(
        self,
        now_utc: datetime | None = None,
        model_override: Model | None = None,
    ) -> dict[str, Any]:
        """Evaluate every trigger in RULES.yaml; invoke AgentRuntime only when fired & within budget."""
        eval_utc = now_utc or datetime.now(timezone.utc)
        rules = self.config_loader.load_rules()
        profile = self.repo.get_profile()
        tz = get_zone(profile.timezone)
        now_local = eval_utc.astimezone(tz)
        today_str = now_local.date().isoformat()

        if is_within_quiet_hours(now_local, rules.get("quiet_hours", {})):
            return {"evaluated": 0, "fired": [], "skipped_reason": "quiet_hours"}

        max_runs = int(rules.get("max_daily_agent_runs") or 12)
        runs_today = self.gatekeeper.get_today_run_count(today_str)
        if runs_today >= max_runs:
            return {"evaluated": 0, "fired": [], "skipped_reason": f"daily_budget_reached ({runs_today}/{max_runs})"}

        triggers = rules.get("triggers", []) or []
        fired_runs: list[dict[str, Any]] = []
        checked: list[dict[str, Any]] = []

        for trig in triggers:
            trig_id = str(trig.get("id") or "")
            if not trig.get("enabled", True):
                checked.append({"id": trig_id, "fired": False, "reason": "disabled"})
                continue

            cooldown_min = int(trig.get("cooldown_minutes") or 60)
            last_run = self.gatekeeper.get_last_rule_run_utc(trig_id)
            if last_run is not None and (eval_utc - last_run).total_seconds() < cooldown_min * 60:
                checked.append({"id": trig_id, "fired": False, "reason": "cooldown_active"})
                continue

            matched, reason = self.evaluate_condition(trig, eval_utc)
            checked.append({"id": trig_id, "fired": matched, "reason": reason})
            if not matched:
                continue

            if runs_today >= max_runs:
                break

            skill_name = str(trig.get("skill") or "morning-briefing")
            autonomy = str(trig.get("autonomy") or rules.get("autonomy_defaults", {}).get("default_level", "L1_NOTIFY"))
            prompt = f"Rule '{trig_id}' fired deterministically: {reason}. Execute your playbook concisely."
            res = await self.runtime.run_skill(
                skill_name=skill_name,
                user_prompt=prompt,
                trigger_id=trig_id,
                trigger_source="scheduler",
                autonomy_override=autonomy,
                model_override=model_override,
            )
            fired_runs.append({"rule_id": trig_id, "reason": reason, **res})
            runs_today += 1

        return {"evaluated": len(checked), "checked": checked, "fired": fired_runs}
