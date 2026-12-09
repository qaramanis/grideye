"""Engine settings (CLAUDE.md §9): environment variables only, validated at start-up.

The engine reads no .env file. Docker Compose (or the shell) sets the environment.
All names start with ENGINE_. ENGINE_PORT is not an engine setting: Compose uses it
for the host port, so the listen port is ENGINE_BIND_PORT.
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LogLevel = Literal["debug", "info", "warning", "error", "critical"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ENGINE_", frozen=True)

    log_level: LogLevel = Field(
        default="info",
        description="ENGINE_LOG_LEVEL: lowest level that the engine logs. Not case-sensitive.",
    )
    bind_host: str = Field(
        default="127.0.0.1",
        min_length=1,
        description="ENGINE_BIND_HOST: address that the server listens on. The image sets 0.0.0.0.",
    )
    bind_port: int = Field(
        default=8000,
        ge=1,
        le=65535,
        description="ENGINE_BIND_PORT: port that the server listens on (container port 8000).",
    )

    @field_validator("log_level", mode="before")
    @classmethod
    def _lower_case_level(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Settings from the environment, read once for each process."""
    return Settings()
