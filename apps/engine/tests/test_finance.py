"""Unit and HTTP tests for `delay-cost-v1` (TASKS.md T5.2)."""

import pytest
from fastapi.testclient import TestClient

from engine.finance import (
    FinanceCompareRequest,
    WeightedCaseInput,
    compare_finance,
    irr,
    npv,
)
from engine.models import ILLUSTRATIVE_SCREENING_DEFAULT, SOURCE_REQUEST


def test_hand_calculated_npv_and_irr_match() -> None:
    """Hand-calculated check: -100 at t=0, +60 at t=1, +60 at t=2 at 10% WACC.

    NPV = -100 + 60/1.1 + 60/1.21 = -100 + 54.54545... + 49.58677... = +4.13223...
    """
    flows = [-100.0, 60.0, 60.0]
    assert abs(npv(0.10, flows) - 4.1322314) < 1e-5
    r = irr(flows)
    assert r is not None
    assert abs(r - 0.130662386) < 1e-5
    assert abs(npv(r, flows)) < 1e-6

    # Same cash flows via compare_finance (1-yr build, 2-yr life, 0 delay, 10% discount)
    res = compare_finance(
        FinanceCompareRequest(
            capex_m_eur=100.0,
            annual_revenue_m_eur=70.0,
            opex_m_eur_per_year=10.0,
            construction_years=1,
            lifetime_years=2,
            discount_rate_pct=10.0,
            delay_months=0.0,
            delay_cost_m_eur_per_month=0.0,
            equipment_share_pct=0.0,
            mitigation_cost_m_eur=0.0,
        )
    )
    assert res.baseline.npv_m_eur == 4.1
    assert res.baseline.irr_pct == 13.07
    assert res.baseline.cash_flows_m_eur == [-100.0, 60.0, 60.0]
    assert res.data_origin == "model"
    assert res.exclusions


def test_capex_breakdown_discounted_bcr_and_negative_shock_regression() -> None:
    for mit_cost in (5.0, 15.0, 25.0, 50.0, 100.0):
        res = compare_finance(
            FinanceCompareRequest(
                capex_m_eur=600.0,
                annual_revenue_m_eur=85.0,
                opex_m_eur_per_year=12.0,
                lifetime_years=30,
                discount_rate_pct=6.5,
                construction_years=3,
                delay_months=12.0,
                delay_cost_m_eur_per_month=3.5,
                equipment_share_pct=45.0,
                equipment_price_shock_pct=20.0,
                mitigation_cost_m_eur=mit_cost,
                mitigation_delay_reduction_pct=60.0,
                mitigation_equip_reduction_pct=40.0,
            )
        )
        assert res.capex_breakdown.equipment_shock_m_eur == 54.0
        assert res.capex_breakdown.delay_carrying_m_eur == 42.0
        assert res.capex_breakdown.overrun_m_eur == 96.0
        ma = res.mitigation_analysis
        assert ma.benefit_cost_ratio is not None
        assert (ma.benefit_cost_ratio > 1.0) == (ma.net_npv_gain_m_eur > 0.0)
        assert ma.recommended == (ma.net_npv_gain_m_eur > 0.0)

    # Negative equipment shock (savings) must not be eroded by mitigation
    savings = compare_finance(
        FinanceCompareRequest(
            capex_m_eur=600.0,
            annual_revenue_m_eur=85.0,
            opex_m_eur_per_year=12.0,
            equipment_share_pct=45.0,
            equipment_price_shock_pct=-15.0,
            delay_months=0.0,
            mitigation_cost_m_eur=10.0,
        )
    )
    assert savings.mitigated.equipment_price_shock_pct == -15.0


def test_weighted_exposure_isolates_unmitigated_calm_and_rejects_bad_weights() -> None:
    res = compare_finance(
        FinanceCompareRequest(
            project_kind="onshore_line",
            delay_months=12.0,
            equipment_price_shock_pct=18.0,
            mitigation_cost_m_eur=18.0,
            weighted_cases=[
                WeightedCaseInput(name="calm", weight=0.50, delay_months=0.0),
                WeightedCaseInput(
                    name="stressed", weight=0.35, delay_months=12.0, equipment_price_shock_pct=18.0
                ),
                WeightedCaseInput(
                    name="severe", weight=0.15, delay_months=24.0, equipment_price_shock_pct=28.0
                ),
            ],
        )
    )
    assert res.weighted_exposure is not None
    calm = res.weighted_exposure.cases[0]
    assert calm.capex_overrun_m_eur == 0.0
    assert calm.delta_npv_m_eur == 0.0
    assert res.weighted_exposure.worst_case.name == "severe"
    assert res.weighted_exposure.expected_delta_npv_m_eur < 0.0
    assert any(a.source == ILLUSTRATIVE_SCREENING_DEFAULT for a in res.assumptions)
    assert any(a.source == SOURCE_REQUEST for a in res.assumptions)

    with pytest.raises(ValueError, match=r"sum to 1\.0"):
        FinanceCompareRequest(
            weighted_cases=[
                WeightedCaseInput(name="a", weight=0.5),
                WeightedCaseInput(name="b", weight=0.3),
            ]
        )


def test_finance_compare_endpoint(client: TestClient) -> None:
    ok = client.post(
        "/v1/finance/compare",
        json={
            "project_kind": "onshore_line",
            "capex_m_eur": 600,
            "annual_revenue_m_eur": 80,
            "opex_m_eur_per_year": 11,
            "delay_months": 12,
            "equipment_price_shock_pct": 18,
            "weighted_cases": [
                {"name": "calm", "weight": 0.5, "delay_months": 0},
                {
                    "name": "stressed",
                    "weight": 0.35,
                    "delay_months": 12,
                    "equipment_price_shock_pct": 18,
                },
                {
                    "name": "severe",
                    "weight": 0.15,
                    "delay_months": 24,
                    "equipment_price_shock_pct": 28,
                },
            ],
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["data_origin"] == "model"
    assert body["model_version"] == "delay-cost-v1"
    assert body["weighted_exposure"]["cases"][0]["delta_npv_m_eur"] == 0.0

    # Reject weights whose sum is not 1.0
    bad = client.post(
        "/v1/finance/compare",
        json={
            "weighted_cases": [
                {"name": "calm", "weight": 0.6},
                {"name": "stressed", "weight": 0.6},
            ]
        },
    )
    assert bad.status_code == 422
