"""Read pinned Cost of Disruption inputs without calling live providers."""

import csv
import json
import math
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


def _report_rows(path: Path, value_field: str, *metadata: str) -> tuple[dict[str, str], ...]:
    """Keep optional report context usable when a mount or an observation is invalid."""
    try:
        rows = _csv(path)
    except (OSError, UnicodeError, csv.Error):
        return ()
    usable = []
    for row in rows:
        if not all(row.get(field) for field in metadata):
            continue
        try:
            value = float(row.get(value_field) or "nan")
        except ValueError:
            continue
        if math.isfinite(value):
            usable.append(row)
    return tuple(usable)


def report_context(as_of: str, geography: str | None) -> dict[str, dict[str, str]]:
    """Select existing observations for report context, with no price or loss calculations."""
    directory = _directory()
    context: dict[str, dict[str, str]] = {}
    if as_of < REFERENCE_VINTAGE:
        return context
    material = max(
        (
            row
            for row in _report_rows(
                directory.parent / "commodities_eur_panel_5y.csv",
                "grid_material_cost_index_base100",
                "date_utc",
            )
            if row["date_utc"] <= as_of
        ),
        key=lambda row: row["date_utc"],
        default=None,
    )
    if material:
        context["grid_material_cost_index"] = {
            "value": material["grid_material_cost_index_base100"],
            "unit": "index (December 2021 = 100)",
            "observation_period": material["date_utc"],
            "source": "GRIDEYE Grid Material Cost Index, Yahoo Finance commodity panel",
            "source_url": "https://finance.yahoo.com/",
            "licence": "Yahoo Finance terms, non-commercial research or prototype use only.",
            "limitation": (
                "Forward-filled closes can be stale. Supplier price pass-through is unknown."
            ),
        }
    construction = max(
        (
            row
            for row in _report_rows(
                directory / f"eurostat_economic_asof_{REFERENCE_VINTAGE}.csv",
                "value",
                "observation_period",
                "retrieved_at",
                "unit",
                "source",
                "source_url",
                "limitation",
            )
            if row.get("indicator") == "sts_copi_q"
            and row.get("geo") == geography
            and row.get("unit_code") == "PCH_SM"
            and row["retrieved_at"][:10] <= as_of
        ),
        key=lambda row: row["observation_period"],
        default=None,
    )
    if construction:
        context["construction_price_growth"] = construction
    congestion = max(
        (
            row
            for row in _report_rows(
                directory / f"elia_congestion_asof_{REFERENCE_VINTAGE}.csv",
                "value",
                "observation_period",
                "retrieved_at",
                "unit",
                "source",
                "source_url",
                "limitation",
            )
            if row.get("component") == "congbesystem_redispatchingandcountertrading"
            and row["retrieved_at"][:10] <= as_of
        ),
        key=lambda row: row["observation_period"],
        default=None,
    )
    if congestion:
        context["historical_congestion_expenditure"] = congestion
    return context
