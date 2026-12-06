"""Optional Screenpipe deep-context desktop OCR collector (localhost:3030/search)."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import httpx

from backend.collectors.base import (
    BaseCollector,
    CollectorSyncResult,
    PrivacyFilterConfig,
    apply_privacy_filter,
)
from backend.config import settings
from backend.db.repository import make_dedup_key
from backend.engines.time_utils import format_utc_iso, parse_utc_iso
from backend.schemas.models import LifeEventCreate
from backend.telemetry.activitywatch_poller import classify_window_event


class ScreenpipeCollector(BaseCollector):
    collector_id = "screenpipe"
    display_name = "Screenpipe Deep-Context OCR"
    default_enabled = False
    default_interval_sec = 180

    def __init__(self, base_url: str | None = None) -> None:
        self.base_url = (base_url or settings.screenpipe_url).rstrip("/")

    async def sync(
        self,
        repo: Any,
        privacy: PrivacyFilterConfig,
        now_utc: datetime,
        config: dict[str, Any],
    ) -> CollectorSyncResult:
        url = str(config.get("base_url") or self.base_url).rstrip("/")
        lookback = now_utc - timedelta(minutes=30)

        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(
                    f"{url}/search",
                    params={
                        "limit": 20,
                        "content_type": "ocr",
                        "start_time": format_utc_iso(lookback),
                        "end_time": format_utc_iso(now_utc),
                    },
                )
                resp.raise_for_status()
                payload = resp.json()

            items = payload.get("data", []) if isinstance(payload, dict) else []
            to_insert: list[LifeEventCreate] = []
            skipped_privacy = 0

            for entry in items:
                content = entry.get("content", {}) if isinstance(entry, dict) else {}
                app = str(content.get("app_name") or "Screenpipe")
                win_name = str(content.get("window_name") or "")
                ocr_text = str(content.get("text") or "")[:240]
                ts_raw = str(content.get("timestamp") or format_utc_iso(now_utc))

                allowed, clean_app, clean_title = apply_privacy_filter(
                    app, f"{win_name} {ocr_text}".strip(), privacy, now_utc
                )
                if not allowed:
                    skipped_privacy += 1
                    continue

                cat, load, _ = classify_window_event(clean_app, win_name)
                s_dt = parse_utc_iso(ts_raw)
                e_dt = s_dt + timedelta(minutes=2)
                s_iso = format_utc_iso(s_dt)
                dkey = make_dedup_key("screenpipe", clean_app, s_iso)

                label = f"{clean_app} — {win_name[:48]} [OCR]".strip()
                to_insert.append(
                    LifeEventCreate(
                        dedup_key=dkey,
                        start_time=s_iso,
                        end_time=format_utc_iso(e_dt),
                        source="laptop",
                        category=cat,
                        label=label if clean_title != "[REDACTED]" else f"{clean_app} — [REDACTED]",
                        cognitive_load=load,
                        metadata={
                            "app": clean_app,
                            "window_name": "[REDACTED]" if clean_title == "[REDACTED]" else win_name[:120],
                            "ocr_excerpt": "[REDACTED]" if clean_title == "[REDACTED]" else ocr_text,
                            "collector": "screenpipe",
                        },
                    )
                )

            ingested = 0
            if to_insert:
                async with repo.db.get_async_lock():
                    for ev in to_insert:
                        _, dup = repo.create_life_event(ev, ignore_duplicate=True)
                        if not dup:
                            ingested += 1

            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="live",
                ingested_count=ingested,
                skipped_filtered=skipped_privacy,
                note=f"Fetched {len(items)} Screenpipe OCR frames",
            )
        except Exception as exc:
            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="offline",
                ingested_count=0,
                note=f"Screenpipe unreachable at {url} ({exc})",
                error=str(exc),
            )
