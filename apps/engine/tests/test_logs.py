import json
import logging
import sys

import pytest

from engine.logs import JsonFormatter, configure_logging


def _record(
    name: str = "engine",
    msg: str = "hello %s",
    args: tuple[object, ...] = ("world",),
    level: int = logging.INFO,
) -> logging.LogRecord:
    return logging.LogRecord(name, level, __file__, 1, msg, args, None)


def test_formats_one_json_object_per_line() -> None:
    record = _record()
    record.run_id = "abc"

    line = JsonFormatter().format(record)

    assert "\n" not in line
    entry = json.loads(line)
    assert entry["level"] == "info"
    assert entry["service"] == "engine"
    assert entry["logger"] == "engine"
    assert entry["msg"] == "hello world"
    assert entry["run_id"] == "abc"
    assert entry["time"].endswith("+00:00")
    assert "args" not in entry
    assert "pathname" not in entry


def test_exception_stays_on_one_line() -> None:
    try:
        raise ValueError("bad input")
    except ValueError:
        record = logging.LogRecord(
            "engine", logging.ERROR, __file__, 1, "failed", None, sys.exc_info()
        )

    line = JsonFormatter().format(record)

    assert "\n" not in line
    assert "ValueError: bad input" in json.loads(line)["exc_info"]


def test_uvicorn_access_record_gets_fields() -> None:
    record = _record(
        name="uvicorn.access",
        msg='%s - "%s %s HTTP/%s" %d',
        args=("127.0.0.1:50000", "GET", "/health", "1.1", 200),
    )
    record.color_message = "coloured text"

    entry = json.loads(JsonFormatter().format(record))

    assert entry["msg"] == '127.0.0.1:50000 - "GET /health HTTP/1.1" 200'
    assert entry["method"] == "GET"
    assert entry["path"] == "/health"
    assert entry["status"] == 200
    assert "color_message" not in entry


@pytest.mark.usefixtures("restore_logging")
def test_uvicorn_logs_go_to_the_json_handler(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging("info")

    logging.getLogger("uvicorn.error").info("Started server process [%d]", 1)
    logging.getLogger("engine").debug("not shown at level info")

    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 1
    entry = json.loads(lines[0])
    assert entry["logger"] == "uvicorn.error"
    assert entry["msg"] == "Started server process [1]"
