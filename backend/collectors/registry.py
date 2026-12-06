"""CollectorRegistry managing enabled state, intervals, sync status, and privacy filtering."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from backend.collectors.activitywatch_collector import ActivityWatchCollector
from backend.collectors.base import (
    BaseCollector,
    CollectorStatus,
    CollectorSyncResult,
    PrivacyFilterConfig,
)
from backend.collectors.mcp_external_collector import McpExternalCollector
from backend.collectors.mobile_collector import MobileCompanionCollector
from backend.collectors.screenpipe_collector import ScreenpipeCollector
from backend.engines.time_utils import format_utc_iso, parse_utc_iso


class CollectorRegistry:
    """Central registry orchestrating modular collectors and pre-DB privacy filtering."""

    def __init__(self, repo: Any, config_loader: Any) -> None:
        self.repo = repo
        self.config_loader = config_loader
        self.collectors: dict[str, BaseCollector] = {
            "activitywatch": ActivityWatchCollector(),
            "screenpipe": ScreenpipeCollector(),
            "mobile": MobileCompanionCollector(),
            "mcp_external": McpExternalCollector(config_loader.mcp_servers_path),
        }
        self.ensure_state_rows()

    def ensure_state_rows(self) -> None:
        with self.repo.db.connection() as conn:
            for cid, col in self.collectors.items():
                existing = conn.execute("SELECT id FROM collector_state WHERE id = ?", (cid,)).fetchone()
                if existing is None:
                    conn.execute(
                        """
                        INSERT INTO collector_state
                        (id, name, enabled, interval_seconds, last_status, config_json)
                        VALUES (?, ?, ?, ?, 'idle', '{}')
                        """,
                        (cid, col.display_name, 1 if col.default_enabled else 0, col.default_interval_sec),
                    )

    def list_statuses(self) -> list[CollectorStatus]:
        self.ensure_state_rows()
        with self.repo.db.connection(readonly=True) as conn:
            rows = conn.execute("SELECT * FROM collector_state ORDER BY id ASC").fetchall()
        out: list[CollectorStatus] = []
        for r in rows:
            out.append(
                CollectorStatus(
                    id=r["id"],
                    name=r["name"],
                    enabled=bool(r["enabled"]),
                    interval_seconds=int(r["interval_seconds"]),
                    last_sync_utc=r["last_sync_utc"],
                    last_status=r["last_status"],
                    last_ingested_count=int(r["last_ingested_count"]),
                    error_count=int(r["error_count"]),
                    last_error=r["last_error"],
                    config=json.loads(r["config_json"] or "{}"),
                )
            )
        return out

    def get_status(self, collector_id: str) -> CollectorStatus | None:
        return next((c for c in self.list_statuses() if c.id == collector_id), None)

    def update_collector(
        self,
        collector_id: str,
        enabled: bool | None = None,
        interval_seconds: int | None = None,
        config: dict[str, Any] | None = None,
    ) -> CollectorStatus | None:
        current = self.get_status(collector_id)
        if current is None:
            return None
        new_enabled = current.enabled if enabled is None else enabled
        new_interval = current.interval_seconds if interval_seconds is None else max(15, interval_seconds)
        new_cfg = current.config if config is None else config

        with self.repo.db.connection() as conn:
            conn.execute(
                """
                UPDATE collector_state
                SET enabled = ?, interval_seconds = ?, config_json = ?
                WHERE id = ?
                """,
                (1 if new_enabled else 0, new_interval, json.dumps(new_cfg), collector_id),
            )
        return self.get_status(collector_id)

    def get_privacy_config(self) -> PrivacyFilterConfig:
        rules = self.config_loader.load_rules()
        raw = rules.get("privacy", {}) if isinstance(rules, dict) else {}
        return PrivacyFilterConfig(
            blocked_apps=list(raw.get("blocked_apps", [])),
            redacted_title_keywords=list(raw.get("redacted_title_keywords", [])),
            privacy_pause_until=raw.get("privacy_pause_until"),
        )

    async def sync_collector(self, collector_id: str) -> CollectorSyncResult:
        col = self.collectors.get(collector_id)
        status = self.get_status(collector_id)
        if col is None or status is None:
            return CollectorSyncResult(collector_id=collector_id, status="error", error="Unknown collector")

        now_utc = datetime.now(timezone.utc)
        privacy = self.get_privacy_config()

        if privacy.privacy_pause_until:
            try:
                if now_utc < parse_utc_iso(privacy.privacy_pause_until):
                    self._record_sync(collector_id, "paused", 0, None, now_utc)
                    return CollectorSyncResult(
                        collector_id=collector_id,
                        status="paused",
                        note=f"Privacy pause active until {privacy.privacy_pause_until}",
                    )
            except Exception:
                pass

        # Run network I/O outside SQLite lock; collector acquires lock only for DB writes
        result = await col.sync(self.repo, privacy, now_utc, status.config)
        self._record_sync(
            collector_id,
            result.status,
            result.ingested_count,
            result.error,
            now_utc,
        )
        return result

    async def sync_due_collectors(self, force: bool = False) -> list[CollectorSyncResult]:
        now_utc = datetime.now(timezone.utc)
        results: list[CollectorSyncResult] = []
        for st in self.list_statuses():
            if not st.enabled:
                continue
            if not force and st.last_sync_utc:
                try:
                    elapsed = (now_utc - parse_utc_iso(st.last_sync_utc)).total_seconds()
                    if elapsed < st.interval_seconds:
                        continue
                except Exception:
                    pass
            results.append(await self.sync_collector(st.id))
        return results

    def _record_sync(
        self,
        collector_id: str,
        status_label: str,
        ingested: int,
        error: str | None,
        now_utc: datetime,
    ) -> None:
        now_iso = format_utc_iso(now_utc)
        with self.repo.db.connection() as conn:
            if error:
                conn.execute(
                    """
                    UPDATE collector_state
                    SET last_sync_utc = ?, last_status = ?, last_ingested_count = ?,
                        error_count = error_count + 1, last_error = ?
                    WHERE id = ?
                    """,
                    (now_iso, status_label, ingested, error[:400], collector_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE collector_state
                    SET last_sync_utc = ?, last_status = ?, last_ingested_count = ?,
                        last_error = NULL
                    WHERE id = ?
                    """,
                    (now_iso, status_label, ingested, collector_id),
                )
