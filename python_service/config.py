from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv


def _as_optional_float(value: Optional[str], default: float) -> float:
    if value in (None, ""):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _as_optional_int(value: Optional[str], default: int) -> int:
    if value in (None, ""):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


@dataclass
class LLMSettings:
    provider: str
    api_key: str
    base_url: str
    model: str
    temperature: float
    max_tokens: int
    enabled: bool


@dataclass
class NewsSettings:
    provider: str
    tavily_api_key: str
    enabled: bool


@dataclass
class ServiceSettings:
    host: str
    port: int


@dataclass
class Settings:
    llm: LLMSettings
    news: NewsSettings
    service: ServiceSettings


def load_settings() -> Settings:
    project_root = Path(__file__).resolve().parent.parent
    env_path = project_root / ".env"
    if env_path.exists():
        load_dotenv(env_path)

    preferred_base_url = os.getenv("LLM_BASE_URL")
    preferred_api_key = os.getenv("LLM_API_KEY")
    preferred_model = os.getenv("LLM_MODEL")

    dashscope_base_url = os.getenv("DASHSCOPE_BASE_URL")
    dashscope_api_key = os.getenv("DASHSCOPE_API_KEY")
    deepseek_base_url = os.getenv("DEEPSEEK_BASE_URL")
    deepseek_api_key = os.getenv("DEEPSEEK_API_KEY")

    llm_base_url = preferred_base_url or ""
    llm_api_key = preferred_api_key or ""
    llm_model = preferred_model or "qwen-max"
    llm_provider = "custom"

    if not llm_api_key or not llm_base_url:
        if dashscope_api_key and dashscope_base_url:
            llm_base_url = dashscope_base_url
            llm_api_key = dashscope_api_key
            llm_model = preferred_model or "qwen-max"
            llm_provider = "dashscope"
        elif deepseek_api_key and deepseek_base_url:
            llm_base_url = deepseek_base_url
            llm_api_key = deepseek_api_key
            llm_model = preferred_model or "deepseek-chat"
            llm_provider = "deepseek"

    return Settings(
        llm=LLMSettings(
            provider=llm_provider,
            api_key=llm_api_key,
            base_url=llm_base_url,
            model=llm_model,
            temperature=_as_optional_float(os.getenv("LLM_TEMPERATURE"), 0.3),
            max_tokens=_as_optional_int(os.getenv("LLM_MAX_TOKENS"), 1800),
            enabled=bool(llm_api_key and llm_base_url),
        ),
        news=NewsSettings(
            provider=os.getenv("NEWS_PROVIDER") or "tavily",
            tavily_api_key=os.getenv("TAVILY_API_KEY") or "",
            enabled=bool(os.getenv("TAVILY_API_KEY")),
        ),
        service=ServiceSettings(
            host=os.getenv("PYTHON_SERVICE_HOST") or "127.0.0.1",
            port=_as_optional_int(os.getenv("PYTHON_SERVICE_PORT"), 8765),
        ),
    )
