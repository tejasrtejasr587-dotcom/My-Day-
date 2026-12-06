"""BaseCollector contract and pre-DB Privacy Filter enforcement."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from backend.engines.time_utils import parse_utc_iso


class PrivacyFilterConfig(BaseModel):
    blocked_apps: list[str] = Field(default_factory=list)
    redacted_title_keywords: list[str] = Field(default_factory=list)
    privacy_pause_until: str | None = None


def apply_privacy_filter(
    app: str,
    title: str,
    privacy: PrivacyFilterConfig,
    now_utc: datetime,
) -> tuple[bool, str, str]:
    """
    Filter or redact raw telemetry BEFORE persistence or LLM prompting.

    Returns `(allowed, filtered_app, filtered_title)`:
    - If `privacy_pause_until` is active or `app` matches `blocked_apps`, returns `(False, app, title)`.
    - If `title` contains any `redacted_title_keywords`, replaces title with `[REDACTED]`.
    """
    if privacy.privacy_pause_until:
        try:
            pause_dt = parse_utc_iso(privacy.privacy_pause_until)
            if now_utc < pause_dt:
                return False, app, title
        except Exception:
            pass

    app_low = (app or "").lower()
    title_low = (title or "").lower()

    for blocked in privacy.blocked_apps:
        tok = blocked.strip().lower()
        if tok and (tok in app_low or tok in title_low):
            return False, app, title

    for kw in privacy.redacted_title_keywords:
        tok = kw.strip().lower()
        if tok and tok in title_low:
            return True, app, "[REDACTED]"

    return True, app, title


@dataclass
class CollectorSyncResult:
    collector_id: str
    status: str  # "live" | "simulator" | "idle" | "offline" | "paused" | "error"
    ingested_count: int = 0
    skipped_filtered: int = 0
    note: str = ""
    error: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


class CollectorStatus(BaseModel):
    id: str
    name: str
    enabled: bool
    interval_seconds: int
    last_sync_utc: str | None = None
    last_status: str = "idle"
    last_ingested_count: int = 0
    error_count: int = 0
    last_error: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)


class BaseCollector(ABC):
    """Abstract base class for pluggable local/external collectors."""

    collector_id: str
    display_name: str
    default_enabled: bool = True
    default_interval_sec: int = 60

    @abstractmethod
    async def sync(
        self,
        repo: Any,
        privacy: PrivacyFilterConfig,
        now_utc: datetime,
        config: dict[str, Any],
    ) -> CollectorSyncResult:
        """Fetch external/local events, filter via `privacy`, and persist cleanly."""
