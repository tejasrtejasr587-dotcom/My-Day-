"""Autonomy Gatekeeper enforcing L1_NOTIFY, L2_APPROVE, L3_AUTO, skill tool whitelists, and SQLite audit logging."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from backend.agent.config_loader import ConfigLoader, SkillDefinition
from backend.engines.time_utils import format_utc_iso, get_zone
from backend.schemas.models import LifeEventCreate
from backend.security import redact_obj, redact_secrets


class AutonomyGatekeeper:
    """Deterministic policy enforcer between LLM tool requests and real mutations."""

    def __init__(self, repo: Any, config_loader: ConfigLoader) -> None:
        self.repo = repo
        self.config_loader = config_loader

    @staticmethod
    def is_tool_whitelisted(skill: SkillDefinition, tool_name: str) -> bool:
        return tool_name in skill.allowed_tools

    async def execute_or_queue_action(
        self,
        rule_id: str,
        skill: SkillDefinition,
        autonomy_level: str,
        tool_name: str,
        summary: str,
        reasoning: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """
        Enforce skill whitelist and L1/L2/L3 policy before any side effect occurs.
        """
        if not self.is_tool_whitelisted(skill, tool_name):
            return {
                "status": "denied",
                "reason": f"Tool '{tool_name}' is not whitelisted in skill '{skill.name}'.",
            }

        now_iso = format_utc_iso(datetime.now(timezone.utc))

        # L1_NOTIFY or create_nudge -> creates non-mutating notification card
        if tool_name == "create_nudge":
            severity = str(payload.get("severity") or "info")
            body = str(payload.get("body") or summary)
            with self.repo.db.connection() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO agent_notifications
                    (rule_id, skill_name, title, body, severity, is_read, metadata_json, created_at)
                    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                    """,
                    (rule_id, skill.name, summary[:140], body[:1000], severity, json.dumps(payload), now_iso),
                )
                notif_id = int(cur.lastrowid)
            return {"status": "notified", "notification_id": notif_id, "summary": summary}

        # Any other mutating action at L1_NOTIFY downgrades safely to a notification
        if autonomy_level == "L1_NOTIFY":
            with self.repo.db.connection() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO agent_notifications
                    (rule_id, skill_name, title, body, severity, is_read, metadata_json, created_at)
                    VALUES (?, ?, ?, ?, 'info', 0, ?, ?)
                    """,
                    (
                        rule_id,
                        skill.name,
                        f"[Suggestion] {summary[:120]}",
                        f"{reasoning}\n\n(Not executed because autonomy is L1_NOTIFY.)",
                        json.dumps({"tool_name": tool_name, "payload": payload}),
                        now_iso,
                    ),
                )
                notif_id = int(cur.lastrowid)
            return {"status": "downgraded_to_l1", "notification_id": notif_id}

        # L2_APPROVE -> strictly queued in agent_approvals; NEVER executes until human click!
        if autonomy_level == "L2_APPROVE":
            with self.repo.db.connection() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO agent_approvals
                    (rule_id, skill_name, tool_name, summary, reasoning, payload_json, status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
                    """,
                    (
                        rule_id,
                        skill.name,
                        tool_name,
                        summary[:200],
                        reasoning[:1000],
                        json.dumps(payload),
                        now_iso,
                    ),
                )
                approval_id = int(cur.lastrowid)
            return {
                "status": "pending_approval",
                "approval_id": approval_id,
                "message": "Queued for user approval in Inbox.",
            }

        # L3_AUTO -> immediate execution allowed only when explicitly permitted
        if autonomy_level == "L3_AUTO":
            rules = self.config_loader.load_rules()
            defaults = rules.get("autonomy_defaults", {}) if isinstance(rules, dict) else {}
            if tool_name == "append_memory_note" and not defaults.get("allow_auto_memory_append", False):
                # Safety escalation to L2 if global auto-memory append is disabled
                return await self.execute_or_queue_action(
                    rule_id, skill, "L2_APPROVE", tool_name, summary, reasoning, payload
                )
            if tool_name == "log_quick_entry" and not defaults.get("allow_auto_quick_log", False):
                return await self.execute_or_queue_action(
                    rule_id, skill, "L2_APPROVE", tool_name, summary, reasoning, payload
                )
            exec_res = await self._execute_tool_payload(tool_name, payload)
            return {"status": "executed_l3", "result": exec_res}

        return {"status": "denied", "reason": f"Unknown autonomy level '{autonomy_level}'"}

    async def _execute_tool_payload(self, tool_name: str, payload: dict[str, Any]) -> dict[str, Any]:
        profile = self.repo.get_profile()
        tz = get_zone(profile.timezone)
        now_utc = datetime.now(timezone.utc)
        today_str = now_utc.astimezone(tz).date().isoformat()

        if tool_name == "propose_schedule_adjustment":
            title = str(payload.get("title") or "Deep Work Reset Block")
            duration_min = max(15, min(180, int(payload.get("duration_min") or 45)))
            category = str(payload.get("category") or "deep_work")
            if category not in ("deep_work", "routine", "workout", "college"):
                category = "deep_work"
            start_dt = now_utc + timedelta(minutes=5)
            end_dt = start_dt + timedelta(minutes=duration_min)
            ev, _ = self.repo.create_life_event(
                LifeEventCreate(
                    start_time=format_utc_iso(start_dt),
                    end_time=format_utc_iso(end_dt),
                    source="quick_log",
                    category=category,  # type: ignore[arg-type]
                    label=f"[Agent Scheduled] {title}",
                    cognitive_load=2 if category == "deep_work" else 1,
                    metadata={"agent_scheduled": True, "duration_min": duration_min},
                ),
                ignore_duplicate=False,
            )
            return {"created_event_id": ev.id if ev else None, "label": title, "duration_min": duration_min}

        if tool_name == "append_memory_note":
            note = str(payload.get("note") or "")
            line = self.config_loader.append_memory_note(note, local_date_str=today_str)
            return {"appended_line": line}

        if tool_name == "log_quick_entry":
            text = str(payload.get("text") or "")
            if not text.strip():
                return {"error": "Empty quick entry text"}
            async with self.repo.db.get_async_lock():
                res = await self.repo.process_quick_log(raw_text=text)
            return {"summary": res.summary_message, "events": len(res.created_events)}

        return {"error": f"Unsupported execution tool: {tool_name}"}

    async def resolve_approval(
        self,
        approval_id: int,
        decision: str,
        edited_payload: dict[str, Any] | None = None,
        note: str | None = None,
    ) -> dict[str, Any] | None:
        with self.repo.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM agent_approvals WHERE id = ?", (approval_id,)).fetchone()
        if row is None:
            return None
        if row["status"] != "pending":
            return dict(row)

        now_iso = format_utc_iso(datetime.now(timezone.utc))
        payload = edited_payload if edited_payload is not None else json.loads(row["payload_json"])
        tool_name = row["tool_name"]

        if decision == "approve":
            exec_res = await self._execute_tool_payload(tool_name, payload)
            final_status = "executed"
            with self.repo.db.connection() as conn:
                conn.execute(
                    """
                    UPDATE agent_approvals
                    SET status = ?, payload_json = ?, decision_note = ?, resolved_at = ?
                    WHERE id = ?
                    """,
                    (final_status, json.dumps(payload), note, now_iso, approval_id),
                )
                updated = dict(conn.execute("SELECT * FROM agent_approvals WHERE id = ?", (approval_id,)).fetchone())
            self.record_audit(
                trigger_id=row["rule_id"] or f"approval:{approval_id}",
                trigger_source="approval",
                skill_name=row["skill_name"],
                autonomy_level="L2_APPROVE",
                model_provider="human",
                model_name="user-approved",
                tool_calls=[tool_name],
                decision="executed",
                token_estimate=0,
                details=json.dumps(exec_res),
            )
            return updated

        with self.repo.db.connection() as conn:
            conn.execute(
                """
                UPDATE agent_approvals
                SET status = 'rejected', decision_note = ?, resolved_at = ?
                WHERE id = ?
                """,
                (note, now_iso, approval_id),
            )
            updated = dict(conn.execute("SELECT * FROM agent_approvals WHERE id = ?", (approval_id,)).fetchone())
        self.record_audit(
            trigger_id=row["rule_id"] or f"approval:{approval_id}",
            trigger_source="approval",
            skill_name=row["skill_name"],
            autonomy_level="L2_APPROVE",
            model_provider="human",
            model_name="user-rejected",
            tool_calls=[tool_name],
            decision="rejected",
            token_estimate=0,
            details=note or "Rejected by user",
        )
        return updated

    def record_audit(
        self,
        trigger_id: str,
        trigger_source: str,
        skill_name: str,
        autonomy_level: str,
        model_provider: str,
        model_name: str,
        tool_calls: list[str],
        decision: str,
        token_estimate: int = 0,
        details: str = "",
    ) -> int:
        profile = self.repo.get_profile()
        tz = get_zone(profile.timezone)
        now_utc = datetime.now(timezone.utc)
        local_date = now_utc.astimezone(tz).date().isoformat()
        now_iso = format_utc_iso(now_utc)
        safe_tool_calls = redact_obj(list(tool_calls))
        safe_details = redact_secrets(details) or ""
        with self.repo.db.connection() as conn:
            cur = conn.execute(
                """
                INSERT INTO agent_audit_log (
                    trigger_id, trigger_source, skill_name, autonomy_level,
                    model_provider, model_name, tool_calls_json, decision,
                    token_estimate, details, local_date, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    redact_secrets(trigger_id) or trigger_id,
                    trigger_source,
                    skill_name,
                    autonomy_level,
                    model_provider,
                    model_name,
                    json.dumps(safe_tool_calls),
                    decision,
                    token_estimate,
                    safe_details[:1000],
                    local_date,
                    now_iso,
                ),
            )
            return int(cur.lastrowid)

    def get_today_run_count(self, local_date_str: str) -> int:
        with self.repo.db.connection(readonly=True) as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt FROM agent_audit_log
                WHERE local_date = ? AND trigger_source IN ('scheduler', 'manual')
                """,
                (local_date_str,),
            ).fetchone()
        return int(row["cnt"] or 0) if row else 0

    def get_last_rule_run_utc(self, rule_id: str) -> datetime | None:
        with self.repo.db.connection(readonly=True) as conn:
            row = conn.execute(
                """
                SELECT created_at FROM agent_audit_log
                WHERE trigger_id = ?
                ORDER BY id DESC LIMIT 1
                """,
                (rule_id,),
            ).fetchone()
        if row is None:
            return None
        from backend.engines.time_utils import parse_utc_iso

        return parse_utc_iso(row["created_at"])

    def has_rule_run_on_date(self, rule_id: str, local_date_str: str) -> bool:
        with self.repo.db.connection(readonly=True) as conn:
            row = conn.execute(
                "SELECT 1 FROM agent_audit_log WHERE trigger_id = ? AND local_date = ? LIMIT 1",
                (rule_id, local_date_str),
            ).fetchone()
        return row is not None
