import tomllib
from pathlib import Path

from engine.version import ENGINE_VERSION

PYPROJECT = Path(__file__).resolve().parent.parent / "pyproject.toml"


def test_engine_version_matches_pyproject() -> None:
    project = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))["project"]

    assert f"engine-{project['version']}" == ENGINE_VERSION
