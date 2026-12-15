"""Debt financing and interest-rate exposure (`financing-v1`)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from engine.financial_analysis.valuation import _number

FINANCING_VERSION = "financing-v1"


def calculate_funding_requirements(
    additional_expenditure_m_eur: float,
    debt_funding_pct: float,
) -> dict[str, Any]:
    """Split additional project expenditure into debt and non-debt funding."""
    expenditure = _number(additional_expenditure_m_eur, "additional expenditure", 0.0)
    debt_share = _number(debt_funding_pct, "debt funding percentage", 0.0)
    if debt_share > 100.0:
        raise ValueError("Debt funding percentage cannot exceed 100.")

    additional_debt = expenditure * debt_share / 100.0
    non_debt_funding = expenditure - additional_debt

    return {
        "model_version": FINANCING_VERSION,
        "additional_expenditure_m_eur": expenditure,
        "debt_funding_pct": debt_share,
        "additional_debt_m_eur": additional_debt,
        "additional_non_debt_funding_m_eur": non_debt_funding,
    }


def calculate_interest_exposure(
    existing_fixed_debt_m_eur: float,
    existing_fixed_rate_pct: float,
    existing_floating_debt_m_eur: float,
    baseline_floating_rate_pct: float,
    scenario_floating_rate_pct: float,
    baseline_new_debt_m_eur: float,
    baseline_new_rate_pct: float,
    scenario_new_debt_m_eur: float,
    scenario_new_rate_pct: float,
    exposure_months: float = 12.0,
) -> dict[str, Any]:
    """Compare baseline and scenario interest expenditure with volume/rate decomposition."""
    fixed_debt = _number(existing_fixed_debt_m_eur, "fixed debt", 0.0)
    fixed_rate = _number(existing_fixed_rate_pct, "fixed interest rate") / 100.0
    floating_debt = _number(existing_floating_debt_m_eur, "floating debt", 0.0)
    base_floating_rate = _number(baseline_floating_rate_pct, "baseline floating rate") / 100.0
    risk_floating_rate = _number(scenario_floating_rate_pct, "scenario floating rate") / 100.0
    base_new_debt = _number(baseline_new_debt_m_eur, "baseline new debt", 0.0)
    risk_new_debt = _number(scenario_new_debt_m_eur, "scenario new debt", 0.0)
    base_new_rate = _number(baseline_new_rate_pct, "baseline new borrowing rate") / 100.0
    risk_new_rate = _number(scenario_new_rate_pct, "scenario new borrowing rate") / 100.0
    months = _number(exposure_months, "exposure months", 0.0)
    years = months / 12.0

    fixed_interest = fixed_debt * fixed_rate * years
    base_floating_interest = floating_debt * base_floating_rate * years
    risk_floating_interest = floating_debt * risk_floating_rate * years
    base_new_interest = base_new_debt * base_new_rate * years
    risk_new_interest = risk_new_debt * risk_new_rate * years

    baseline_interest = fixed_interest + base_floating_interest + base_new_interest
    scenario_interest = fixed_interest + risk_floating_interest + risk_new_interest

    borrowing_volume_effect = (risk_new_debt - base_new_debt) * base_new_rate * years
    borrowing_rate_effect = risk_new_debt * (risk_new_rate - base_new_rate) * years
    floating_rate_effect = risk_floating_interest - base_floating_interest

    return {
        "model_version": FINANCING_VERSION,
        "exposure_months": months,
        "fixed_debt_interest_m_eur": fixed_interest,
        "baseline": {
            "floating_interest_m_eur": base_floating_interest,
            "new_debt_interest_m_eur": base_new_interest,
            "total_interest_m_eur": baseline_interest,
        },
        "scenario": {
            "floating_interest_m_eur": risk_floating_interest,
            "new_debt_interest_m_eur": risk_new_interest,
            "total_interest_m_eur": scenario_interest,
        },
        "additional_debt_m_eur": risk_new_debt - base_new_debt,
        "incremental_interest_m_eur": scenario_interest - baseline_interest,
        "interest_cost_drivers": {
            "additional_borrowing_m_eur": borrowing_volume_effect,
            "new_borrowing_rate_change_m_eur": borrowing_rate_effect,
            "floating_rate_change_m_eur": floating_rate_effect,
        },
        "perspective": "financing cash expenditure",
        "assumption": "Constant debt balances and simple interest throughout the exposure period.",
    }


def evaluate_financing_with_macro_data(
    assumptions: Mapping[str, Any],
    country: str = "BE",
    new_borrowing_shock_pp: float = 0.0,
    floating_rate_shock_pp: float = 0.0,
    macro_overrides: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Resolve optional corporate borrowing benchmark and run `calculate_interest_exposure`."""
    from engine.financial_analysis.macro_data import get_corporate_borrowing_rate

    resolved: dict[str, Any] = dict(assumptions)
    macro_data: dict[str, Any] = {}
    warnings: list[str] = []

    new_shock = _number(new_borrowing_shock_pp, "new borrowing rate shock")
    floating_shock = _number(floating_rate_shock_pp, "floating rate shock")

    if "baseline_new_rate_pct" not in resolved:
        if macro_overrides and "corporate_borrowing_rate" in macro_overrides:
            benchmark = dict(macro_overrides["corporate_borrowing_rate"])
        else:
            benchmark = get_corporate_borrowing_rate(country)
        resolved["baseline_new_rate_pct"] = benchmark["value_pct"]
        macro_data["corporate_borrowing_rate"] = benchmark
        warnings.append(
            "Corporate borrowing benchmark used instead of a company-specific borrowing rate."
        )

    if "scenario_new_rate_pct" not in resolved:
        resolved["scenario_new_rate_pct"] = (
            _number(resolved["baseline_new_rate_pct"], "baseline borrowing rate") + new_shock
        )

    if "scenario_floating_rate_pct" not in resolved:
        resolved["scenario_floating_rate_pct"] = (
            _number(resolved["baseline_floating_rate_pct"], "baseline floating rate")
            + floating_shock
        )

    result = calculate_interest_exposure(**resolved)

    for indicator, observation in macro_data.items():
        if observation.get("cache_warning"):
            warnings.append(f"{indicator}: {observation['cache_warning']}")

    result["resolved_inputs"] = resolved
    result["macro_data"] = macro_data
    result["macro_warnings"] = warnings
    return result
