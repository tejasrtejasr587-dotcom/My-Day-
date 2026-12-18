"""File-first configuration loader bootstrapping ./config/ from ./config.templates/."""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, Field

from backend.config import settings
from backend.security import forget_secret, is_masked_placeholder, register_secret


class SkillDefinition(BaseModel):
    name: str
    description: str = ""
    enabled: bool = True
    allowed_tools: list[str] = Field(default_factory=list)
    default_autonomy: str = "L1_NOTIFY"
    instructions: str = ""
    raw_markdown: str = ""


class AgentModelConfig(BaseModel):
    provider: str = "openai"  # openai | gemini | anthropic | ollama | custom | test
    model_name: str = "gpt-4o-mini"
    base_url: str = ""
    api_key: str = ""


class ConfigLoader:
    """Manages USER.md, MEMORY.md, RULES.yaml, mcp_servers.json, skills/*.md, and LLM settings."""

    def __init__(self, config_dir: Path | None = None, templates_dir: Path | None = None) -> None:
        self.config_dir = Path(config_dir or settings.config_dir)
        self.templates_dir = Path(templates_dir or settings.config_templates_dir_path)
        self.skills_dir = self.config_dir / "skills"
        self.ensure_bootstrapped()

    @property
    def user_md_path(self) -> Path:
        return self.config_dir / "USER.md"

    @property
    def memory_md_path(self) -> Path:
        return self.config_dir / "MEMORY.md"

    @property
    def rules_yaml_path(self) -> Path:
        return self.config_dir / "RULES.yaml"

    @property
    def mcp_servers_path(self) -> Path:
        return self.config_dir / "mcp_servers.json"

    @property
    def agent_settings_path(self) -> Path:
        return self.config_dir / "agent_settings.json"

    def ensure_bootstrapped(self) -> None:
        """Copy starter templates into ./config/ if missing without overwriting user edits."""
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.skills_dir.mkdir(parents=True, exist_ok=True)

        for fname in ("USER.md", "MEMORY.md", "RULES.yaml", "mcp_servers.json"):
            dst = self.config_dir / fname
            src = self.templates_dir / fname
            if not dst.exists() and src.exists():
                shutil.copyfile(src, dst)

        tpl_skills = self.templates_dir / "skills"
        if tpl_skills.exists():
            for sk_src in tpl_skills.glob("*.md"):
                sk_dst = self.skills_dir / sk_src.name
                if not sk_dst.exists():
                    shutil.copyfile(sk_src, sk_dst)

        if not self.agent_settings_path.exists():
            default_cfg = AgentModelConfig(
                provider=settings.llm_provider,
                model_name=settings.llm_model,
                base_url=settings.llm_base_url,
                api_key="",
            )
            self.agent_settings_path.write_text(
                default_cfg.model_dump_json(indent=2), encoding="utf-8"
            )

    # ---------- Markdown Files ----------

    def read_user_md(self) -> str:
        return self.user_md_path.read_text(encoding="utf-8") if self.user_md_path.exists() else ""

    def write_user_md(self, content: str) -> str:
        self.user_md_path.write_text(content, encoding="utf-8")
        return content

    def read_memory_md(self) -> str:
        return self.memory_md_path.read_text(encoding="utf-8") if self.memory_md_path.exists() else ""

    def write_memory_md(self, content: str) -> str:
        self.memory_md_path.write_text(content, encoding="utf-8")
        return content

    def append_memory_note(self, note: str, local_date_str: str | None = None) -> str:
        stamp = local_date_str or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        clean_note = " ".join(note.strip().splitlines())[:400]
        cur = self.read_memory_md().rstrip()
        line = f"- `[{stamp}]` {clean_note}"
        updated = f"{cur}\n{line}\n" if cur else f"# Agent Behavioral Memory\n\n{line}\n"
        self.write_memory_md(updated)
        return line

    # ---------- RULES.yaml ----------

    def load_rules(self) -> dict[str, Any]:
        if not self.rules_yaml_path.exists():
            return {"autonomy_defaults": {"default_level": "L1_NOTIFY"}, "triggers": []}
        parsed = yaml.safe_load(self.rules_yaml_path.read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}

    def save_rules(self, rules_obj: dict[str, Any]) -> dict[str, Any]:
        dumped = yaml.safe_dump(rules_obj, sort_keys=False, allow_unicode=True)
        self.rules_yaml_path.write_text(dumped, encoding="utf-8")
        return self.load_rules()

    def load_rules_raw(self) -> str:
        return self.rules_yaml_path.read_text(encoding="utf-8") if self.rules_yaml_path.exists() else ""

    # ---------- MCP Servers ----------

    def load_mcp_servers(self) -> dict[str, Any]:
        if not self.mcp_servers_path.exists():
            return {"servers": []}
        return json.loads(self.mcp_servers_path.read_text(encoding="utf-8"))

    def save_mcp_servers(self, data: dict[str, Any]) -> dict[str, Any]:
        self.mcp_servers_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        return self.load_mcp_servers()

    # ---------- Agent Model Config ----------

    def load_model_config(self, include_secret: bool = True) -> AgentModelConfig:
        raw: dict[str, Any] = {}
        if self.agent_settings_path.exists():
            try:
                raw = json.loads(self.agent_settings_path.read_text(encoding="utf-8"))
            except Exception:
                raw = {}
        cfg = AgentModelConfig(
            provider=str(raw.get("provider") or settings.llm_provider or "openai"),
            model_name=str(raw.get("model_name") or settings.llm_model or "gpt-4o-mini"),
            base_url=str(raw.get("base_url") or settings.llm_base_url or ""),
            api_key=str(raw.get("api_key") or settings.llm_api_key or ""),
        )
        if cfg.api_key:
            register_secret(cfg.api_key)
        if not include_secret:
            return cfg.model_copy(update={"api_key": ""})
        return cfg

    def save_model_config(self, patch: dict[str, Any]) -> AgentModelConfig:
        current = self.load_model_config(include_secret=True)
        clear_requested = bool(patch.get("clear_api_key"))
        raw_key = patch.get("api_key")
        if clear_requested:
            forget_secret(current.api_key)
            stored_key = ""
        elif raw_key is None or (isinstance(raw_key, str) and is_masked_placeholder(raw_key)):
            # Empty string, omitted field, or masked placeholder preserves the stored key.
            stored_key = current.api_key
        else:
            stored_key = str(raw_key).strip()
            if current.api_key and current.api_key != stored_key:
                forget_secret(current.api_key)
            if stored_key:
                register_secret(stored_key)
        clean_patch = {
            k: v
            for k, v in patch.items()
            if k not in ("api_key", "clear_api_key") and v is not None
        }
        updated = current.model_copy(update={**clean_patch, "api_key": stored_key})
        self.agent_settings_path.write_text(updated.model_dump_json(indent=2), encoding="utf-8")
        return updated.model_copy(update={"api_key": ""})

    # ---------- Skills (*.md) ----------

    @staticmethod
    def _safe_skill_slug(name: str) -> str:
        slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip().lower()).strip("-")
        if not slug:
            raise ValueError("Invalid skill name")
        return slug

    @staticmethod
    def parse_skill_markdown(raw_md: str, fallback_name: str = "unnamed") -> SkillDefinition:
        stripped = raw_md.lstrip()
        if stripped.startswith("---"):
            parts = stripped.split("---", 2)
            if len(parts) == 3:
                fm = yaml.safe_load(parts[1]) or {}
                body = parts[2].strip()
                return SkillDefinition(
                    name=str(fm.get("name") or fallback_name),
                    description=str(fm.get("description") or ""),
                    enabled=bool(fm.get("enabled", True)),
                    allowed_tools=[str(t) for t in fm.get("allowed_tools", [])],
                    default_autonomy=str(fm.get("default_autonomy") or "L1_NOTIFY"),
                    instructions=body,
                    raw_markdown=raw_md,
                )
        return SkillDefinition(
            name=fallback_name,
            instructions=raw_md.strip(),
            raw_markdown=raw_md,
        )

    def list_skills(self) -> list[SkillDefinition]:
        self.skills_dir.mkdir(parents=True, exist_ok=True)
        out: list[SkillDefinition] = []
        for path in sorted(self.skills_dir.glob("*.md")):
            out.append(self.parse_skill_markdown(path.read_text(encoding="utf-8"), fallback_name=path.stem))
        return out

    def get_skill(self, skill_name: str) -> SkillDefinition | None:
        slug = self._safe_skill_slug(skill_name)
        target = self.skills_dir / f"{slug}.md"
        if target.exists():
            return self.parse_skill_markdown(target.read_text(encoding="utf-8"), fallback_name=slug)
        for sk in self.list_skills():
            if sk.name.lower() == skill_name.lower():
                return sk
        return None

    def save_skill(
        self,
        name: str,
        description: str,
        enabled: bool,
        allowed_tools: list[str],
        default_autonomy: str,
        instructions: str,
    ) -> SkillDefinition:
        slug = self._safe_skill_slug(name)
        frontmatter = yaml.safe_dump(
            {
                "name": slug,
                "description": description,
                "enabled": enabled,
                "allowed_tools": allowed_tools,
                "default_autonomy": default_autonomy,
            },
            sort_keys=False,
            allow_unicode=True,
        ).strip()
        full_md = f"---\n{frontmatter}\n---\n\n{instructions.strip()}\n"
        (self.skills_dir / f"{slug}.md").write_text(full_md, encoding="utf-8")
        return self.parse_skill_markdown(full_md, fallback_name=slug)

    def delete_skill(self, skill_name: str) -> bool:
        slug = self._safe_skill_slug(skill_name)
        target = self.skills_dir / f"{slug}.md"
        if target.exists():
            target.unlink()
            return True
        return False
