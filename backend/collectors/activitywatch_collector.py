"""ActivityWatch REST collector with AFK intersection, simulator fallback, and privacy filtering."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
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
from backend.engines.time_utils import format_utc_iso, get_zone
from backend.schemas.models import LifeEventCreate
from backend.telemetry.activitywatch_poller import (
    classify_window_event,
    intersect_window_with_not_afk,
)


class ActivityWatchCollector(BaseCollector):
    collector_id = "activitywatch"
    display_name = "ActivityWatch Desktop Watcher"
    default_enabled = True
    default_interval_sec = 60

    def __init__(self, base_url: str | None = None) -> None:
        self.base_url = (base_url or settings.activitywatch_url).rstrip("/")

    async def sync(
        self,
        repo: Any,
        privacy: PrivacyFilterConfig,
        now_utc: datetime,
        config: dict[str, Any],
    ) -> CollectorSyncResult:
        url = str(config.get("base_url") or self.base_url).rstrip("/")
        lookback_start = now_utc - timedelta(hours=6)

        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                b_resp = await client.get(f"{url}/api/0/buckets/")
                b_resp.raise_for_status()
                buckets: dict[str, Any] = b_resp.json()

                win_bucket = next((bid for bid in buckets if bid.startswith("aw-watcher-window")), None)
                afk_bucket = next((bid for bid in buckets if bid.startswith("aw-watcher-afk")), None)
                if win_bucket is None:
                    raise RuntimeError("No aw-watcher-window bucket found")

                params = {"start": format_utc_iso(lookback_start), "end": format_utc_iso(now_utc)}
                w_resp = await client.get(f"{url}/api/0/buckets/{win_bucket}/events", params=params)
                w_resp.raise_for_status()
                win_events = w_resp.json()

                afk_events: list[dict[str, Any]] = []
                if afk_bucket:
                    a_resp = await client.get(f"{url}/api/0/buckets/{afk_bucket}/events", params=params)
                    if a_resp.status_code == 200:
                        afk_events = a_resp.json()

            filtered_spans = intersect_window_with_not_afk(win_events, afk_events)
            events_to_write: list[LifeEventCreate] = []
            skipped_privacy = 0

            for s_dt, e_dt, app, title in filtered_spans:
                allowed, clean_app, clean_title = apply_privacy_filter(app, title, privacy, now_utc)
                if not allowed:
                    skipped_privacy += 1
                    continue
                cat, load, label = classify_window_event(clean_app, clean_title)
                s_iso = format_utc_iso(s_dt)
                dkey = make_dedup_key("aw", win_bucket, s_iso, clean_app)
                events_to_write.append(
                    LifeEventCreate(
                        dedup_key=dkey,
                        start_time=s_iso,
                        end_time=format_utc_iso(e_dt),
                        source="laptop",
                        category=cat,
                        label=label,
                        cognitive_load=load,
                        metadata={"app": clean_app, "title": clean_title, "bucket": win_bucket},
                    )
                )

            ingested = 0
            if events_to_write:
                async with repo.db.get_async_lock():
                    for ev in events_to_write:
                        _, dup = repo.create_life_event(ev, ignore_duplicate=True)
                        if not dup:
                            ingested += 1

            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="live",
                ingested_count=ingested,
                skipped_filtered=skipped_privacy,
                note=f"Synced {ingested} events from {win_bucket}",
            )

        except Exception as exc:
            generate_sim = bool(config.get("enable_simulator_fallback", True))
            ingested = 0
            skipped_privacy = 0
            if generate_sim:
                profile = repo.get_profile()
                tz = get_zone(profile.timezone)
                local_now = now_utc.astimezone(tz)
                slot_minute = (local_now.minute // 20) * 20
                slot_end = local_now.replace(minute=slot_minute, second=0, microsecond=0)
                slot_start = slot_end - timedelta(minutes=20)
                samples = [
                    ("Code.exe", "My-Day — agent runtime", "deep_work", 2),
                    ("WindowsTerminal.exe", "pytest — behavioral twin", "deep_work", 2),
                    ("msedge.exe", "USDA FoodData Central Reference", "deep_work", 1),
                    ("msedge.exe", "YouTube — Desk Setup Tour", "distraction", -1),
                ]
                idx = (local_now.hour * 3 + (slot_minute // 20)) % len(samples)
                app, title, cat, load = samples[idx]
                allowed, clean_app, clean_title = apply_privacy_filter(app, title, privacy, now_utc)
                if allowed:
                    s_iso = format_utc_iso(slot_start.astimezone(timezone.utc))
                    e_iso = format_utc_iso(slot_end.astimezone(timezone.utc))
                    dkey = make_dedup_key("aw_sim", s_iso)
                    async with repo.db.get_async_lock():
                        _, dup = repo.create_life_event(
                            LifeEventCreate(
                                dedup_key=dkey,
                                start_time=s_iso,
                                end_time=e_iso,
                                source="laptop",
                                category=cat,  # type: ignore[arg-type]
                                label=f"{clean_app} — {clean_title} [Sim]",
                                cognitive_load=load,
                                metadata={"app": clean_app, "title": clean_title, "simulated": True},
                            ),
                            ignore_duplicate=True,
                        )
                        if not dup:
                            ingested = 1
                else:
                    skipped_privacy = 1

            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="simulator",
                ingested_count=ingested,
                skipped_filtered=skipped_privacy,
                note=f"ActivityWatch offline ({exc}); Windows simulator active",
            )
