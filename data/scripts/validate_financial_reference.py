#!/usr/bin/env python3
"""Validate financial snapshots and run finance-v4 offline with pinned inputs."""

import argparse
import csv
import json
import math
import sys
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = ROOT / "data/reference"
FINANCIAL = REFERENCE / "financial"
sys.path.insert(0, str(ROOT / "apps/engine/src"))

from engine.financial_analysis import interface as financial
from engine.financial_analysis import macro_data as macro


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_csv(path, key_fields, numeric_fields=()):
    with path.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        require(set((*key_fields, *numeric_fields)) <= set(reader.fieldnames or ()), f"{path.name}: malformed header")
        rows = list(reader)
    require(bool(rows), f"{path.name}: empty file")
    keys = set()
    for row in rows:
        require(None not in row and None not in row.values(), f"{path.name}: malformed row")
        key = tuple(row[field] for field in key_fields)
        require(all(key) and key not in keys, f"{path.name}: blank or duplicate key {key}")
        keys.add(key)
        for field in numeric_fields:
            require(not row[field] or math.isfinite(float(row[field])), f"{path.name}: invalid {field}")
        if "source_url" in row:
            require(urlparse(row["source_url"]).scheme == "https", f"{path.name}: invalid source URL")
            datetime.fromisoformat(row["retrieved_at"])
            require(row["licence"] and row["unit"] and row["geography"], f"{path.name}: missing provenance")
    if numeric_fields:
        missing = sum(not row[field] for row in rows for field in numeric_fields)
        print(f"{path.name}: {len(rows)} rows; {missing} missing numeric cells; 0 duplicate keys")
    else:
        print(f"{path.name}: {len(rows)} rows; 0 duplicate keys")
    return rows


def validate_snapshots(as_of):
    macro_rows = read_csv(FINANCIAL / f"ecb_macro_asof_{as_of}.csv", ("series", "observation_period"), ("value",))
    expected = {
        *(f"HICP.{series}" for series in macro.INFLATION_SERIES.values()),
        *(f"MIR.{series}" for series in macro.BORROWING_SERIES.values()),
        *(f"SPF.{series}" for series in macro.FORECAST_SERIES.values()),
        "FM.D.U2.EUR.4F.KR.DFR.LEV",
    }
    require({row["series"] for row in macro_rows} == expected, "Missing or unexpected ECB series")
    for row in macro_rows:
        code = "PCCH" if row["series"].startswith("HICP.") else "PCPA"
        require(row["unit_code"] == code and row["value"], f"Missing or incompatible ECB value: {row['series']}")

    validate_eurostat(as_of)

    elia_rows = read_csv(FINANCIAL / f"elia_congestion_asof_{as_of}.csv",
                         ("observation_period", "component"), ("value",))
    for row in elia_rows:
        require(row["unit"] == "EUR/month" and row["resolutioncode"] == "P1M",
                "Unexpected Elia unit or cadence")
        require("Elia Transmission Belgium SA" in row["source"]
                and "https://creativecommons.org/licenses/by/4.0/" in row["licence"],
                "Missing ods074 attribution or CC BY 4.0 link")
        require(datetime.fromisoformat(row["datetime"]).strftime("%Y-%m") == row["observation_period"],
                "Unexpected Elia month")
    month_components = {}
    for row in elia_rows:
        month_components.setdefault(row["observation_period"], set()).add(row["component"])
    require(len({frozenset(c) for c in month_components.values()}) == 1, "Inconsistent Elia components")

    price_path = FINANCIAL / f"be_day_ahead_asof_{as_of}.csv"
    prices = read_csv(price_path, ("observation_period",), ("value",))
    metadata = json.loads(price_path.with_suffix(".json").read_text(encoding="utf-8"))
    require(metadata["file"] == price_path.name and metadata["unit"] == "EUR/MWh"
            and metadata["geography"] == "BE", "Unexpected day-ahead snapshot metadata")
    require("Bundesnetzagentur | SMARD.de" in metadata["provider_licence_notice"]
            and metadata["attribution"] == "Bundesnetzagentur | SMARD.de via Fraunhofer ISE Energy-Charts"
            and metadata["licence_url"] == "https://creativecommons.org/licenses/by/4.0/"
            and metadata["changes"], "Missing Belgian day-ahead redistribution credit")
    require(metadata["observation_start"] == prices[0]["observation_period"]
            and metadata["observation_end"] == prices[-1]["observation_period"], "Price coverage mismatch")
    times = [datetime.fromisoformat(row["observation_period"]) for row in prices]
    require(all((b - a).total_seconds() in {900, 3600} for a, b in zip(times, times[1:])),
            "Unexpected price interval or gap")
    require(all(row["value"] for row in prices), "Missing day-ahead price")

    benchmarks = read_csv(FINANCIAL / "benchmarks.csv", ("id",), ("value",))
    require(all(row["value"] and float(row["value"]) > 0 for row in benchmarks), "Invalid benchmark")
    for row in benchmarks:
        if row["id"].startswith("acer_"):
            require("Source: ACER (European Union Agency for the Cooperation of Energy Regulators)"
                    in row["licence"] and "https://www.acer.europa.eu/legal-notice" in row["licence"],
                    "Missing ACER acknowledgement or reuse terms")
    return macro_rows, benchmarks


def validate_eurostat(as_of):
    path = FINANCIAL / f"eurostat_economic_asof_{as_of}.csv"
    with path.open(newline="", encoding="utf-8") as file:
        rows = list(csv.DictReader(file))
    units = {
        "sts_copi_q": {"I21": "index (2021=100)", "PCH_SM": "% year-on-year"},
        "nrg_cb_e": {"GWH": "GWh/year"},
        "nama_10_a10": {"CP_MEUR": "EUR million current prices"},
        "nama_10r_2gdp": {"MIO_EUR": "EUR million current market prices"},
    }
    require({row["indicator"] for row in rows} == set(units), "Missing Eurostat indicator")
    keys = set()
    for row in rows:
        indicator = row["indicator"]
        dimension = row.get("nrg_bal") or row.get("nace_r2") or ""
        key = (indicator, row["unit"], row["geo"], dimension, row["observation_period"])
        require(key not in keys and units[indicator].get(row["unit_code"]) == row["unit"],
                f"Duplicate or invalid unit: {key}")
        require(not row["value"] or math.isfinite(float(row["value"])), f"Invalid Eurostat value: {key}")
        require(row["source_url"].startswith(macro.EUROSTAT_BASE_URL) and row["licence"],
                f"Missing Eurostat provenance: {key}")
        datetime.fromisoformat(row["retrieved_at"])
        keys.add(key)
    print(f"{path.name}: {len(rows)} rows; {sum(not r['value'] for r in rows)} missing numeric cells; 0 duplicate keys")


def validate_existing_references():
    commodities = read_csv(REFERENCE / "commodities_eur_panel_5y.csv", ("date_utc",), (
        "eur_usd", "copper_eur_tonne", "aluminum_eur_tonne", "steel_eur_tonne",
        "ttf_gas_eur_mwh", "brent_eur_bbl", "coal_eur_tonne", "carbon_krbn_eur",
        "grid_material_cost_index_base100",
    ))
    require(float(commodities[0]["grid_material_cost_index_base100"]) == 100,
            "Unexpected Grid Material Cost Index base")
    read_csv(REFERENCE / "grid_commodities_summary.csv", ("key",), ("latest_close",))
    read_csv(REFERENCE / "historical_weather_grid_events_summary.csv", ("event_id",),
             ("be_price_mean_eur_mwh", "be_price_max_eur_mwh"))
    read_csv(REFERENCE / "ted_grid_equipment_notices_2026.csv", ("publication_number",), ("total_value",))
    read_csv(REFERENCE / "jao_core_maxNetPos_2026-11-07_2026-12-06.csv", ("dateTimeUtc",),
             ("maxBE", "minBE", "maxDE", "minDE"))
    gas = read_csv(REFERENCE / "entsog_fluxys_be_physical_flow_2026-09-01_2026-12-06.csv",
                   ("periodFrom", "periodTo", "pointKey", "directionKey"), ("value",))
    require({row["unit"] for row in gas} == {"kWh/d"}, "Unexpected ENTSOG gas flow unit")
    latest = commodities[-1]
    print(f"Equipment-price context: Grid Material Cost Index "
          f"{latest['grid_material_cost_index_base100']} on {latest['date_utc']} (December 2021 base 100)")


def pinned(rows, series):
    row = max((row for row in rows if row["series"] == series), key=lambda r: r["observation_period"])
    return {**row, "value_pct": float(row["value"])}


def run_project(project, macro_rows):
    kind = project["project_kind"]
    approved = project["approved_capex_m_eur"]
    actual = project["actual_capex_m_eur"]
    remaining = project["remaining_capex_m_eur"]
    equipment = project["exposed_equipment_m_eur"]
    require(math.isclose(approved, actual + remaining), f"{kind}: CAPEX does not reconcile")
    require(0 <= equipment <= remaining, f"{kind}: exposure exceeds remaining budget")
    scenario = project["scenario"]
    extra_capex = equipment * scenario["equipment_price_shock_pct"] / 100
    fields = ("approved_capex_m_eur", "actual_capex_m_eur", "remaining_capex_m_eur",
              "remaining_construction_years", "annual_revenue_m_eur", "opex_m_eur_per_year",
              "lifetime_years", "discount_rate_pct", "delay_cost_m_eur_per_month",
              "capitalised_delay_cost_fraction")
    valuation_inputs = {field: project[field] for field in fields}
    valuation_inputs["valuation_perspective"] = "forward_looking"
    overrides = {
        "inflation": pinned(macro_rows, f"SPF.{macro.FORECAST_SERIES['long_term']}"),
        "ecb_interest_rate": pinned(macro_rows, "FM.D.U2.EUR.4F.KR.DFR.LEV"),
    }
    valuation = financial.evaluate_with_macro_data({
        **valuation_inputs, "delay_months": scenario["delay_months"],
        "incremental_capex_m_eur": extra_capex,
    }, macro_overrides=overrides)
    residual = financial.evaluate_with_macro_data({
        **valuation_inputs, "delay_months": scenario["residual_delay_months"],
        "incremental_capex_m_eur": equipment * scenario["residual_equipment_price_shock_pct"] / 100,
    }, macro_overrides=overrides)
    capex = financial.calculate_capex_exposure(approved, actual, remaining, extra_capex)
    funding = financial.calculate_funding_requirements(
        extra_capex + scenario["delay_months"] * project["delay_cost_m_eur_per_month"],
        project["financing"]["debt_funding_pct"],
    )
    debt_fields = ("existing_fixed_debt_m_eur", "existing_fixed_rate_pct", "existing_floating_debt_m_eur",
                   "baseline_floating_rate_pct", "exposure_months")
    baseline_debt = remaining * project["financing"]["debt_funding_pct"] / 100
    financing = financial.evaluate_financing_with_macro_data(
        {**{field: project["financing"][field] for field in debt_fields},
         "baseline_new_debt_m_eur": baseline_debt,
         "scenario_new_debt_m_eur": baseline_debt + funding["additional_debt_m_eur"]},
        new_borrowing_shock_pp=project["financing"]["new_borrowing_shock_pp"],
        floating_rate_shock_pp=project["financing"]["floating_rate_shock_pp"],
        macro_overrides={"corporate_borrowing_rate": pinned(
            macro_rows, f"MIR.{macro.BORROWING_SERIES[project['geography']]}",
        )},
    )
    unmitigated_loss = -valuation["delta_vs_baseline"]["npv_m_eur"]
    residual_loss = -residual["delta_vs_baseline"]["npv_m_eur"]
    risk = financial.calculate_risk_exposure(
        [{"name": "On schedule", "loss_m_eur": 0}, {"name": "Illustrative stress", "loss_m_eur": unmitigated_loss}],
        "Forward-looking project NPV loss",
    )
    # Dataset assumes mitigation is paid at the valuation date; face value equals PV.
    bcr = None
    if min(unmitigated_loss, residual_loss) >= 0:
        mitigation = financial.compare_mitigation(
            unmitigated_loss, residual_loss, project["mitigation_cost_m_eur"], "Forward-looking project NPV loss",
        )
        bcr = mitigation["conditional_benefit_cost_ratio"]
    bcr_label = f"{bcr:.2f}" if bcr is not None else "unavailable on supplied loss/cost basis"
    benefits = financial.calculate_deferred_benefits(
        project["annual_economic_benefit_m_eur"], project["lifetime_years"], scenario["delay_months"],
        project["social_discount_rate_pct"], project["remaining_construction_years"],
    )
    print(f"{project['id']}: NPV {valuation['npv_m_eur']:.1f} EURm; "
          f"loss {risk['maximum_loss_m_eur']:.1f} EURm; {len(valuation['sensitivity'])} sensitivity points; "
          f"scenario CAPEX before delay {capex['scenario_forecast_capex_m_eur']:.1f} EURm; "
          f"extra debt {funding['additional_debt_m_eur']:.2f} EURm; "
          f"extra interest {financing['incremental_interest_m_eur']:.2f} EURm; "
          f"conditional mitigation BCR {bcr_label}; "
          f"deferred benefits {benefits['deferred_benefit_cost_m_eur']:.2f} EURm")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", default="2026-12-09")
    parser.add_argument("--assumptions", type=Path, default=FINANCIAL / "mock_project_assumptions.json")
    args = parser.parse_args()
    macro_rows, benchmarks = validate_snapshots(args.as_of)
    validate_existing_references()
    projects = json.loads(args.assumptions.read_text(encoding="utf-8"))
    require(projects["data_origin"] == "mock", "Expected explicitly labelled mock assumptions")
    require(len({p["id"] for p in projects["projects"]}) == len(projects["projects"]), "Duplicate project IDs")
    blocked = AssertionError("Offline example attempted network retrieval")
    with patch.object(macro, "_urlopen_https", side_effect=blocked):
        for project in projects["projects"]:
            run_project(project, macro_rows)
        voll = next(float(row["value"]) for row in benchmarks if row["id"] == "be_voll_2022")
        impact = financial.calculate_system_impact(
            {"hours": 168, "system_cost_meur": 10, "shed_mwh": 100},
            {"hours": 168, "system_cost_meur": 14, "shed_mwh": 500},
            model_penalty_eur_mwh=3000, voll_eur_mwh=voll,
        )
        print(f"MOCK grid outputs + Belgian VoLL benchmark: adjusted economic cost "
              f"{impact['adjusted_economic_cost_m_eur']:.5f} EURm (integration smoke check)")


if __name__ == "__main__":
    main()
