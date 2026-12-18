"""Application configuration and local-first path resolution."""

from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DEFAULT_CONFIG_DIR = BASE_DIR / "config"
DEFAULT_TEMPLATES_DIR = BASE_DIR / "config.templates"


class Settings(BaseSettings):
    """Runtime settings loaded from environment or `.env`."""

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    chronos_timezone: str = "Asia/Kolkata"
    chronos_db_path: str = str(DATA_DIR / "chronos.db")
    food_db_path: str = str(DATA_DIR / "food_db.json")
    met_db_path: str = str(DATA_DIR / "met_compendium_2024.json")
    config_dir_path: str = str(DEFAULT_CONFIG_DIR)
    config_templates_dir_path: str = str(DEFAULT_TEMPLATES_DIR)

    activitywatch_url: str = "http://localhost:5600"
    activitywatch_poll_seconds: int = 60
    screenpipe_url: str = "http://localhost:3030"
    agent_eval_interval_seconds: int = 300
    myday_sync_token: str = ""
    myday_bind_host: str = "127.0.0.1"

    llm_provider: str = "openai"  # openai | gemini | anthropic | ollama | custom | test
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"

    @property
    def db_path(self) -> Path:
        p = Path(self.chronos_db_path)
        return p if p.is_absolute() else (BASE_DIR / p).resolve()

    @property
    def food_path(self) -> Path:
        p = Path(self.food_db_path)
        return p if p.is_absolute() else (BASE_DIR / p).resolve()

    @property
    def met_path(self) -> Path:
        p = Path(self.met_db_path)
        return p if p.is_absolute() else (BASE_DIR / p).resolve()

    @property
    def config_dir(self) -> Path:
        p = Path(self.config_dir_path)
        return p if p.is_absolute() else (BASE_DIR / p).resolve()

    @property
    def templates_dir(self) -> Path:
        p = Path(self.config_templates_dir_path)
        return p if p.is_absolute() else (BASE_DIR / p).resolve()


settings = Settings()
