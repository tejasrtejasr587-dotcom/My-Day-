"""Timezone conversion, midnight-boundary clipping, and interval merging utilities."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo


def get_zone(tz_name: str) -> ZoneInfo:
    """Return a ZoneInfo object, falling back to Asia/Kolkata if invalid."""
    try:
        return ZoneInfo(tz_name)
    except Exception:
        return ZoneInfo("Asia/Kolkata")


def parse_utc_iso(ts: str) -> datetime:
    """Parse an ISO-8601 timestamp into an aware UTC datetime."""
    cleaned = ts.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_utc_iso(dt: datetime) -> str:
    """Format an aware datetime as canonical UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`)."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def local_day_bounds_utc(local_day: date, tz_name: str) -> tuple[datetime, datetime]:
    """Return `[start_utc, end_utc)` corresponding to `local_day` 00:00..24:00 in `tz_name`."""
    tz = get_zone(tz_name)
    start_local = datetime.combine(local_day, time.min, tzinfo=tz)
    end_local = start_local + timedelta(days=1)
    return start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc)


def utc_to_local_date(ts: str, tz_name: str) -> date:
    """Convert a UTC ISO-8601 timestamp to its local calendar date in `tz_name`."""
    tz = get_zone(tz_name)
    return parse_utc_iso(ts).astimezone(tz).date()


def local_hhmm_to_utc(local_day: date, hhmm: str, tz_name: str) -> datetime:
    """Convert a local HH:MM string on `local_day` into an aware UTC datetime."""
    tz = get_zone(tz_name)
    parts = hhmm.strip().split(":")
    hour = int(parts[0])
    minute = int(parts[1]) if len(parts) > 1 else 0
    local_dt = datetime.combine(local_day, time(hour=hour, minute=minute), tzinfo=tz)
    return local_dt.astimezone(timezone.utc)


def clip_interval_to_bounds(
    start_utc: datetime,
    end_utc: datetime,
    bound_start_utc: datetime,
    bound_end_utc: datetime,
) -> tuple[datetime, datetime] | None:
    """Clip `[start_utc, end_utc]` to `[bound_start_utc, bound_end_utc]` or return None."""
    clipped_start = max(start_utc, bound_start_utc)
    clipped_end = min(end_utc, bound_end_utc)
    if clipped_end <= clipped_start:
        return None
    return clipped_start, clipped_end


def merge_intervals(intervals: list[tuple[datetime, datetime]]) -> list[tuple[datetime, datetime]]:
    """Merge overlapping `[start, end]` intervals and return sorted disjoint intervals."""
    if not intervals:
        return []
    ordered = sorted((s, e) for s, e in intervals if e > s)
    if not ordered:
        return []
    merged: list[tuple[datetime, datetime]] = [ordered[0]]
    for start, end in ordered[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def total_merged_seconds(intervals: list[tuple[datetime, datetime]]) -> int:
    """Return total wall-clock seconds covered by the union of intervals."""
    return int(sum((e - s).total_seconds() for s, e in merge_intervals(intervals)))


def subtract_intervals(
    base_intervals: list[tuple[datetime, datetime]],
    subtract_list: list[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    """Subtract `subtract_list` from `base_intervals`, returning disjoint remaining intervals."""
    bases = merge_intervals(base_intervals)
    subs = merge_intervals(subtract_list)
    if not bases or not subs:
        return bases
    result: list[tuple[datetime, datetime]] = []
    for b_start, b_end in bases:
        cursor = b_start
        for s_start, s_end in subs:
            if s_end <= cursor:
                continue
            if s_start >= b_end:
                break
            if s_start > cursor:
                result.append((cursor, min(s_start, b_end)))
            cursor = max(cursor, s_end)
            if cursor >= b_end:
                break
        if cursor < b_end:
            result.append((cursor, b_end))
    return result


def compute_daylight_window(
    now_utc: datetime,
    tz_name: str,
    target_wake_hhmm: str,
    target_sleep_hhmm: str,
    actual_wake_utc: datetime | None = None,
) -> dict[str, object]:
    """
    Compute cyclic wake-to-sleep Daylight HUD timings without midnight overflow bugs.

    If `target_sleep_time <= target_wake_time` (e.g., wake 07:00, sleep 00:30),
    target sleep lands on `wake_date + 1 day`. If `now_local` is in the early pre-wake
    hours (e.g. 00:20 before 06:45 wake), anchor the active waking cycle to yesterday's wake
    if target_sleep was past midnight or user is overrunning bedtime.
    """
    tz = get_zone(tz_name)
    now_local = now_utc.astimezone(tz)
    today_local = now_local.date()

    w_h, w_m = (int(x) for x in target_wake_hhmm.split(":"))
    s_h, s_m = (int(x) for x in target_sleep_hhmm.split(":"))

    wake_t = time(w_h, w_m)
    sleep_t = time(s_h, s_m)

    # Determine the cycle's wake date.
    if actual_wake_utc is not None:
        wake_local = actual_wake_utc.astimezone(tz)
        cycle_wake_date = wake_local.date()
    else:
        # If current local time is before target wake AND target sleep is after midnight
        # (or it's between midnight and 04:00 before wake), treat as late-night overrun of yesterday.
        if now_local.time() < wake_t and (sleep_t <= wake_t or now_local.hour < 4):
            cycle_wake_date = today_local - timedelta(days=1)
        else:
            cycle_wake_date = today_local
        wake_local = datetime.combine(cycle_wake_date, wake_t, tzinfo=tz)

    sleep_date = cycle_wake_date + timedelta(days=1) if sleep_t <= wake_t else cycle_wake_date
    sleep_local = datetime.combine(sleep_date, sleep_t, tzinfo=tz)

    total_window_sec = max(3600.0, (sleep_local - wake_local).total_seconds())
    elapsed_sec = max(0.0, (now_local - wake_local).total_seconds())
    remaining_sec = max(0.0, (sleep_local - now_local).total_seconds())
    overrun_sec = max(0.0, (now_local - sleep_local).total_seconds())

    progress_pct = min(100.0, max(0.0, (elapsed_sec / total_window_sec) * 100.0))

    return {
        "local_date": today_local.isoformat(),
        "current_local_time": now_local.strftime("%H:%M"),
        "wake_time_local": wake_local.strftime("%H:%M"),
        "target_sleep_time_local": sleep_local.strftime("%H:%M"),
        "waking_hours_elapsed": round(elapsed_sec / 3600.0, 2),
        "waking_hours_remaining": round(remaining_sec / 3600.0, 2),
        "total_waking_window_hours": round(total_window_sec / 3600.0, 2),
        "daylight_progress_pct": round(progress_pct, 1),
        "is_past_bedtime": overrun_sec > 0,
        "bedtime_overrun_minutes": int(round(overrun_sec / 60.0)),
    }
