"""SQLite WAL connection manager and schema initialization."""

from __future__ import annotations

import asyncio
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    age INTEGER NOT NULL,
    sex TEXT NOT NULL,
    height_cm REAL NOT NULL,
    weight_kg REAL NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    target_wake_time TEXT NOT NULL,
    target_sleep_time TEXT NOT NULL,
    goal_type TEXT NOT NULL,
    target_daily_deep_work_hrs REAL NOT NULL,
    target_protein_g REAL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS life_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dedup_key TEXT UNIQUE,
    idempotency_key TEXT UNIQUE,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    source TEXT NOT NULL,
    category TEXT NOT NULL,
    label TEXT NOT NULL,
    cognitive_load INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_life_events_window
    ON life_events (start_time, end_time);

CREATE INDEX IF NOT EXISTS idx_life_events_source_start
    ON life_events (source, start_time);

CREATE TABLE IF NOT EXISTS nutrition_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    timestamp TEXT NOT NULL,
    local_date TEXT NOT NULL,
    meal_type TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    items_json TEXT NOT NULL,
    total_kcal REAL NOT NULL,
    protein_g REAL NOT NULL,
    carbs_g REAL NOT NULL,
    fat_g REAL NOT NULL,
    fiber_g REAL NOT NULL,
    is_verified INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (event_id) REFERENCES life_events(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_nutrition_local_date
    ON nutrition_logs (local_date);

CREATE TABLE IF NOT EXISTS energy_burn_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    bmr_kcal REAL NOT NULL,
    neat_steps_kcal REAL NOT NULL,
    neat_baseline_kcal REAL NOT NULL DEFAULT 0.0,
    eat_workout_kcal REAL NOT NULL,
    tef_kcal REAL NOT NULL,
    wearable_override_kcal REAL,
    wearable_active_kcal REAL,
    wearable_coverage_hours REAL,
    total_estimated_burn_kcal REAL NOT NULL,
    adaptive_tdee_kcal REAL,
    blended_tdee_kcal REAL NOT NULL DEFAULT 0.0,
    uncertainty_pct REAL NOT NULL DEFAULT 12.5,
    is_calibrated INTEGER NOT NULL DEFAULT 0,
    valid_calibration_days INTEGER NOT NULL DEFAULT 0,
    steps_count INTEGER NOT NULL DEFAULT 0,
    non_exercise_steps INTEGER NOT NULL DEFAULT 0,
    source_method TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weight_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    raw_weight_kg REAL NOT NULL,
    ewma_trend_weight_kg REAL NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    metric_type TEXT NOT NULL,
    target_value REAL NOT NULL,
    current_value REAL NOT NULL DEFAULT 0.0,
    deadline_date TEXT NOT NULL,
    current_velocity REAL NOT NULL DEFAULT 0.0,
    required_velocity REAL NOT NULL DEFAULT 0.0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collector_state (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    interval_seconds INTEGER NOT NULL DEFAULT 60,
    last_sync_utc TEXT,
    last_status TEXT NOT NULL DEFAULT 'idle',
    last_ingested_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    config_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS agent_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id TEXT,
    skill_name TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    is_read INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_notif_created
    ON agent_notifications (created_at DESC);

CREATE TABLE IF NOT EXISTS agent_approvals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id TEXT,
    skill_name TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    summary TEXT NOT NULL,
    reasoning TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    decision_note TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_agent_approvals_status
    ON agent_approvals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trigger_id TEXT NOT NULL,
    trigger_source TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    autonomy_level TEXT NOT NULL,
    model_provider TEXT NOT NULL,
    model_name TEXT NOT NULL,
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    decision TEXT NOT NULL,
    token_estimate INTEGER NOT NULL DEFAULT 0,
    details TEXT NOT NULL DEFAULT '',
    local_date TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_audit_date_rule
    ON agent_audit_log (local_date, trigger_id, created_at DESC);
"""


class DatabaseManager:
    """Thread-safe and async-safe SQLite WAL manager."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._sync_lock = threading.RLock()
        self._async_write_lock: asyncio.Lock | None = None

    def get_async_lock(self) -> asyncio.Lock:
        if self._async_write_lock is None:
            self._async_write_lock = asyncio.Lock()
        return self._async_write_lock

    @contextmanager
    def connection(self, readonly: bool = False) -> Iterator[sqlite3.Connection]:
        """Open a SQLite connection configured with mandatory WAL & FK pragmas."""
        if readonly:
            conn = sqlite3.connect(str(self.db_path), timeout=5.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            try:
                conn.execute("PRAGMA busy_timeout=5000;")
                conn.execute("PRAGMA foreign_keys=ON;")
                conn.execute("PRAGMA query_only=ON;")
                yield conn
            finally:
                conn.close()
            return

        with self._sync_lock:
            conn = sqlite3.connect(str(self.db_path), timeout=5.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            try:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute("PRAGMA synchronous=NORMAL;")
                conn.execute("PRAGMA busy_timeout=5000;")
                conn.execute("PRAGMA foreign_keys=ON;")
                conn.execute("PRAGMA temp_store=MEMORY;")
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def init_schema(self, default_timezone: str = "Asia/Kolkata") -> None:
        """Create tables, indexes, and ensure default user profile exists."""
        now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self.connection() as conn:
            conn.executescript(SCHEMA_SQL)
            # Idempotent migration for existing DBs lacking life_events.idempotency_key
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(life_events)").fetchall()}
            if "idempotency_key" not in cols:
                conn.execute("ALTER TABLE life_events ADD COLUMN idempotency_key TEXT")
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_life_events_idempotency_key ON life_events(idempotency_key)"
            )
            conn.execute(
                "UPDATE life_events SET idempotency_key = dedup_key WHERE idempotency_key IS NULL AND dedup_key IS NOT NULL"
            )
            existing = conn.execute("SELECT id FROM user_profile WHERE id = 1").fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO user_profile (
                        id, age, sex, height_cm, weight_kg, timezone,
                        target_wake_time, target_sleep_time, goal_type,
                        target_daily_deep_work_hrs, target_protein_g, updated_at
                    ) VALUES (1, 22, 'male', 175.0, 74.0, ?, '06:45', '23:15', 'cut', 5.0, 133.0, ?)
                    """,
                    (default_timezone, now_utc),
                )
