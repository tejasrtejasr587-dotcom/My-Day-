"""FastAPI application entrypoint for My-Day (v0.1)."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.api.routes import router
from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase
from backend.telemetry.activitywatch_poller import ActivityWatchPoller


async def _poller_loop(app: FastAPI, stop_event: asyncio.Event) -> None:
    poll_sec = max(15, int(settings.activitywatch_poll_seconds))
    while not stop_event.is_set():
        try:
            async with app.state.repo.db.get_async_lock():
                await app.state.poller.sync_once(generate_sim_if_offline=True)
        except Exception:
            pass
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=poll_sec)
        except asyncio.TimeoutError:
            continue


def create_app(db_path: Path | None = None, enable_poller: bool = True) -> FastAPI:
    """Create configured FastAPI application."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        resolved_db = db_path or settings.db_path
        db_mgr = DatabaseManager(resolved_db)
        db_mgr.init_schema(default_timezone=settings.chronos_timezone)

        food_db = NutritionDatabase(settings.food_path)
        met_compendium = MetCompendium(settings.met_path)
        repo = ChronosRepository(db_mgr, food_db, met_compendium)
        poller = ActivityWatchPoller(repo, base_url=settings.activitywatch_url)

        app.state.db = db_mgr
        app.state.repo = repo
        app.state.poller = poller

        stop_event = asyncio.Event()
        poller_task: asyncio.Task[None] | None = None
        if enable_poller:
            poller_task = asyncio.create_task(_poller_loop(app, stop_event))

        try:
            yield
        finally:
            stop_event.set()
            if poller_task is not None:
                poller_task.cancel()
                try:
                    await poller_task
                except asyncio.CancelledError:
                    pass

    app = FastAPI(
        title="My-Day API",
        description="Local-first Personal Behavioral Twin & Life OS (Chronos OS v0.1)",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)
    return app


app = create_app()
