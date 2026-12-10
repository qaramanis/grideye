"""Independent cash-flow and boundary regressions from the model validation audit."""

from math import pow

import pytest
from fastapi.testclient import TestClient

from engine.financial_analysis.department_reports import (
    DepartmentReportsRequest,
    generate_department_reports,
)
from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    ProjectInputs,
    ProjectProfile,
    analyze_cost_of_disruption,
)
from engine.financial_analysis.disruption_sensitivity import SensitivityOptions, SensitivityRange
from engine.financial_analysis.impact import calculate_system_impact
from engine.financial_analysis.relevance import MaterialityRequest, assess_financial_materiality
from engine.financial_analysis.risk import calculate_risk_exposure, compare_mitigation
from engine.scenario.costs import CostItem
from engine.scenario.run import ScenarioRunRequest, run
from engine.scenario.spec import OutageParams, OutageSpec, ProjectDelayParams, ProjectDelaySpec


def _reference_npv(rate: float, months: float, future_capex: float) -> float:
    """Two equal beginning-of-year tranches, monthly carrying, seven annual receipts."""
    operating_pv = sum(28 / pow(1 + rate, 2 + months / 12 + year) for year in range(7))
    capex_pv = future_capex / 2 * (1 + 1 / (1 + rate))
    carrying_pv = sum(2 / pow(1 + rate, 2 + month / 12) for month in range(1, 7))
    if months == 0:
        carrying_pv = 0
    else:
        carrying_pv += 1 / pow(1 + rate, 2 + 6.5 / 12)
    return operating_pv - capex_pv - carrying_pv


def test_synthetic_project_fractional_dcf_preserves_precision_in_decisions() -> None:
    key = "independent-new-transmission-asset"
    scenario = run(
        ScenarioRunRequest(
            spec=ProjectDelaySpec(
                title="Independent synthetic interconnection",
                params=ProjectDelayParams(project_key=key, delay_years=6.5 / 12),
            )
        )
    )
    result = analyze_cost_of_disruption(
        CostOfDisruptionRequest(
            scenario=scenario,
            project_assumptions=ProjectProfile(
                project_key=key,
                source="Independent synthetic inputs",
                inputs=ProjectInputs(
                    approved_capex_m_eur=100,
                    actual_capex_m_eur=20,
                    remaining_capex_m_eur=80,
                    remaining_construction_years=2,
                    lifetime_years=7,
                    annual_revenue_m_eur=36,
                    opex_m_eur_per_year=8,
                    opex_escalation_pct=0,
                    discount_rate_pct=8,
                    delay_cost_m_eur_per_month=2,
                    capitalised_delay_cost_fraction=0.25,
                    exposed_equipment_m_eur=25,
                    equipment_price_shock_pct=40,
                    debt_funding_pct=35,
                    existing_fixed_debt_m_eur=13,
                    existing_fixed_rate_pct=3,
                    existing_floating_debt_m_eur=17,
                    baseline_floating_rate_pct=4,
                    scenario_floating_rate_pct=5,
                    baseline_new_rate_pct=5,
                    scenario_new_rate_pct=6,
                    exposure_months=9,
                    mitigation_cost_m_eur=3,
                ),
            ),
            event_probability_pct=30,
            residual_project_npv_loss_m_eur=5,
            sensitivity_options=SensitivityOptions(
                parameters=[
                    SensitivityRange(
                        parameter="discount_rate_pct", mode="relative_pct", changes=[0, 10]
                    ),
                    SensitivityRange(
                        parameter="discount_rate_pct", mode="percentage_points", changes=[1]
                    ),
                ]
            ),
        )
    )
    project = result.project_financial
    assert project is not None
    assert project.valuation
    assert project.capex_exposure
    assert project.funding
    assert project.interest
    baseline = _reference_npv(0.08, 0, 80)
    central = _reference_npv(0.08, 6.5, 90)
    loss = baseline - central
    assert project.valuation["npv_m_eur"] == round(central, 1)
    assert project.valuation["delta_vs_baseline"]["npv_m_eur"] == round(-loss, 1)
    assert project.capex_exposure["incremental_risk_capex_m_eur"] == pytest.approx(13.25)
    assert project.capex_exposure["capitalised_delay_m_eur"] == pytest.approx(3.25)
    assert project.valuation["capex_breakdown"]["expensed_delay_m_eur"] == pytest.approx(9.75)
    assert project.funding["additional_expenditure_m_eur"] == pytest.approx(23)
    assert project.funding["additional_debt_m_eur"] == pytest.approx(23 * 0.35)
    assert project.interest["incremental_interest_m_eur"] == pytest.approx(
        9 / 12 * (17 * 0.01 + 103 * 0.35 * 0.06 - 80 * 0.35 * 0.05)
    )
    assert project.risk
    assert project.mitigation
    assert project.risk["expected_loss_m_eur"] == pytest.approx(0.30 * loss)
    assert project.mitigation["conditional_benefit_cost_ratio"] == pytest.approx((loss - 5) / 3)
    assert project.mitigation["expected_net_benefit_m_eur"] == pytest.approx(0.30 * (loss - 5) - 3)
    assert result.enhanced_sensitivity
    assert [
        point.adjusted_value_m_eur for point in result.enhanced_sensitivity.points
    ] == pytest.approx([central, _reference_npv(0.088, 6.5, 90), _reference_npv(0.09, 6.5, 90)])


def test_signed_risk_mitigation_and_embedded_penalty_independent_formulas() -> None:
    risk = calculate_risk_exposure(
        [
            {"name": "Loss", "loss_m_eur": 12, "probability_pct": 65},
            {"name": "Gain", "loss_m_eur": -4, "probability_pct": 35},
        ],
        "Same project NPV basis",
    )
    assert risk["expected_loss_m_eur"] == pytest.approx(0.65 * 12 - 0.35 * 4)
    mitigation = compare_mitigation(32, 12, 8, "Same project NPV basis", 35)
    assert mitigation["conditional_benefit_cost_ratio"] == pytest.approx((32 - 12) / 8)
    assert mitigation["expected_net_benefit_m_eur"] == pytest.approx(0.35 * (32 - 12) - 8)
    impact = calculate_system_impact(
        {"hours": 36, "system_cost_meur": 8.2, "shed_mwh": 140},
        {"hours": 36, "system_cost_meur": 7.6, "shed_mwh": 60},
        model_penalty_eur_mwh=2500,
        voll_eur_mwh=12000,
    )
    resource_cost = 7.6 - 8.2 - (60 - 140) * 2500 / 1e6
    reliability = (60 - 140) * 12000 / 1e6
    assert impact["incremental_non_shedding_cost_m_eur"] == pytest.approx(resource_cost)
    assert impact["incremental_societal_loss_m_eur"] == pytest.approx(reliability)
    assert impact["adjusted_economic_cost_m_eur"] == pytest.approx(resource_cost + reliability)


@pytest.mark.parametrize("spend", [2.03, 0.01, 0.001])
def test_legacy_bcr_uses_exact_discounted_values(client: TestClient, spend: float) -> None:
    response = client.post(
        "/v1/finance/compare",
        json={
            "capex_m_eur": 100,
            "annual_revenue_m_eur": 60,
            "opex_m_eur_per_year": 10,
            "discount_rate_pct": 10,
            "lifetime_years": 3,
            "construction_years": 1,
            "delay_months": 12,
            "delay_cost_m_eur_per_month": 1,
            "mitigation_delay_reduction_pct": 100,
            "mitigation_cost_m_eur": spend,
        },
    )
    assert response.status_code == 200
    # One year earlier operating cash and avoided €12m carrying cost at t=0.
    avoided = 12 + 50 / 1.1 - 50 / 1.1**4
    outcome = response.json()["mitigation_analysis"]
    assert outcome["benefit_cost_ratio"] == round(avoided / spend, 2)
    assert outcome["pv_mitigation_cost_m_eur"] > 0


@pytest.mark.parametrize(
    ("overrides", "error"),
    [
        ({"capex_m_eur": True}, "boolean"),
        ({"discount_rate_pct": -99.999999, "lifetime_years": 150}, "numerical range"),
        ({"annual_revenue_m_eur": 1e308, "revenue_escalation_pct": 10}, "must be finite"),
    ],
)
def test_unsupported_numeric_valuation_returns_422(
    client: TestClient,
    overrides: dict[str, object],
    error: str,
) -> None:
    body = {"capex_m_eur": 30, "annual_revenue_m_eur": 12, "opex_m_eur_per_year": 3}
    response = client.post("/v1/financial-analysis/valuation", json=body | overrides)
    assert response.status_code == 422
    assert error in response.text


def test_redispatch_report_preserves_each_source_and_scope() -> None:
    scenario = run(
        ScenarioRunRequest(
            spec=OutageSpec(
                title="Scoped operator costs",
                duration_hours=12,
                params=OutageParams(disruption="substation_outage", bus_id=5103),
            )
        )
    )
    rows = [("Redispatch", 0), ("Redispatch (Elia area)", 10), ("Redispatch (50Hertz area)", 20)]
    scenario.outputs.elia_cost_eur.breakdown = [
        CostItem(
            item=label,
            kind="operating",
            value=value,
            formula="Screening estimate",
            source=label,
            url="https://example.com/estimates",
        )
        for label, value in rows
    ]
    analysis = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    report = generate_department_reports(
        DepartmentReportsRequest(
            scenario=scenario,
            analysis=analysis,
            department="finance",
        )
    )
    materiality = assess_financial_materiality(
        MaterialityRequest(scenario=scenario, analysis=analysis)
    )
    for metrics in (report.reports[0].metrics, materiality.metrics):
        redispatch = [metric for metric in metrics if metric.id == "redispatch"]
        assert [(metric.label, metric.value) for metric in redispatch] == rows
        assert all(metric.unit == "EUR" and "12 hours" in metric.basis for metric in redispatch)
        assert all(metric.source == metric.label for metric in redispatch)
        assert all(metric.source_url == "https://example.com/estimates" for metric in redispatch)
