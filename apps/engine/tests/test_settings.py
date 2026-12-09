import pytest
from pydantic import ValidationError

from engine.settings import Settings


@pytest.fixture(autouse=True)
def _clean_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("ENGINE_LOG_LEVEL", "ENGINE_BIND_HOST", "ENGINE_BIND_PORT"):
        monkeypatch.delenv(name, raising=False)


def test_defaults() -> None:
    settings = Settings()

    assert settings.log_level == "info"
    assert settings.bind_host == "127.0.0.1"
    assert settings.bind_port == 8000


def test_reads_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_LOG_LEVEL", "DEBUG")
    monkeypatch.setenv("ENGINE_BIND_HOST", "0.0.0.0")  # noqa: S104 (the container value)
    monkeypatch.setenv("ENGINE_BIND_PORT", "9000")

    settings = Settings()

    assert settings.log_level == "debug"
    assert settings.bind_host == "0.0.0.0"  # noqa: S104
    assert settings.bind_port == 9000


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("ENGINE_LOG_LEVEL", "verbose"),
        ("ENGINE_BIND_PORT", "0"),
        ("ENGINE_BIND_PORT", "70000"),
        ("ENGINE_BIND_PORT", "eight"),
        ("ENGINE_BIND_HOST", ""),
    ],
)
def test_rejects_invalid_values(monkeypatch: pytest.MonkeyPatch, name: str, value: str) -> None:
    monkeypatch.setenv(name, value)

    with pytest.raises(ValidationError):
        Settings()


def test_ignores_other_engine_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    # Compose and .env use these names for other things (host port, database role).
    monkeypatch.setenv("ENGINE_PORT", "18000")
    monkeypatch.setenv("ENGINE_RO_PASSWORD", "not-an-engine-setting")

    assert Settings().bind_port == 8000
