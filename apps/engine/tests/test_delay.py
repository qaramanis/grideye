"""Unit and HTTP tests for `delay-v1` (TASKS.md T5.1)."""

import pytest
from fastapi.testclient import TestClient

from engine.delay import (
    PERMIT_STAGE_DELAY_MONTHS,
    DelayEstimateRequest,
    PermitStage,
    estimate_delay,
)
from engine.models import ILLUSTRATIVE_SCREENING_DEFAULT


@pytest.mark.parametrize("stage", list(PERMIT_STAGE_DELAY_MONTHS.keys()))
def test_delay_v1_covers_every_permit_stage(stage: PermitStage) -> None:
    expected_base, expected_stressed, expected_severe, _ = PERMIT_STAGE_DELAY_MONTHS[stage]
    res = estimate_delay(
        DelayEstimateRequest(
            project_key="ventilus",
            project_kind="onshore_line",
            permit_stage=stage,
            permit_evidence_status="confirmed",
        )
    )
    assert res.data_origin == "model"
    assert res.model_version == "delay-v1"
    assert res.delay_months.base == expected_base
    assert res.delay_months.stressed == expected_stressed
    assert res.delay_months.severe == expected_severe
    assert res.drivers[0].driver == f"permit_stage:{stage}"
    assert "confirmed" in res.drivers[0].reason
    assert res.screening_defaults.origin == ILLUSTRATIVE_SCREENING_DEFAULT


def test_delay_v1_combines_permit_supply_and_geopolitics_and_caps() -> None:
    res = estimate_delay(
        DelayEstimateRequest(
            project_key="princess-elisabeth-island",
            project_kind="offshore_hub",
            permit_stage="suspended",
            risk_categories=[
                "contractor_supply",
                "geopolitics_trade",
                "protest_public_order",
                "contractor_supply",  # duplicate should be deduplicated
            ],
        )
    )
    # suspended (10/15/24) + contractor (3/6/10) + geopolitics (2/5/9) + protest (1/2/5)
    assert res.delay_months.base == 16
    assert res.delay_months.stressed == 28
    assert res.delay_months.severe == 48
    assert res.equipment_price_shock_pct.stressed == 18.0
    assert len(res.drivers) == 4


def test_delay_v1_quiet_project_returns_illustrative_screening_range() -> None:
    res = estimate_delay(DelayEstimateRequest(project_kind="interconnector"))
    assert res.delay_months.base == 0
    assert res.delay_months.stressed == 6
    assert res.delay_months.severe == 12
    assert res.drivers[0].driver == "quiet_baseline"
    assert any(a.source == ILLUSTRATIVE_SCREENING_DEFAULT for a in res.assumptions)


def test_delay_estimate_endpoint(client: TestClient) -> None:
    resp = client.post(
        "/v1/delay/estimate",
        json={
            "project_key": "ventilus",
            "project_kind": "onshore_line",
            "permit_stage": "appeal_filed",
            "permit_evidence_status": "corroborated",
            "risk_categories": ["environment", "regulation_policy"],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["data_origin"] == "model"
    assert body["delay_months"] == {"base": 9, "stressed": 19, "severe": 33}
    assert len(body["drivers"]) == 3

    bad = client.post("/v1/delay/estimate", json={"permit_stage": "not_a_stage"})
    assert bad.status_code == 422


def test_delay_monte_carlo_is_repeatable_and_ordered() -> None:
    req = DelayEstimateRequest(
        project_key="suedostlink",
        project_kind="onshore_hvdc",
        permit_stage="suspended",
        risk_categories=["contractor_supply", "environment"],
        monte_carlo_samples=2000,
        monte_carlo_seed=123,
    )
    r1 = estimate_delay(req)
    r2 = estimate_delay(req)
    assert r1.monte_carlo == r2.monte_carlo
    mc = r1.monte_carlo
    assert r1.delay_months.base <= mc.p10_months <= mc.p50_months <= mc.p90_months
    assert mc.p90_months <= r1.delay_months.severe
    assert mc.seed == 123
    assert mc.samples == 2000
