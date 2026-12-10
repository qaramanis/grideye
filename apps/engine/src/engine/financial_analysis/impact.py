"""Deterministic electricity-system economic impact calculations (`impact-v1`)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from engine.financial_analysis.valuation import _number
from engine.models import EngineResponse

IMPACT_VERSION = "impact-v1"


class SystemImpactResponse(EngineResponse):
    model_version: str
    simulation_hours: float
    baseline_system_cost_m_eur: float
    scenario_system_cost_m_eur: float
    incremental_model_cost_m_eur: float
    incremental_unserved_energy_mwh: float
    embedded_penalty_m_eur: float
    incremental_non_shedding_cost_m_eur: float
    incremental_societal_loss_m_eur: float | None
    adjusted_economic_cost_m_eur: float | None
    voll_eur_mwh: float | None
    model_penalty_eur_mwh: float
    perspective: str


def calculate_system_impact(
    baseline: Mapping[str, Any],
    scenario: Mapping[str, Any],
    model_penalty_eur_mwh: float,
    voll_eur_mwh: float | None = None,
) -> dict[str, Any]:
    """Compare verified matched runs without double-counting VoLL.

    The caller must verify snapshot identity and weights, the embedded penalty,
    and that the supplied VoLL and shedding refer to the same jurisdiction.
    """
    base_hours = _number(baseline.get("hours"), "baseline hours", 1.0)
    scenario_hours = _number(scenario.get("hours"), "scenario hours", 1.0)
    if base_hours != scenario_hours:
        raise ValueError("Simulation durations must match.")

    base_cost = _number(baseline.get("system_cost_meur"), "baseline system cost")
    scenario_cost = _number(scenario.get("system_cost_meur"), "scenario system cost")
    base_shed = _number(baseline.get("shed_mwh"), "baseline unserved energy", 0.0)
    scenario_shed = _number(scenario.get("shed_mwh"), "scenario unserved energy", 0.0)
    penalty = _number(model_penalty_eur_mwh, "model load-shedding penalty", 0.0)

    delta_cost = scenario_cost - base_cost
    delta_shed = scenario_shed - base_shed
    embedded_penalty = delta_shed * penalty / 1_000_000.0
    non_shedding_cost = delta_cost - embedded_penalty

    societal_cost: float | None = None
    adjusted_economic_cost: float | None = None
    voll_value: float | None = None

    if voll_eur_mwh is not None:
        voll_value = _number(voll_eur_mwh, "value of lost load", 0.0)
        societal_cost = delta_shed * voll_value / 1_000_000.0
        adjusted_economic_cost = non_shedding_cost + societal_cost

    return {
        "model_version": IMPACT_VERSION,
        "simulation_hours": base_hours,
        "baseline_system_cost_m_eur": base_cost,
        "scenario_system_cost_m_eur": scenario_cost,
        "incremental_model_cost_m_eur": delta_cost,
        "incremental_unserved_energy_mwh": delta_shed,
        "embedded_penalty_m_eur": embedded_penalty,
        "incremental_non_shedding_cost_m_eur": non_shedding_cost,
        "incremental_societal_loss_m_eur": societal_cost,
        "adjusted_economic_cost_m_eur": adjusted_economic_cost,
        "voll_eur_mwh": voll_value,
        "model_penalty_eur_mwh": penalty,
        "perspective": "system-wide economic impact",
    }


def calculate_deferred_benefits(
    annual_benefit_m_eur: float,
    lifetime_years: int,
    delay_months: float,
    discount_rate_pct: float,
    planned_commissioning_years: float = 0.0,
) -> dict[str, Any]:
    """Calculate the present-value reduction of societal/system benefits caused by project delay."""
    benefit = _number(annual_benefit_m_eur, "annual economic benefit", 0.0)
    life = _number(lifetime_years, "operating lifetime", 1.0)
    if not life.is_integer() or life > 150.0:
        raise ValueError("Lifetime must be a whole number of years, between 1 and 150.")

    delay_years = _number(delay_months, "delay months", 0.0) / 12.0
    commissioning = _number(planned_commissioning_years, "planned commissioning time", 0.0)
    rate = _number(discount_rate_pct, "discount rate") / 100.0
    if rate <= -1.0:
        raise ValueError("Discount rate must be greater than -100%.")

    life_int = int(life)
    baseline_pv = sum(
        benefit / (1.0 + rate) ** (commissioning + year) for year in range(1, life_int + 1)
    )
    delayed_pv = sum(
        benefit / (1.0 + rate) ** (commissioning + delay_years + year)
        for year in range(1, life_int + 1)
    )
    deferred_benefit_cost = baseline_pv - delayed_pv

    return {
        "model_version": IMPACT_VERSION,
        "annual_benefit_m_eur": benefit,
        "delay_months": delay_months,
        "baseline_benefits_pv_m_eur": baseline_pv,
        "delayed_benefits_pv_m_eur": delayed_pv,
        "deferred_benefit_cost_m_eur": deferred_benefit_cost,
        "discount_rate_pct": discount_rate_pct,
        "perspective": "system-wide economic impact",
        "assumption": "constant benefits with unchanged operating lifetime",
    }
