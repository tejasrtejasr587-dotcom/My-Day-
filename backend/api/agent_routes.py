"""REST API routes for Collectors, Privacy Filter, Agent Inbox, Approvals, and Agent Studio."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.agent.config_loader import ConfigLoader
from backend.agent.gatekeeper import AutonomyGatekeeper
from backend.agent.runtime import AgentRuntime
from backend.agent.scheduler import AgentScheduler
from backend.collectors.registry import CollectorRegistry
from backend.engines.time_utils import get_zone
from backend.security import public_model_config, redact_obj, redact_secrets

agent_router = APIRouter(prefix="/api/v1")


def _registry(request: Request) -> CollectorRegistry:
    return request.app.state.collector_registry


def _cfg(request: Request) -> ConfigLoader:
    return request.app.state.config_loader


def _gatekeeper(request: Request) -> AutonomyGatekeeper:
    return request.app.state.gatekeeper


def _runtime(request: Request) -> AgentRuntime:
    return request.app.state.agent_runtime


def _scheduler(request: Request) -> AgentScheduler:
    return request.app.state.agent_scheduler


class CollectorPatchRequest(BaseModel):
    enabled: bool | None = None
    interval_seconds: int | None = Field(default=None, ge=15, le=86400)
    config: dict[str, Any] | None = None


class PrivacyUpdateRequest(BaseModel):
    blocked_apps: list[str]
    redacted_title_keywords: list[str]
    privacy_pause_until: str | None = None


class MarkdownUpdateRequest(BaseModel):
    content: str


class ModelConfigUpdateRequest(BaseModel):
    provider: str | None = None
    model_name: str | None = None
    base_url: str | None = None
    api_key: str | None = None
    clear_api_key: bool | None = None


class RulesUpdateRequest(BaseModel):
    rules: dict[str, Any]


class McpServersUpdateRequest(BaseModel):
    servers: list[dict[str, Any]]


class SkillUpsertRequest(BaseModel):
    name: str
    description: str = ""
    enabled: bool = True
    allowed_tools: list[str] = Field(default_factory=list)
    default_autonomy: str = "L1_NOTIFY"
    instructions: str = ""


class ApprovalDecisionRequest(BaseModel):
    decision: str  # "approve" | "reject"
    edited_payload: dict[str, Any] | None = None
    note: str | None = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


class RunSkillRequest(BaseModel):
    prompt: str = "Execute this playbook concisely using today's live metrics."
    autonomy_override: str | None = None


# ---------- Collectors & Privacy ----------

@agent_router.get("/collectors")
def list_collectors(request: Request) -> dict[str, Any]:
    reg = _registry(request)
    return {
        "collectors": [c.model_dump() for c in reg.list_statuses()],
        "privacy": reg.get_privacy_config().model_dump(),
    }


@agent_router.patch("/collectors/{collector_id}")
def patch_collector(
    request: Request, collector_id: str, body: CollectorPatchRequest
) -> dict[str, Any]:
    updated = _registry(request).update_collector(
        collector_id,
        enabled=body.enabled,
        interval_seconds=body.interval_seconds,
        config=body.config,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Collector not found")
    return updated.model_dump()


@agent_router.post("/collectors/{collector_id}/sync")
async def sync_collector_now(request: Request, collector_id: str) -> dict[str, Any]:
    res = await _registry(request).sync_collector(collector_id)
    if res.error == "Unknown collector":
        raise HTTPException(status_code=404, detail="Collector not found")
    return {
        "collector_id": res.collector_id,
        "status": res.status,
        "ingested_count": res.ingested_count,
        "skipped_filtered": res.skipped_filtered,
        "note": res.note,
        "error": res.error,
    }


@agent_router.put("/privacy")
def update_privacy_rules(request: Request, body: PrivacyUpdateRequest) -> dict[str, Any]:
    loader = _cfg(request)
    rules = loader.load_rules()
    rules["privacy"] = body.model_dump()
    loader.save_rules(rules)
    return {"privacy": _registry(request).get_privacy_config().model_dump()}


# ---------- Agent Inbox, Approvals, Chat & Audit ----------

@agent_router.get("/agent/inbox")
def get_agent_inbox(request: Request) -> dict[str, Any]:
    repo = request.app.state.repo
    loader = _cfg(request)
    gk = _gatekeeper(request)
    profile = repo.get_profile()
    today_str = datetime.now(get_zone(profile.timezone)).date().isoformat()
    rules = loader.load_rules()
    max_runs = int(rules.get("max_daily_agent_runs") or 12)
    runs_today = gk.get_today_run_count(today_str)

    with repo.db.connection(readonly=True) as conn:
        notifs = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM agent_notifications ORDER BY id DESC LIMIT 40"
            ).fetchall()
        ]
        approvals = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM agent_approvals ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 40"
            ).fetchall()
        ]
        audit = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM agent_audit_log ORDER BY id DESC LIMIT 50"
            ).fetchall()
        ]

    return redact_obj(
        {
            "notifications": notifs,
            "approvals": approvals,
            "audit_log": audit,
            "budget": {"runs_today": runs_today, "max_daily_agent_runs": max_runs},
        }
    )


@agent_router.post("/agent/notifications/{notif_id}/read")
def mark_notification_read(request: Request, notif_id: int) -> dict[str, Any]:
    repo = request.app.state.repo
    with repo.db.connection() as conn:
        conn.execute("UPDATE agent_notifications SET is_read = 1 WHERE id = ?", (notif_id,))
    return {"id": notif_id, "is_read": True}


@agent_router.post("/agent/approvals/{approval_id}/resolve")
async def resolve_agent_approval(
    request: Request, approval_id: int, body: ApprovalDecisionRequest
) -> dict[str, Any]:
    if body.decision not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="decision must be 'approve' or 'reject'")
    updated = await _gatekeeper(request).resolve_approval(
        approval_id,
        decision=body.decision,
        edited_payload=body.edited_payload,
        note=body.note,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Approval proposal not found")
    return updated


@agent_router.post("/agent/chat")
async def chat_with_agent(request: Request, body: ChatRequest) -> dict[str, Any]:
    return await _runtime(request).chat_with_twin(body.message)


@agent_router.post("/agent/run-skill/{skill_name}")
async def run_skill_manually(
    request: Request, skill_name: str, body: RunSkillRequest | None = None
) -> dict[str, Any]:
    req_body = body or RunSkillRequest()
    try:
        return await _runtime(request).run_skill(
            skill_name=skill_name,
            user_prompt=req_body.prompt,
            trigger_id=f"manual:{skill_name}",
            trigger_source="manual",
            autonomy_override=req_body.autonomy_override,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=redact_secrets(str(exc)) or str(exc))


@agent_router.post("/agent/evaluate")
async def evaluate_agent_rules_now(request: Request) -> dict[str, Any]:
    return await _scheduler(request).evaluate_all()


# ---------- Agent Studio Configuration ----------

@agent_router.get("/studio/brain")
def get_studio_brain(request: Request) -> dict[str, Any]:
    loader = _cfg(request)
    return {
        "user_md": loader.read_user_md(),
        "memory_md": loader.read_memory_md(),
        "model_config": public_model_config(loader.load_model_config(include_secret=True)),
        "rules": loader.load_rules(),
        "mcp_servers": loader.load_mcp_servers(),
        "skills": [s.model_dump() for s in loader.list_skills()],
    }


@agent_router.put("/studio/user-md")
def save_user_md(request: Request, body: MarkdownUpdateRequest) -> dict[str, Any]:
    return {"user_md": _cfg(request).write_user_md(body.content)}


@agent_router.put("/studio/memory-md")
def save_memory_md(request: Request, body: MarkdownUpdateRequest) -> dict[str, Any]:
    return {"memory_md": _cfg(request).write_memory_md(body.content)}


@agent_router.put("/studio/model")
def save_model_config(request: Request, body: ModelConfigUpdateRequest) -> dict[str, Any]:
    loader = _cfg(request)
    loader.save_model_config(body.model_dump(exclude_unset=True))
    return public_model_config(loader.load_model_config(include_secret=True))


@agent_router.put("/studio/rules")
def save_rules(request: Request, body: RulesUpdateRequest) -> dict[str, Any]:
    return {"rules": _cfg(request).save_rules(body.rules)}


@agent_router.put("/studio/mcp-servers")
def save_mcp_servers(request: Request, body: McpServersUpdateRequest) -> dict[str, Any]:
    return _cfg(request).save_mcp_servers({"servers": body.servers})


@agent_router.post("/studio/skills")
def create_or_update_skill(request: Request, body: SkillUpsertRequest) -> dict[str, Any]:
    sk = _cfg(request).save_skill(
        name=body.name,
        description=body.description,
        enabled=body.enabled,
        allowed_tools=body.allowed_tools,
        default_autonomy=body.default_autonomy,
        instructions=body.instructions,
    )
    return sk.model_dump()


@agent_router.put("/studio/skills/{skill_name}")
def update_skill(request: Request, skill_name: str, body: SkillUpsertRequest) -> dict[str, Any]:
    sk = _cfg(request).save_skill(
        name=skill_name,
        description=body.description,
        enabled=body.enabled,
        allowed_tools=body.allowed_tools,
        default_autonomy=body.default_autonomy,
        instructions=body.instructions,
    )
    return sk.model_dump()


@agent_router.delete("/studio/skills/{skill_name}")
def delete_skill(request: Request, skill_name: str) -> dict[str, Any]:
    ok = _cfg(request).delete_skill(skill_name)
    if not ok:
        raise HTTPException(status_code=404, detail="Skill not found")
    return {"deleted": True, "name": skill_name}
