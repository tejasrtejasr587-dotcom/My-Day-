"""FastAPI application entrypoint for My-Day (v0.1 + Phase 3 Agentic OS)."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from starlette.middleware.base import BaseHTTPMiddleware

from backend.agent.config_loader import ConfigLoader
from backend.agent.gatekeeper import AutonomyGatekeeper
from backend.agent.runtime import AgentRuntime
from backend.agent.scheduler import AgentScheduler
from backend.api.agent_routes import agent_router
from backend.api.routes import router
from backend.collectors.registry import CollectorRegistry
from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase
from backend.security import (
    configured_sync_token,
    is_lan_exposed,
    redact_obj,
    redact_secrets,
    tokens_match,
)
from backend.telemetry.activitywatch_poller import ActivityWatchPoller


class LanAuthMiddleware(BaseHTTPMiddleware):
    """Protect API routes with X-MyDay-Token and fail closed when exposed on a LAN."""

    async def dispatch(self, request: Request, call_next: Any) -> Response:
        path = request.url.path
        if request.method == "OPTIONS":
            return await call_next(request)
        if path == "/api/v1/health/ping" and request.method == "GET":
            return await call_next(request)
        if not path.startswith("/api/"):
            return await call_next(request)
        expected = configured_sync_token()
        if expected:
            if not tokens_match(request.headers.get("X-MyDay-Token"), expected):
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Invalid or missing X-MyDay-Token"},
                )
        elif is_lan_exposed(request):
            return JSONResponse(
                status_code=401,
                content={
                    "detail": "X-MyDay-Token is required when My-Day is exposed on a LAN interface"
                },
            )
        return await call_next(request)


class SecretRedactionMiddleware(BaseHTTPMiddleware):
    """Redact configured secrets and common API-key patterns from every API response."""

    async def dispatch(self, request: Request, call_next: Any) -> Response:
        response = await call_next(request)
        if request.method == "HEAD" or response.status_code in (204, 304):
            return response
        body = b"".join([chunk async for chunk in response.body_iterator])
        content_type = response.headers.get("content-type", "")
        if body and "application/json" in content_type:
            try:
                parsed = json.loads(body)
                body = json.dumps(redact_obj(parsed), ensure_ascii=False).encode("utf-8")
            except Exception:
                text = body.decode("utf-8", errors="replace")
                body = (redact_secrets(text) or "").encode("utf-8")
        elif body:
            text = body.decode("utf-8", errors="replace")
            redacted = redact_secrets(text)
            if redacted != text:
                body = (redacted or "").encode("utf-8")
        headers = {
            key: value
            for key, value in response.headers.items()
            if key.lower() != "content-length"
        }
        return Response(
            content=body,
            status_code=response.status_code,
            headers=headers,
            media_type=response.media_type,
        )


async def _background_loops(app: FastAPI, stop_event: asyncio.Event) -> None:
    poll_sec = max(15, int(settings.activitywatch_poll_seconds))
    agent_interval = max(60, int(settings.agent_eval_interval_seconds))
    last_agent_eval = 0.0

    while not stop_event.is_set():
        try:
            await app.state.collector_registry.sync_due_collectors(force=False)
            aw_status = app.state.collector_registry.get_status("activitywatch")
            if aw_status is not None:
                app.state.poller.mode = "live" if aw_status.last_status == "live" else "simulator"
                app.state.poller.last_sync_utc = aw_status.last_sync_utc
                app.state.poller.last_ingested_count = aw_status.last_ingested_count
        except Exception:
            pass

        loop_time = asyncio.get_running_loop().time()
        if loop_time - last_agent_eval >= agent_interval:
            last_agent_eval = loop_time
            try:
                await app.state.agent_scheduler.evaluate_all()
            except Exception:
                pass

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=poll_sec)
        except asyncio.TimeoutError:
            continue


def create_app(
    db_path: Path | None = None,
    enable_poller: bool = True,
    config_dir: Path | None = None,
) -> FastAPI:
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

        cfg_loader = ConfigLoader(config_dir=config_dir or settings.config_dir)
        collector_registry = CollectorRegistry(repo, cfg_loader)
        gatekeeper = AutonomyGatekeeper(repo, cfg_loader)
        runtime = AgentRuntime(repo, cfg_loader, gatekeeper)
        scheduler = AgentScheduler(repo, cfg_loader, gatekeeper, runtime)

        app.state.db = db_mgr
        app.state.repo = repo
        app.state.poller = poller
        app.state.config_loader = cfg_loader
        app.state.collector_registry = collector_registry
        app.state.gatekeeper = gatekeeper
        app.state.agent_runtime = runtime
        app.state.agent_scheduler = scheduler

        stop_event = asyncio.Event()
        poller_task: asyncio.Task[None] | None = None
        if enable_poller:
            poller_task = asyncio.create_task(_background_loops(app, stop_event))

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
        description="Local-first Personal Behavioral Twin & Agentic Life OS",
        version="0.2.0",
        lifespan=lifespan,
    )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        message = redact_secrets(str(exc)) or "Internal server error"
        return JSONResponse(status_code=500, content={"detail": message})

    app.add_middleware(SecretRedactionMiddleware)
    app.add_middleware(LanAuthMiddleware)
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
    app.include_router(agent_router)
    return app


app = create_app()
