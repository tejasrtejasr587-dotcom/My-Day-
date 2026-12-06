"""ActivityWatch REST poller with AFK intersection and lightweight Windows mock fallback."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from backend.config import settings
from backend.db.repository import ChronosRepository, make_dedup_key
from backend.engines.time_utils import (
    format_utc_iso,
    get_zone,
    merge_intervals,
    parse_utc_iso,
)
from backend.schemas.models import CategoryType, LifeEventCreate

DEEP_WORK_KEYWORDS = (
    "code",
    "vscode",
    "cursor",
    "pycharm",
    "intellij",
    "terminal",
    "powershell",
    "windowsterminal",
    "obsidian",
    "notion",
    "github",
    "localhost",
    "stackoverflow",
    "python",
    "fastapi",
    "docs",
    "arxiv",
    "figma",
    "acrobat",
    "word",
    "excel",
)

DISTRACTION_KEYWORDS = (
    "youtube",
    "netflix",
    "reddit",
    "twitter",
    "x.com",
    "instagram",
    "twitch",
    "discord",
    "steam",
    "spotify",
    "primevideo",
    "hotstar",
    "shorts",
    "reels",
)

COLLEGE_KEYWORDS = (
    "zoom",
    "teams",
    "classroom",
    "moodle",
    "canvas",
    "lecture",
    "coursera",
    "meet.google",
)


def classify_window_event(app: str, title: str) -> tuple[CategoryType, int, str]:
    """Deterministically categorize an active desktop window into behavioral category & cognitive load."""
    combined = f"{app} {title}".lower()
    if any(k in combined for k in DISTRACTION_KEYWORDS):
        clean_app = app or "Browser"
        return "distraction", -1, f"{clean_app} — {title[:48]}".strip(" —")
    if any(k in combined for k in COLLEGE_KEYWORDS):
        return "college", 1, f"{app} — {title[:48]}".strip(" —")
    if any(k in combined for k in DEEP_WORK_KEYWORDS):
        return "deep_work", 2, f"{app} — {title[:48]}".strip(" —")
    return "routine", 0, f"{app} — {title[:48]}".strip(" —")


def intersect_window_with_not_afk(
    window_events: list[dict[str, Any]],
    afk_events: list[dict[str, Any]],
) -> list[tuple[datetime, datetime, str, str]]:
    """
    Intersect raw ActivityWatch window events with `status == 'not-afk'` intervals
    so idle time when the user steps away from the laptop is never counted as Deep Work.
    """
    not_afk_spans: list[tuple[datetime, datetime]] = []
    for ae in afk_events:
        if ae.get("data", {}).get("status") != "not-afk":
            continue
        dur = float(ae.get("duration") or 0.0)
        if dur <= 0:
            continue
        s = parse_utc_iso(ae["timestamp"])
        not_afk_spans.append((s, s + timedelta(seconds=dur)))

    merged_not_afk = merge_intervals(not_afk_spans)
    # If no AFK bucket is available at all, fall back to raw window intervals > 5s
    use_afk_filter = len(afk_events) > 0

    accepted: list[tuple[datetime, datetime, str, str]] = []
    for we in window_events:
        dur = float(we.get("duration") or 0.0)
        if dur < 10.0:
            continue
        ws = parse_utc_iso(we["timestamp"])
        we_end = ws + timedelta(seconds=dur)
        data = we.get("data", {})
        app = str(data.get("app") or "Desktop")
        title = str(data.get("title") or app)

        if not use_afk_filter:
            accepted.append((ws, we_end, app, title))
            continue

        for as_start, as_end in merged_not_afk:
            if as_end <= ws:
                continue
            if as_start >= we_end:
                break
            overlap_s = max(ws, as_start)
            overlap_e = min(we_end, as_end)
            if (overlap_e - overlap_s).total_seconds() >= 10.0:
                accepted.append((overlap_s, overlap_e, app, title))

    return accepted


class ActivityWatchPoller:
    """Polls local ActivityWatch REST API (localhost:5600) with built-in simulator fallback."""

    def __init__(self, repo: ChronosRepository, base_url: str | None = None) -> None:
        self.repo = repo
        self.base_url = (base_url or settings.activitywatch_url).rstrip("/")
        self.mode: str = "simulator"
        self.last_sync_utc: str | None = None
        self.last_ingested_count: int = 0
        self.last_error: str | None = None

    async def sync_once(self, generate_sim_if_offline: bool = True) -> dict[str, Any]:
        """Try polling ActivityWatch; if unreachable, optionally emit a lightweight simulated slot."""
        now_utc = datetime.now(timezone.utc)
        lookback_start = now_utc - timedelta(hours=6)

        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                b_resp = await client.get(f"{self.base_url}/api/0/buckets/")
                b_resp.raise_for_status()
                buckets: dict[str, Any] = b_resp.json()

                win_bucket = next((bid for bid in buckets if bid.startswith("aw-watcher-window")), None)
                afk_bucket = next((bid for bid in buckets if bid.startswith("aw-watcher-afk")), None)

                if win_bucket is None:
                    raise RuntimeError("No aw-watcher-window bucket found")

                params = {
                    "start": format_utc_iso(lookback_start),
                    "end": format_utc_iso(now_utc),
                }
                w_resp = await client.get(f"{self.base_url}/api/0/buckets/{win_bucket}/events", params=params)
                w_resp.raise_for_status()
                win_events = w_resp.json()

                afk_events: list[dict[str, Any]] = []
                if afk_bucket:
                    a_resp = await client.get(f"{self.base_url}/api/0/buckets/{afk_bucket}/events", params=params)
                    if a_resp.status_code == 200:
                        afk_events = a_resp.json()

            filtered = intersect_window_with_not_afk(win_events, afk_events)
            ingested = 0
            for s_dt, e_dt, app, title in filtered:
                cat, load, label = classify_window_event(app, title)
                s_iso = format_utc_iso(s_dt)
                dkey = make_dedup_key("aw", win_bucket, s_iso, app)
                _, dup = self.repo.create_life_event(
                    LifeEventCreate(
                        dedup_key=dkey,
                        start_time=s_iso,
                        end_time=format_utc_iso(e_dt),
                        source="laptop",
                        category=cat,
                        label=label,
                        cognitive_load=load,
                        metadata={"app": app, "title": title, "bucket": win_bucket},
                    ),
                    ignore_duplicate=True,
                )
                if not dup:
                    ingested += 1

            self.mode = "live"
            self.last_sync_utc = format_utc_iso(now_utc)
            self.last_ingested_count = ingested
            self.last_error = None
            return {"mode": "live", "ingested": ingested, "last_sync_utc": self.last_sync_utc}

        except Exception as exc:
            self.mode = "simulator"
            self.last_error = str(exc)
            ingested = 0
            if generate_sim_if_offline:
                ingested = self._emit_lightweight_simulator_block(now_utc)
            self.last_sync_utc = format_utc_iso(now_utc)
            self.last_ingested_count = ingested
            return {
                "mode": "simulator",
                "ingested": ingested,
                "last_sync_utc": self.last_sync_utc,
                "note": "ActivityWatch offline; Windows simulator active",
            }

    def _emit_lightweight_simulator_block(self, now_utc: datetime) -> int:
        """
        Emit an idempotent simulated active-window block for the current 20-minute slot
        so the dashboard remains responsive even when ActivityWatch isn't installed.
        """
        profile = self.repo.get_profile()
        tz = get_zone(profile.timezone)
        local_now = now_utc.astimezone(tz)
        slot_minute = (local_now.minute // 20) * 20
        slot_end = local_now.replace(minute=slot_minute, second=0, microsecond=0)
        slot_start = slot_end - timedelta(minutes=20)

        samples = [
            ("Code.exe", "My-Day — energy_engine.py", "deep_work", 2),
            ("WindowsTerminal.exe", "pytest — behavioral twin", "deep_work", 2),
            ("msedge.exe", "USDA FoodData Central Reference", "deep_work", 1),
            ("msedge.exe", "YouTube — Desk Setup Tour", "distraction", -1),
        ]
        idx = (local_now.hour * 3 + (slot_minute // 20)) % len(samples)
        app, title, cat, load = samples[idx]
        s_iso = format_utc_iso(slot_start.astimezone(timezone.utc))
        e_iso = format_utc_iso(slot_end.astimezone(timezone.utc))
        dkey = make_dedup_key("aw_sim", s_iso)

        _, dup = self.repo.create_life_event(
            LifeEventCreate(
                dedup_key=dkey,
                start_time=s_iso,
                end_time=e_iso,
                source="laptop",
                category=cat,  # type: ignore[arg-type]
                label=f"{app} — {title} [Sim]",
                cognitive_load=load,
                metadata={"app": app, "title": title, "simulated": True},
            ),
            ignore_duplicate=True,
        )
        return 0 if dup else 1

    def status_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "activitywatch_url": self.base_url,
            "last_sync_utc": self.last_sync_utc,
            "last_ingested_count": self.last_ingested_count,
        }
