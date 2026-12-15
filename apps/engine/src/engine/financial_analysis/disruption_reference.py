"""Read pinned Cost of Disruption inputs without calling live providers."""

import csv
import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

REFERENCE_VINTAGE = "2026-12-09"
MOCK_FILE = "mock_project_assumptions.json"
MACRO_FILE = f"ecb_macro_asof_{REFERENCE_VINTAGE}.csv"
BENCHMARK_FILE = "benchmarks.csv"


def _directory() -> Path:
    configured = os.environ.get("ENGINE_FINANCIAL_REFERENCE_DIR")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[5] / "data" / "reference" / "financial"


@lru_cache(maxsize=8)
def _csv(path: Path) -> tuple[dict[str, str], ...]:
    try:
        with path.open(encoding="utf-8-sig", newline="") as file:
            return tuple(csv.DictReader(file))
    except FileNotFoundError:
        return ()


@lru_cache(maxsize=4)
def _mock(path: Path) -> dict[str, Any]:
    try:
        with path.open(encoding="utf-8") as file:
            return dict(json.load(file))
    except FileNotFoundError:
        return {}


def mock_project(project_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
    dataset = _mock(_directory() / MOCK_FILE)
    if dataset.get("data_origin") != "mock":
        return None
    for profile in dataset["projects"]:
        if profile["id"] == project_id:
            return profile, dataset
    return None


def macro_observation(series: str, as_of: str) -> dict[str, str] | None:
    available = (
        row
        for row in _csv(_directory() / MACRO_FILE)
        if row["series"] == series and row["value"] and row["retrieved_at"][:10] <= as_of
    )
    return max(available, key=lambda row: row["observation_period"], default=None)


def belgian_voll(as_of: str) -> dict[str, str] | None:
    return next(
        (
            row
            for row in _csv(_directory() / BENCHMARK_FILE)
            if row["id"] == "be_voll_2022"
            and row["observation_period"] <= as_of
            and row["unit"] == "EUR/MWh"
            and row["geography"] == "BE"
        ),
        None,
    )
