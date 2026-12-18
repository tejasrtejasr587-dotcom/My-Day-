"""Secret masking, redaction, and LAN auth helpers shared across the backend."""

from __future__ import annotations

import hmac
import os
import re
from typing import Any, Iterable

from backend.config import settings

MASK_PREFIX = "••••"

_SECRET_ENV_VARS = (
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "LLM_API_KEY",
    "MYDAY_SYNC_TOKEN",
    "API_KEY",
)

_COMMON_KEY_PATTERN = re.compile(
    r"(sk-ant-[A-Za-z0-9_\-]{8,}|sk-[A-Za-z0-9_\-]{8,}|AIza[0-9A-Za-z_\-]{20,}"
    r"|gsk_[A-Za-z0-9]{16,}|xai-[A-Za-z0-9_\-]{8,})"
)

_SENSITIVE_KEY_PATTERN = re.compile(
    r"(api[_-]?key|token|secret|password|authorization|credential)", re.IGNORECASE
)

_registered_secrets: set[str] = set()


def mask_secret(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    if len(raw) <= 4:
        return MASK_PREFIX
    return f"{MASK_PREFIX}{raw[-4:]}"


def is_masked_placeholder(value: str | None) -> bool:
    raw = (value or "").strip()
    if not raw:
        return True
    return raw == "***" or raw.startswith(MASK_PREFIX) or raw.startswith("****")


def register_secret(value: str | None) -> None:
    raw = (value or "").strip()
    if len(raw) >= 4:
        _registered_secrets.add(raw)


def forget_secret(value: str | None) -> None:
    raw = (value or "").strip()
    _registered_secrets.discard(raw)


def configured_sync_token() -> str:
    return (settings.myday_sync_token or os.environ.get("MYDAY_SYNC_TOKEN", "") or "").strip()


def tokens_match(provided: str | None, expected: str | None) -> bool:
    supplied = (provided or "").strip()
    wanted = (expected or "").strip()
    if not supplied or not wanted:
        return False
    return hmac.compare_digest(supplied.encode("utf-8"), wanted.encode("utf-8"))


def is_loopback_host(host: str | None) -> bool:
    value = (host or "").strip().lower()
    if value.startswith("[") and value.endswith("]"):
        value = value[1:-1]
    if value in ("", "localhost", "testclient", "testserver"):
        return True
    if value == "::1" or value == "localhost.localdomain":
        return True
    if value.startswith("127."):
        return True
    return False


def is_lan_exposed(request: Any) -> bool:
    bind_host = (
        getattr(settings, "myday_bind_host", "") or os.environ.get("MYDAY_BIND_HOST", "") or ""
    ).strip()
    if bind_host and not is_loopback_host(bind_host):
        return True

    scope = getattr(request, "scope", None) or {}
    server = scope.get("server")
    if server:
        host = server[0] if isinstance(server, (tuple, list)) else str(server)
        if host and not is_loopback_host(host):
            return True

    client = getattr(request, "client", None)
    client_host = getattr(client, "host", None) if client is not None else None
    if client_host and not is_loopback_host(client_host):
        return True
    return False


def collect_secret_values(extra: Iterable[str] = ()) -> list[str]:
    values: set[str] = set(_registered_secrets)
    for candidate in (
        getattr(settings, "llm_api_key", ""),
        getattr(settings, "myday_sync_token", ""),
        configured_sync_token(),
    ):
        if candidate:
            values.add(str(candidate).strip())
    for env_name in _SECRET_ENV_VARS:
        env_value = os.environ.get(env_name, "").strip()
        if env_value:
            values.add(env_value)
    for candidate in extra:
        if candidate:
            values.add(str(candidate).strip())
    return sorted((v for v in values if len(v) >= 4), key=len, reverse=True)


def redact_secrets(text: str | None, extra: Iterable[str] = ()) -> str | None:
    if text is None:
        return None
    out = str(text)
    for secret in collect_secret_values(extra):
        if secret in out:
            out = out.replace(secret, mask_secret(secret))
    return _COMMON_KEY_PATTERN.sub(lambda match: mask_secret(match.group(0)), out)


def redact_obj(obj: Any, extra: Iterable[str] = ()) -> Any:
    if isinstance(obj, dict):
        result: dict[Any, Any] = {}
        for key, value in obj.items():
            if key == "api_key_masked":
                result[key] = value
            elif key == "api_key":
                if isinstance(value, str) and is_masked_placeholder(value):
                    result[key] = ""
                else:
                    result[key] = mask_secret(value) if isinstance(value, str) else ""
            elif (
                isinstance(key, str)
                and _SENSITIVE_KEY_PATTERN.search(key)
                and isinstance(value, str)
                and value.strip()
            ):
                result[key] = mask_secret(value)
            else:
                result[key] = redact_obj(value, extra)
        return result
    if isinstance(obj, (list, tuple)):
        return [redact_obj(item, extra) for item in obj]
    if isinstance(obj, str):
        return redact_secrets(obj, extra)
    return obj


def public_model_config(cfg: Any) -> dict[str, Any]:
    key = (getattr(cfg, "api_key", "") or "").strip()
    return {
        "provider": getattr(cfg, "provider", ""),
        "model_name": getattr(cfg, "model_name", ""),
        "base_url": getattr(cfg, "base_url", ""),
        "api_key": "",
        "has_api_key": bool(key),
        "api_key_masked": mask_secret(key),
    }
