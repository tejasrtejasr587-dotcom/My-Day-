"""Android Companion & Health Connect status tracker collector."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from backend.collectors.base import BaseCollector, CollectorSyncResult, PrivacyFilterConfig


class MobileCompanionCollector(BaseCollector):
    collector_id = "mobile"
    display_name = "Android UsageStats & Health Connect"
    default_enabled = True
    default_interval_sec = 300

    async def sync(
        self,
        repo: Any,
        privacy: PrivacyFilterConfig,
        now_utc: datetime,
        config: dict[str, Any],
    ) -> CollectorSyncResult:
        with repo.db.connection(readonly=True) as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, MAX(start_time) AS latest
                FROM life_events
                WHERE source IN ('android', 'health_connect')
                """
            ).fetchone()
        cnt = int(row["cnt"] or 0) if row else 0
        latest = row["latest"] if row else None
        return CollectorSyncResult(
            collector_id=self.collector_id,
            status="live" if cnt > 0 else "idle",
            ingested_count=cnt,
            note=(
                f"Tracking {cnt} mobile/Health Connect records (latest: {latest})"
                if cnt > 0
                else "Ready for companion batches at POST /api/v1/ingest/mobile"
            ),
        )
