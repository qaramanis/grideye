"""`python -m engine`: start-up order, without a real server."""

import json
import os
import subprocess
import sys
from typing import Any

import pytest
import uvicorn

from engine import __main__ as entry


@pytest.mark.usefixtures("restore_logging")
def test_starts_uvicorn_with_settings_and_json_logs(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    calls: list[dict[str, Any]] = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **kwargs: calls.append(kwargs))
    monkeypatch.setenv("ENGINE_BIND_HOST", "0.0.0.0")  # noqa: S104 (the container value)
    monkeypatch.setenv("ENGINE_BIND_PORT", "8000")
    monkeypatch.setenv("ENGINE_LOG_LEVEL", "INFO")

    entry.main()

    assert calls == [
        {
            "host": "0.0.0.0",  # noqa: S104
            "port": 8000,
            "log_config": None,
            "log_level": "info",
            "server_header": False,
        }
    ]
    started = json.loads(capsys.readouterr().out.splitlines()[0])
    assert started["msg"] == "engine starting"
    assert started["bind_port"] == 8000


def test_invalid_settings_stop_the_start_with_a_json_error() -> None:
    # A new process, as in the container: the import of `engine` must not read the settings.
    environment = {**os.environ, "ENGINE_BIND_PORT": "secret-looking-value"}
    result = subprocess.run(
        [sys.executable, "-m", "engine"],
        env=environment,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )

    assert result.returncode == 1
    assert result.stderr == ""
    lines = result.stdout.splitlines()
    assert len(lines) == 1
    error_line = json.loads(lines[0])
    assert error_line["level"] == "error"
    assert error_line["msg"] == "invalid settings"
    assert error_line["problems"][0]["setting"] == "bind_port"
    assert "secret-looking-value" not in result.stdout
