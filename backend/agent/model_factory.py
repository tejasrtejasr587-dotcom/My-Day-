"""Provider-agnostic Pydantic AI model factory supporting Gemini, Anthropic, OpenAI, Ollama, Custom Proxy, and TestModel."""

from __future__ import annotations

from pydantic_ai.models import Model
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.providers.openai import OpenAIProvider

from backend.agent.config_loader import AgentModelConfig


def resolve_pydantic_ai_model(cfg: AgentModelConfig) -> Model | None:
    """
    Resolve user-selected provider configuration into a Pydantic AI Model.
    Returns `None` when a cloud provider lacks an API key so the runtime can
    fall back cleanly to deterministic offline execution.
    """
    provider = (cfg.provider or "openai").strip().lower()
    api_key = (cfg.api_key or "").strip()
    model_name = (cfg.model_name or "").strip()
    base_url = (cfg.base_url or "").strip()

    if provider == "test":
        return TestModel()

    if provider == "ollama":
        url = base_url or "http://localhost:11434/v1"
        return OpenAIChatModel(
            model_name or "llama3.2",
            provider=OpenAIProvider(base_url=url, api_key=api_key or "ollama"),
        )

    if provider == "custom":
        if not base_url:
            return None
        return OpenAIChatModel(
            model_name or "gpt-4o-mini",
            provider=OpenAIProvider(base_url=base_url, api_key=api_key or "local-proxy"),
        )

    if provider == "gemini":
        if not api_key:
            return None
        return GoogleModel(
            model_name or "gemini-2.5-flash",
            provider=GoogleProvider(api_key=api_key),
        )

    if provider == "anthropic":
        if not api_key:
            return None
        return AnthropicModel(
            model_name or "claude-3-5-sonnet-latest",
            provider=AnthropicProvider(api_key=api_key),
        )

    # Default: OpenAI
    if not api_key:
        return None
    return OpenAIChatModel(
        model_name or "gpt-4o-mini",
        provider=OpenAIProvider(base_url=base_url or "https://api.openai.com/v1", api_key=api_key),
    )
