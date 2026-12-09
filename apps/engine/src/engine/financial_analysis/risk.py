"""Financial risk exposure and mitigation decision analysis (`risk-v1`)."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any

from engine.financial_analysis.valuation import _number

RISK_VERSION = "risk-v1"


def calculate_risk_exposure(
    scenarios: Sequence[object],
    loss_basis: str,
) -> dict[str, Any]:
    """Evaluate loss range and optional probability-weighted expected loss across scenarios."""
    if not isinstance(scenarios, Sequence) or isinstance(scenarios, (str, bytes)) or not scenarios:
        raise ValueError("At least one scenario is required.")
    if not isinstance(loss_basis, str) or not loss_basis.strip():
        raise ValueError("A common loss basis is required.")

    results: list[dict[str, Any]] = []
    names: set[str] = set()

    for scenario in scenarios:
        if not isinstance(scenario, Mapping):
            raise ValueError("Each scenario must be a mapping of its loss assumptions.")
        raw_name = scenario.get("name")
        if not isinstance(raw_name, str) or not raw_name.strip():
            raise ValueError("Each scenario requires a name.")
        name = raw_name.strip()
        if name in names:
            raise ValueError("Scenario names must be unique.")
        names.add(name)

        loss = _number(scenario.get("loss_m_eur"), f"{name} financial loss")
        raw_prob = scenario.get("probability_pct")
        probability: float | None = None
        weighted_loss: float | None = None

        if raw_prob is not None:
            probability = _number(raw_prob, f"{name} probability", 0.0)
            if probability > 100.0:
                raise ValueError("Probability cannot exceed 100%.")
            weighted_loss = loss * probability / 100.0

        results.append(
            {
                "name": name,
                "loss_m_eur": loss,
                "probability_pct": probability,
                "weighted_loss_m_eur": weighted_loss,
            }
        )

    losses = [float(item["loss_m_eur"]) for item in results]
    supplied = [item["probability_pct"] is not None for item in results]
    if any(supplied) and not all(supplied):
        raise ValueError("Supply probabilities for every scenario or none.")

    expected_loss: float | None = None
    probability_total: float | None = None
    if all(supplied):
        probability_total = math.fsum(float(item["probability_pct"]) for item in results)
        if not math.isclose(probability_total, 100.0, rel_tol=0.0, abs_tol=1e-6):
            raise ValueError("Scenario probabilities must sum to 100%.")
        expected_loss = math.fsum(float(item["weighted_loss_m_eur"]) for item in results)

    return {
        "model_version": RISK_VERSION,
        "loss_basis": loss_basis,
        "scenario_count": len(results),
        "minimum_loss_m_eur": min(losses),
        "maximum_loss_m_eur": max(losses),
        "exposure_range_m_eur": max(losses) - min(losses),
        "expected_loss_m_eur": expected_loss,
        "probability_total_pct": probability_total,
        "probability_weighted": all(supplied),
        "scenarios": results,
        "assumption": "Scenarios use a common financial baseline and loss measurement basis.",
    }


def compare_mitigation(
    unmitigated_loss_m_eur: float,
    residual_loss_m_eur: float,
    mitigation_cost_m_eur: float,
    loss_basis: str,
    probability_pct: float | None = None,
) -> dict[str, Any]:
    """Evaluate conditional net benefit, BCR, break-even probability, and expected value."""
    if not isinstance(loss_basis, str) or not loss_basis.strip():
        raise ValueError("A common loss basis is required.")

    original_loss = _number(unmitigated_loss_m_eur, "unmitigated loss", 0.0)
    residual_loss = _number(residual_loss_m_eur, "residual loss", 0.0)
    mitigation_cost = _number(mitigation_cost_m_eur, "mitigation cost", 0.0)

    avoided_loss = original_loss - residual_loss
    conditional_net_benefit = avoided_loss - mitigation_cost
    benefit_cost_ratio = avoided_loss / mitigation_cost if mitigation_cost > 0.0 else None
    break_even_probability = mitigation_cost / avoided_loss * 100.0 if avoided_loss > 0.0 else None

    expected_loss_without: float | None = None
    expected_cost_with: float | None = None
    expected_net_benefit: float | None = None
    validated_probability: float | None = None

    if probability_pct is not None:
        validated_probability = _number(probability_pct, "event probability", 0.0)
        if validated_probability > 100.0:
            raise ValueError("Probability cannot exceed 100%.")
        probability = validated_probability / 100.0
        expected_loss_without = original_loss * probability
        expected_cost_with = mitigation_cost + residual_loss * probability
        expected_net_benefit = expected_loss_without - expected_cost_with

    return {
        "model_version": RISK_VERSION,
        "loss_basis": loss_basis,
        "unmitigated_loss_m_eur": original_loss,
        "residual_loss_m_eur": residual_loss,
        "mitigation_cost_m_eur": mitigation_cost,
        "conditional_avoided_loss_m_eur": avoided_loss,
        "conditional_net_benefit_m_eur": conditional_net_benefit,
        "conditional_benefit_cost_ratio": benefit_cost_ratio,
        "break_even_probability_pct": break_even_probability,
        "probability_pct": validated_probability,
        "expected_loss_without_mitigation_m_eur": expected_loss_without,
        "expected_cost_with_mitigation_m_eur": expected_cost_with,
        "expected_net_benefit_m_eur": expected_net_benefit,
        "financially_justified_on_expected_value": (
            None if expected_net_benefit is None else expected_net_benefit > 0.0
        ),
        "assumption": (
            "Mitigation reduces event severity. "
            "Mitigation cost is incurred regardless of event occurrence."
        ),
    }
