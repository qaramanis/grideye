from pathlib import Path

from engine.app import create_app
from engine.openapi import openapi_json
from engine.settings import Settings
from engine.version import ENGINE_VERSION

OPENAPI_FILE = Path(__file__).resolve().parent.parent / "openapi.json"


def test_openapi_json_is_current() -> None:
    expected = openapi_json(create_app(Settings()))

    assert OPENAPI_FILE.read_text(encoding="utf-8") == expected, (
        "openapi.json is old. Run: uv run python scripts/export_openapi.py"
    )


def test_openapi_json_is_stable() -> None:
    first = openapi_json(create_app(Settings()))
    second = openapi_json(create_app(Settings()))

    assert first == second
    assert first.endswith("}\n")
    assert f'"version": "{ENGINE_VERSION}"' in first
    assert '"/health"' in first
