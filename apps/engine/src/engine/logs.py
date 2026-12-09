"""JSON logs (CLAUDE.md §9): one JSON object for each line on stdout.

The uvicorn loggers have no handlers of their own. Their records go to the root
handler, so the server and access logs are JSON lines too.
"""

import json
import logging
import logging.config
from datetime import UTC, datetime
from typing import Any

# Attributes that every LogRecord has. Other attributes come from `extra=` and go into the line.
# uvicorn adds `color_message` for its own colour formatter: we drop it.
_RECORD_ATTRIBUTES = frozenset(logging.LogRecord("", 0, "", 0, "", None, None).__dict__) | {
    "message",
    "asctime",
    "color_message",
}

# uvicorn.access logs '%s - "%s %s HTTP/%s" %d' with these arguments.
_ACCESS_FIELDS = ("client", "method", "path", "http_version", "status")

_UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, tz=UTC).isoformat(
                timespec="milliseconds"
            ),
            "level": record.levelname.lower(),
            "service": "engine",
            "logger": record.name,
            "msg": record.getMessage(),
        }
        if (
            record.name == "uvicorn.access"
            and isinstance(record.args, tuple)
            and len(record.args) == len(_ACCESS_FIELDS)
        ):
            entry.update(zip(_ACCESS_FIELDS, record.args, strict=True))
        for key, value in record.__dict__.items():
            if key not in _RECORD_ATTRIBUTES and key not in entry:
                entry[key] = value
        if record.exc_info:
            entry["exc_info"] = self.formatException(record.exc_info)
        if record.stack_info:
            entry["stack_info"] = self.formatStack(record.stack_info)
        return json.dumps(entry, default=str, ensure_ascii=False)


def logging_config(level: str) -> dict[str, Any]:
    """dictConfig for the engine process: one JSON handler on the root logger."""
    level_name = level.upper()
    return {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {"json": {"()": JsonFormatter}},
        "handlers": {
            "stdout": {
                "class": "logging.StreamHandler",
                "formatter": "json",
                "stream": "ext://sys.stdout",
            }
        },
        "root": {"level": level_name, "handlers": ["stdout"]},
        "loggers": {
            name: {"level": level_name, "handlers": [], "propagate": True}
            for name in _UVICORN_LOGGERS
        },
    }


def configure_logging(level: str) -> None:
    logging.config.dictConfig(logging_config(level))
