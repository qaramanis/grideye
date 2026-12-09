"""Unit & HTTP tests for `engine.financial_analysis` (finance-v4, impact-v1, financing-v1, risk-v1).

All figures are synthetic test assumptions. No live APIs, LLM calls,
local filesystem writes, or database connections are required.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from engine.financial_analysis import interface as financial
from engine.financial_analysis.macro_data import clear_macro_cache
from engine.version import ENGINE_VERSION


def test_npv_and_irr() -> None:
    flows = [-100.0, 110.0]

    assert financial.npv(0.10, flows) == pytest.approx(0.0)
    assert financial.irr(flows) == pytest.approx(0.10)


def test_inflation_escalation() -> None:
    assert financial.escalate_amount(1000.0, 3.0, 2.0) == pytest.approx(1060.9)


def test_forward_looking_valuation() -> None:
    assumptions = {
        "valuation_perspective": "forward_looking",
        "approved_capex_m_eur": 1000,
        "actual_capex_m_eur": 400,
        "remaining_capex_m_eur": 700,
        "incremental_capex_m_eur": 200,
        "remaining_construction_years": 2,
        "annual_revenue_m_eur": 120,
        "opex_m_eur_per_year": 20,
        "lifetime_years": 30,
        "discount_rate_pct": 6,
        "delay_months": 6,
        "delay_cost_m_eur_per_month": 2,
    }

    result = financial.evaluate_scenario_assumptions(assumptions)
    budget = result["budget_exposure"]

    assert result["engine_version"] == "finance-v4"
    assert result["npv_m_eur"] == pytest.approx(376.3)
    assert budget["baseline_total_capex_m_eur"] == 1100
    assert budget["scenario_total_capex_m_eur"] == 1312
    assert budget["incremental_risk_capex_m_eur"] == 212
    assert budget["scenario_budget_variance_pct"] == pytest.approx(31.2)

    # Identical inputs must generate identical results.
    assert result == financial.evaluate_scenario_assumptions(assumptions)


def test_system_impact_without_double_counting() -> None:
    baseline = {
        "hours": 168,
        "system_cost_meur": 10,
        "shed_mwh": 100,
    }
    scenario = {
        "hours": 168,
        "system_cost_meur": 14,
        "shed_mwh": 500,
    }

    result = financial.calculate_system_impact(
        baseline,
        scenario,
        model_penalty_eur_mwh=3000.0,
        voll_eur_mwh=10000.0,
    )

    assert result["incremental_model_cost_m_eur"] == 4.0
    assert result["incremental_unserved_energy_mwh"] == 400.0
    assert result["embedded_penalty_m_eur"] == pytest.approx(1.2)
    assert result["incremental_non_shedding_cost_m_eur"] == pytest.approx(2.8)
    assert result["adjusted_economic_cost_m_eur"] == pytest.approx(6.8)


def test_deferred_benefits() -> None:
    result = financial.calculate_deferred_benefits(10.0, 3, 6.0, 5.0)

    assert result["deferred_benefit_cost_m_eur"] == pytest.approx(0.6563008, abs=0.00001)


def test_funding_requirements() -> None:
    result = financial.calculate_funding_requirements(200.0, 70.0)

    assert result["additional_debt_m_eur"] == 140.0
    assert result["additional_non_debt_funding_m_eur"] == 60.0


def test_invalid_funding_percentage() -> None:
    with pytest.raises(ValueError, match="exceed 100"):
        financial.calculate_funding_requirements(200.0, 150.0)


def test_interest_exposure_decomposition() -> None:
    result = financial.calculate_interest_exposure(
        existing_fixed_debt_m_eur=500.0,
        existing_fixed_rate_pct=3.0,
        existing_floating_debt_m_eur=200.0,
        baseline_floating_rate_pct=4.0,
        scenario_floating_rate_pct=5.0,
        baseline_new_debt_m_eur=100.0,
        baseline_new_rate_pct=4.0,
        scenario_new_debt_m_eur=150.0,
        scenario_new_rate_pct=5.0,
        exposure_months=12.0,
    )

    assert result["additional_debt_m_eur"] == pytest.approx(50.0)
    assert result["incremental_interest_m_eur"] == pytest.approx(5.5)
    drivers = result["interest_cost_drivers"]
    assert drivers["additional_borrowing_m_eur"] == pytest.approx(2.0)
    assert drivers["new_borrowing_rate_change_m_eur"] == pytest.approx(1.5)
    assert drivers["floating_rate_change_m_eur"] == pytest.approx(2.0)


def test_expected_risk_exposure() -> None:
    scenarios = [
        {"name": "No disruption", "loss_m_eur": 0, "probability_pct": 50},
        {"name": "Moderate", "loss_m_eur": 50, "probability_pct": 30},
        {"name": "Severe", "loss_m_eur": 150, "probability_pct": 20},
    ]

    result = financial.calculate_risk_exposure(scenarios, loss_basis="Project NPV loss")

    assert result["expected_loss_m_eur"] == pytest.approx(45.0)
    assert result["maximum_loss_m_eur"] == 150.0


def test_unknown_probabilities() -> None:
    scenarios = [
        {"name": "Moderate", "loss_m_eur": 50},
        {"name": "Severe", "loss_m_eur": 150},
    ]

    result = financial.calculate_risk_exposure(scenarios, loss_basis="Project NPV loss")

    # Do not invent probabilities or expected losses.
    assert result["expected_loss_m_eur"] is None


def test_mitigation_decision() -> None:
    result = financial.compare_mitigation(150.0, 60.0, 20.0, "Project NPV loss", 30.0)

    assert result["conditional_avoided_loss_m_eur"] == 90.0
    assert result["conditional_benefit_cost_ratio"] == pytest.approx(4.5)
    assert result["expected_net_benefit_m_eur"] == pytest.approx(7.0)
    assert result["break_even_probability_pct"] == pytest.approx(22.222222)
    assert result["financially_justified_on_expected_value"] is True


def test_macro_overrides_without_network() -> None:
    clear_macro_cache()
    val_res = financial.evaluate_with_macro_data(
        assumptions={
            "capex_m_eur": 500.0,
            "construction_years": 2,
            "annual_revenue_m_eur": 80.0,
            "opex_m_eur_per_year": 15.0,
            "lifetime_years": 20,
            "discount_rate_pct": 6.0,
        },
        macro_overrides={
            "inflation": {"value_pct": 2.0, "source": "ECB SPF test fixture"},
            "ecb_interest_rate": {"value_pct": 2.5, "source": "ECB FM test fixture"},
        },
    )
    assert val_res["resolved_inputs"]["opex_escalation_pct"] == pytest.approx(2.0)
    assert "inflation" in val_res["macro_data"]
    assert val_res["macro_warnings"]

    fin_res = financial.evaluate_financing_with_macro_data(
        assumptions={
            "existing_fixed_debt_m_eur": 200.0,
            "existing_fixed_rate_pct": 3.0,
            "existing_floating_debt_m_eur": 100.0,
            "baseline_floating_rate_pct": 4.0,
            "baseline_new_debt_m_eur": 50.0,
            "scenario_new_debt_m_eur": 80.0,
        },
        new_borrowing_shock_pp=1.0,
        floating_rate_shock_pp=0.5,
        macro_overrides={
            "corporate_borrowing_rate": {"value_pct": 4.2, "source": "ECB MIR test fixture"},
        },
    )
    assert fin_res["resolved_inputs"]["baseline_new_rate_pct"] == pytest.approx(4.2)
    assert fin_res["resolved_inputs"]["scenario_new_rate_pct"] == pytest.approx(5.2)
    assert fin_res["resolved_inputs"]["scenario_floating_rate_pct"] == pytest.approx(4.5)


def test_financial_analysis_http_endpoints(client: TestClient) -> None:
    val = client.post(
        "/v1/financial-analysis/valuation",
        json={
            "valuation_perspective": "forward_looking",
            "approved_capex_m_eur": 1000,
            "actual_capex_m_eur": 400,
            "remaining_capex_m_eur": 700,
            "incremental_capex_m_eur": 200,
            "remaining_construction_years": 2,
            "annual_revenue_m_eur": 120,
            "opex_m_eur_per_year": 20,
            "lifetime_years": 30,
            "discount_rate_pct": 6,
            "delay_months": 6,
            "delay_cost_m_eur_per_month": 2,
        },
    )
    assert val.status_code == 200
    v_body = val.json()
    assert v_body["engine_version"] == ENGINE_VERSION
    assert v_body["model_version"] == "finance-v4"
    assert v_body["data_origin"] == "model"
    assert v_body["npv_m_eur"] == pytest.approx(376.3)
    assert v_body["assumptions"]

    capex = client.post(
        "/v1/financial-analysis/capex",
        json={
            "approved_capex_m_eur": 1000,
            "actual_capex_m_eur": 400,
            "remaining_capex_m_eur": 700,
            "incremental_capex_m_eur": 200,
        },
    )
    assert capex.status_code == 200
    assert capex.json()["scenario_forecast_capex_m_eur"] == pytest.approx(1300.0)

    sys_imp = client.post(
        "/v1/financial-analysis/system-impact",
        json={
            "baseline": {"hours": 168, "system_cost_meur": 10, "shed_mwh": 100},
            "scenario": {"hours": 168, "system_cost_meur": 14, "shed_mwh": 500},
            "model_penalty_eur_mwh": 3000,
            "voll_eur_mwh": 10000,
        },
    )
    assert sys_imp.status_code == 200
    assert sys_imp.json()["adjusted_economic_cost_m_eur"] == pytest.approx(6.8)

    def_ben = client.post(
        "/v1/financial-analysis/deferred-benefits",
        json={
            "annual_benefit_m_eur": 10,
            "lifetime_years": 3,
            "delay_months": 6,
            "discount_rate_pct": 5,
        },
    )
    assert def_ben.status_code == 200
    assert def_ben.json()["deferred_benefit_cost_m_eur"] == pytest.approx(0.6563008, abs=0.00001)

    funding = client.post(
        "/v1/financial-analysis/funding",
        json={"additional_expenditure_m_eur": 200, "debt_funding_pct": 70},
    )
    assert funding.status_code == 200
    assert funding.json()["additional_debt_m_eur"] == pytest.approx(140.0)

    bad_funding = client.post(
        "/v1/financial-analysis/funding",
        json={"additional_expenditure_m_eur": 200, "debt_funding_pct": 150},
    )
    assert bad_funding.status_code == 422

    interest = client.post(
        "/v1/financial-analysis/interest-exposure",
        json={
            "existing_fixed_debt_m_eur": 500,
            "existing_fixed_rate_pct": 3,
            "existing_floating_debt_m_eur": 200,
            "baseline_floating_rate_pct": 4,
            "scenario_floating_rate_pct": 5,
            "baseline_new_debt_m_eur": 100,
            "baseline_new_rate_pct": 4,
            "scenario_new_debt_m_eur": 150,
            "scenario_new_rate_pct": 5,
        },
    )
    assert interest.status_code == 200
    assert interest.json()["incremental_interest_m_eur"] == pytest.approx(5.5)

    risk = client.post(
        "/v1/financial-analysis/risk-exposure",
        json={
            "loss_basis": "Project NPV loss",
            "scenarios": [
                {"name": "Moderate", "loss_m_eur": 50},
                {"name": "Severe", "loss_m_eur": 150},
            ],
        },
    )
    assert risk.status_code == 200
    assert risk.json()["expected_loss_m_eur"] is None

    mitigation = client.post(
        "/v1/financial-analysis/mitigation",
        json={
            "unmitigated_loss_m_eur": 150,
            "residual_loss_m_eur": 60,
            "mitigation_cost_m_eur": 20,
            "loss_basis": "Project NPV loss",
            "probability_pct": 30,
        },
    )
    assert mitigation.status_code == 200
    assert mitigation.json()["expected_net_benefit_m_eur"] == pytest.approx(7.0)
