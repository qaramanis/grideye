"""Cost of Disruption integration using Scenario Lab runs and pinned reference inputs."""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from test_scenario import PROJECTS

from engine.financial_analysis import macro_data
from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    analyze_cost_of_disruption,
)
from engine.grid.network import network
from engine.scenario.context import TrackedProject
from engine.scenario.run import ScenarioRunRequest, ScenarioRunResponse, run
from engine.scenario.spec import ProjectDelaySpec, validate_spec

REFERENCE = Path(__file__).resolve().parents[3] / "data" / "reference" / "financial"
MOCKS = json.loads((REFERENCE / "mock_project_assumptions.json").read_text(encoding="utf-8"))[
    "projects"
]


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    def blocked(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("Cost of Disruption attempted a live fetch.")

    monkeypatch.setattr(macro_data, "_urlopen_https", blocked)


def delay_run(
    key: str = "ventilus", projects: list[TrackedProject] | None = None
) -> ScenarioRunResponse:
    spec = ProjectDelaySpec.model_validate(
        {
            "title": "Six-month delay",
            "event_id": "event-1",
            "params": {"project_key": key, "delay_years": 0.5},
        }
    )
    return run(
        ScenarioRunRequest(spec=spec, projects=projects if projects is not None else PROJECTS)
    )


@pytest.mark.parametrize(
    ("index", "npv", "loss", "funding", "interest", "benefits"),
    [
        (0, 481.7, 113.8, 46.80, 8.09, 8.96),
        (1, 350.9, 61.2, 22.86, 4.02, 5.03),
        (2, 484.4, 136.2, 56.25, 9.52, 10.45),
        (3, 701.3, 155.9, 64.08, 11.75, 13.94),
    ],
)
def test_mock_matches_offline_validator(
    index: int,
    npv: float,
    loss: float,
    funding: float,
    interest: float,
    benefits: float,
) -> None:
    mock = MOCKS[index]
    scenario = delay_run(
        mock["id"],
        [
            TrackedProject(key=mock["id"], name="Illustrative project", kind=mock["project_kind"]),
        ],
    )
    body = CostOfDisruptionRequest.model_validate(
        {
            "scenario": scenario,
            "overrides": {
                "equipment_price_shock_pct": mock["scenario"]["equipment_price_shock_pct"]
            },
        }
    )
    result = analyze_cost_of_disruption(body)
    repeat = analyze_cost_of_disruption(body)
    assert result == repeat
    assert result.status == "complete"
    assert result.illustrative
    assert result.screening.delay_finance == scenario.delay_finance
    assert result.screening.outputs == scenario.outputs
    assert result.event_id == "event-1"
    assert len(result.sensitivity) == 26
    enhanced = result.enhanced_sensitivity
    assert enhanced is not None
    assert enhanced.status == "complete"
    assert len(enhanced.points) == len(result.sensitivity)
    assert all(point.status == "valid" for point in enhanced.points)
    assert all(point.scenario_spec_hash == scenario.spec_hash for point in enhanced.points)
    assert [round(point.adjusted_npv_m_eur or 0, 1) for point in enhanced.points] == [
        point["npv_m_eur"] for point in result.sensitivity
    ]
    project = result.project_financial
    assert project
    assert project.valuation
    assert project.capex_exposure
    assert project.valuation["npv_m_eur"] == pytest.approx(npv)
    assert project.valuation["baseline"]["irr_pct"] is not None
    assert project.valuation["payback_years"] is not None
    assert project.valuation["delta_vs_baseline"]["npv_m_eur"] == pytest.approx(-loss)
    assert project.deferred_revenue_pv_loss_m_eur
    assert project.deferred_revenue_pv_loss_m_eur > 0
    assert project.delay_carrying_m_eur is not None
    assert project.delay_carrying_m_eur == pytest.approx(6 * mock["delay_cost_m_eur_per_month"])
    assert project.capex_exposure["incremental_risk_capex_m_eur"] == pytest.approx(
        mock["exposed_equipment_m_eur"] * 0.10 + project.delay_carrying_m_eur / 2,
    )
    assert project.funding
    assert project.funding["additional_debt_m_eur"] == pytest.approx(funding)
    assert project.interest
    assert project.interest["incremental_interest_m_eur"] == pytest.approx(interest, abs=0.005)
    assert project.risk
    assert project.risk["expected_loss_m_eur"] is None
    assert project.mitigation is None
    assert result.societal.deferred_benefits
    assert result.societal.deferred_benefits["deferred_benefit_cost_m_eur"] == pytest.approx(
        benefits, abs=0.005
    )
    inputs = {field.name: field for field in result.assumptions}
    assert inputs["delay_months"].value == 6
    assert inputs["baseline_new_rate_pct"].origin == "reference"
    assert inputs["baseline_new_rate_pct"].observation_period
    assert inputs["baseline_new_rate_pct"].retrieved_at
    assert inputs["baseline_new_rate_pct"].source_url


def test_tracked_project_needs_inputs_and_mock_shocks_are_never_inferred() -> None:
    scenario = delay_run()
    absent = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    assert absent.status == "unavailable"
    assert not absent.illustrative
    assert any(item.field == "remaining_capex_m_eur" for item in absent.missing_inputs)
    assert absent.screening.delay_finance == scenario.delay_finance
    result = analyze_cost_of_disruption(
        CostOfDisruptionRequest(
            scenario=scenario,
            mock_project_id="mock_onshore_line",
        )
    )
    assert result.illustrative
    assert result.project_financial
    assert result.project_financial.capex_exposure
    assert result.project_financial.capex_exposure["incremental_risk_capex_m_eur"] == pytest.approx(
        9.6
    )
    assert all(item.name != "equipment_price_shock_pct" for item in result.assumptions)


def test_project_profile_override_and_conditional_mitigation() -> None:
    scenario = delay_run()
    body = CostOfDisruptionRequest.model_validate(
        {
            "scenario": scenario,
            "mock_project_id": "mock_onshore_line",
            "project_assumptions": {
                "project_key": "ventilus",
                "source": "Test project ledger",
                "observation_date": "2026-10-01",
                "inputs": {"delay_cost_m_eur_per_month": 3, "annual_revenue_m_eur": 83},
            },
            "overrides": {
                "delay_cost_m_eur_per_month": 4,
                "opex_escalation_pct": 0,
                "mitigation_cost_m_eur": 5,
            },
            "residual_project_npv_loss_m_eur": 10,
            "event_probability_pct": 25,
        }
    )
    result = analyze_cost_of_disruption(body)
    project = result.project_financial
    assert project
    assert project.risk
    assert project.mitigation
    assert project.delay_carrying_m_eur == 24
    assert project.risk["expected_loss_m_eur"] == pytest.approx(
        project.risk["maximum_loss_m_eur"] / 4
    )
    assert project.mitigation["conditional_avoided_loss_m_eur"] == pytest.approx(
        project.risk["maximum_loss_m_eur"] - 10,
    )
    inputs = {field.name: field for field in result.assumptions}
    assert inputs["annual_revenue_m_eur"].origin == "project"
    assert inputs["annual_revenue_m_eur"].observation_period == "2026-10-01"
    assert inputs["delay_cost_m_eur_per_month"].origin == "user_input"
    assert inputs["opex_escalation_pct"].value == 0


def test_real_project_can_return_partial_valuation_without_mock_data() -> None:
    scenario = delay_run()
    request = CostOfDisruptionRequest.model_validate(
        {
            "scenario": scenario,
            "project_assumptions": {
                "project_key": "ventilus",
                "source": "Test project ledger",
                "inputs": {
                    "valuation_perspective": "full_project",
                    "capex_m_eur": 600,
                    "construction_years": 3,
                    "annual_revenue_m_eur": 80,
                    "opex_m_eur_per_year": 11,
                    "lifetime_years": 35,
                    "discount_rate_pct": 6.5,
                    "delay_cost_m_eur_per_month": 3,
                },
            },
        }
    )
    result = analyze_cost_of_disruption(request)
    assert result.status == "partial"
    assert not result.illustrative
    assert result.project_financial
    assert result.project_financial.valuation
    assert result.project_financial.valuation["valuation_perspective"] == "full_project"
    assert result.project_financial.delay_carrying_m_eur == 18
    assert result.project_financial.funding is None
    expenditure = next(
        field for field in result.assumptions if field.name == "incremental_cash_expenditure_m_eur"
    )
    assert expenditure.value == 18
    assert any(item.field == "approved_capex_m_eur" for item in result.missing_inputs)
    assert any(item.field == "annual_economic_benefit_m_eur" for item in result.missing_inputs)


def test_unmounted_reference_directory_reports_missing_mock(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("ENGINE_FINANCIAL_REFERENCE_DIR", str(tmp_path))
    result = analyze_cost_of_disruption(
        CostOfDisruptionRequest(
            scenario=delay_run(),
            mock_project_id="mock_onshore_line",
        )
    )
    assert result.status == "unavailable"
    assert any(item.field == "mock_project_id" for item in result.missing_inputs)


def test_outage_prices_only_belgian_mwh_once() -> None:
    net = network()
    bus = next(
        b for b in net.bus_ids if net.buses[b]["name"] == "Drogenbos" and net.buses[b]["kv"] == 380
    )
    scenario = run(
        ScenarioRunRequest(
            spec=validate_spec(
                {
                    "type": "outage",
                    "title": "Station outage",
                    "params": {"disruption": "substation_outage", "bus_id": bus},
                }
            )
        )
    )
    assert scenario.load_flow is not None
    old_voll = scenario.load_flow.value_of_lost_load[0]
    assert old_voll.voll_eur_mwh == 16033
    result = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    assert result.status == "partial"
    assert result.societal.belgian_voll_eur_mwh == 12832.48
    assert result.societal.belgian_reliability_cost_m_eur == pytest.approx(
        old_voll.unserved_mwh * 12832.48 / 1e6,
    )
    assert all(item.item == "Redispatch" for item in result.operator_financial.expenditure_proxies)
    assert result.system_economic.adjusted_economic_cost_m_eur is None
    assert result.screening.outputs == scenario.outputs
    enhanced = result.enhanced_sensitivity
    assert enhanced is not None
    assert enhanced.status == "complete"
    assert {point.metric for point in enhanced.points} == {"belgian_reliability_cost_m_eur"}
    assert all(point.adjusted_npv_m_eur is None for point in enhanced.points)
    duration = next(
        p
        for p in enhanced.points
        if p.parameter == "grid_duration_hours" and p.requested_change == 10
    )
    assert duration.adjusted_value_m_eur == pytest.approx(
        old_voll.unserved_mwh * 1.1 * 12832.48 / 1e6
    )
    historical = analyze_cost_of_disruption(
        CostOfDisruptionRequest.model_validate(
            {
                "scenario": scenario,
                "as_of": "2021-12-01",
            }
        )
    )
    assert historical.societal.belgian_voll_eur_mwh is None
    assert any(item.field == "belgian_voll_eur_mwh" for item in historical.missing_inputs)
    other_country = scenario.model_copy(
        update={
            "load_flow": scenario.load_flow.model_copy(
                update={"value_of_lost_load": []},
            )
        }
    )
    unpriced = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=other_country))
    assert unpriced.societal.belgian_reliability_cost_m_eur is None
    assert any(item.field == "local_voll_eur_mwh" for item in unpriced.missing_inputs)
    assert unpriced.enhanced_sensitivity is not None
    assert unpriced.enhanced_sensitivity.status == "unavailable"


@pytest.mark.parametrize(
    ("kind", "params"),
    [
        ("winter_stress", {"wind_factor": 0.2}),
        ("solar_surplus", {"solar_factor": 1.5}),
        (
            "large_load",
            {"sites": [{"name": "Test site", "lat": 51.2, "lon": 4.4, "country": "BE", "mw": 400}]},
        ),
        ("price_policy", {"co2_eur_t": 100}),
    ],
)
def test_operational_types_are_partial(kind: str, params: dict[str, Any]) -> None:
    scenario = run(
        ScenarioRunRequest(spec=validate_spec({"type": kind, "title": kind, "params": params}))
    )
    result = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    assert result.status == "partial"
    assert result.project_financial is None
    assert result.system_economic.adjusted_economic_cost_m_eur is None
    assert result.screening.outputs == scenario.outputs
    if kind == "price_policy":
        assert result.operator_financial.expenditure_proxies[0].unit == "EUR"
        assert result.operator_financial.expenditure_proxies[0].value == 4_600_000
    if kind == "large_load":
        assert result.operator_financial.investment_proxies
        assert all(item.unit == "EUR" for item in result.operator_financial.investment_proxies)


def test_api_is_additive_and_rejects_unsupported_or_mismatched_results(client: TestClient) -> None:
    scenario = delay_run()
    endpoint = "/v1/financial-analysis/cost-of-disruption"
    response = client.post(endpoint, json={"scenario": scenario.model_dump(mode="json")})
    assert response.status_code == 200
    assert response.json()["status"] == "unavailable"
    assert response.json()["model_version"] == "cost-of-disruption-v1"
    assert response.json()["enhanced_sensitivity"]["status"] == "unavailable"
    assert (
        client.post(
            endpoint, json={"scenario": scenario.model_dump(mode="json") | {"type": "other"}}
        ).status_code
        == 422
    )
    assert (
        client.post(
            endpoint,
            json={
                "scenario": scenario.model_dump(mode="json"),
                "project_assumptions": {"project_key": "wrong", "source": "Test", "inputs": {}},
            },
        ).status_code
        == 422
    )
    document = client.get("/openapi.json").json()["paths"]
    assert document["/v1/scenario/run"]["post"]["operationId"] == "runScenario"
    assert document[endpoint]["post"]["operationId"] == "analyzeCostOfDisruption"


@pytest.mark.parametrize(("capex", "expected_baseline"), [(0, 0), (100, -100)])
def test_zero_and_negative_npv_and_zero_assumptions(capex: float, expected_baseline: float) -> None:
    request = CostOfDisruptionRequest.model_validate(
        {
            "scenario": delay_run(),
            "overrides": {
                "valuation_perspective": "full_project",
                "capex_m_eur": capex,
                "construction_years": 1,
                "annual_revenue_m_eur": 0,
                "opex_m_eur_per_year": 0,
                "delay_cost_m_eur_per_month": 0,
                "discount_rate_pct": 5,
                "lifetime_years": 1,
            },
            "sensitivity_options": {
                "parameters": [
                    {"parameter": "annual_revenue_m_eur", "mode": "relative_pct", "changes": [20]},
                    {"parameter": "delay_cost_m_eur_per_month", "mode": "value", "changes": [1]},
                ]
            },
        }
    )
    result = analyze_cost_of_disruption(request).enhanced_sensitivity
    assert result is not None
    revenue, carrying = result.points
    assert revenue.original_value == revenue.effective_value == 0
    assert revenue.npv_change_m_eur == 0
    assert carrying.status == "valid"
    assert carrying.baseline_npv_m_eur == expected_baseline
    assert carrying.npv_change_m_eur is not None
    assert carrying.npv_change_m_eur < 0
    assert carrying.absolute_npv_change_m_eur == -carrying.npv_change_m_eur
    assert carrying.npv_change_pct is None


def test_point_validation_and_rate_change_units() -> None:
    options = {
        "parameters": [
            {"parameter": "discount_rate_pct", "mode": "relative_pct", "changes": [10]},
            {
                "parameter": "discount_rate_pct",
                "mode": "percentage_points",
                "changes": [-1, 1, -120],
            },
            {"parameter": "annual_revenue_m_eur", "mode": "percentage_points", "changes": [1]},
            {"parameter": "exposed_equipment_m_eur", "mode": "value", "changes": [0, 450, 451]},
            {"parameter": "remaining_capex_m_eur", "mode": "value", "changes": [10]},
            {"parameter": "delay_months", "mode": "value", "changes": [0, -1, 73]},
            {"parameter": "capex_escalation_pct", "mode": "value", "changes": [3]},
            {"parameter": "capex_m_eur", "mode": "value", "changes": [600]},
            {"parameter": "unrecognised", "mode": "value", "changes": [1]},
        ]
    }
    result = analyze_cost_of_disruption(
        CostOfDisruptionRequest.model_validate(
            {
                "scenario": delay_run(),
                "mock_project_id": "mock_onshore_line",
                "overrides": {"equipment_price_shock_pct": 10},
                "sensitivity_options": options,
            }
        )
    ).enhanced_sensitivity
    assert result is not None
    assert result.status == "partial"
    points = result.points
    assert points[0].effective_value == pytest.approx(7.15)
    assert points[1].effective_value == 5.5
    assert points[2].effective_value == 7.5
    assert points[0].npv_change_pct == pytest.approx(
        100 * (points[0].npv_change_m_eur or 0) / (points[0].baseline_npv_m_eur or 1)
    )
    assert [p.status for p in points[3:]] == [
        "rejected",
        "rejected",
        "valid",
        "valid",
        "rejected",
        "rejected",
        "valid",
        "rejected",
        "rejected",
        "unavailable",
        "unavailable",
        "rejected",
    ]
    assert all(p.reason for p in points if p.status != "valid")
    assert points[0].provenance is not None
    assert points[0].provenance.origin == "mock"
    rank = [bar.rank for bar in result.tornado]
    assert rank == list(range(1, len(rank) + 1))
    discount_bar = next(bar for bar in result.tornado if bar.parameter == "discount_rate_pct")
    assert discount_bar.lower is not None
    assert discount_bar.upper is not None
    assert discount_bar.lower.change_m_eur > 0 > discount_bar.upper.change_m_eur
    assert discount_bar.asymmetric


def test_two_way_matrix_matches_central_and_changes_expenditure_once(client: TestClient) -> None:
    scenario = delay_run()
    request = {
        "scenario": scenario.model_dump(mode="json"),
        "mock_project_id": "mock_onshore_line",
        "overrides": {"equipment_price_shock_pct": 10},
    }
    endpoint = "/v1/financial-analysis/cost-of-disruption"
    unchanged = client.post(endpoint, json=request).json()
    options = {
        "parameters": [],
        "two_way": {
            "delay_months": [0, 6, 12, -1],
            "equipment_price_shock_pct": [0, 10, -101],
        },
    }
    response = client.post(endpoint, json={**request, "sensitivity_options": options})
    assert response.status_code == 200
    result = response.json()
    assert result["inputs_hash"] != unchanged["inputs_hash"]
    assert result["sensitivity"] == unchanged["sensitivity"]
    assert result["screening"] == unchanged["screening"]
    matrix = result["enhanced_sensitivity"]["two_way"]
    cells = {
        (cell["delay_months"], cell["equipment_price_shock_pct"]): cell for cell in matrix["cells"]
    }
    assert len(cells) == 12
    assert cells[0, 0]["values_m_eur"]["npv_loss_m_eur"] == pytest.approx(0)
    assert cells[0, 0]["values_m_eur"]["additional_expenditure_m_eur"] == pytest.approx(0)
    assert cells[6, 10]["values_m_eur"]["npv_m_eur"] == pytest.approx(350.9, abs=0.05)
    assert cells[6, 10]["values_m_eur"]["npv_loss_m_eur"] == pytest.approx(61.2, abs=0.05)
    assert cells[6, 10]["values_m_eur"]["additional_expenditure_m_eur"] == pytest.approx(38.1)
    assert cells[12, 10]["values_m_eur"]["additional_expenditure_m_eur"] == pytest.approx(57.3)
    assert cells[6, -101]["status"] == cells[-1, 10]["status"] == "rejected"
    assert cells[-1, 10]["reason"]
    assert all(value is None for value in cells[-1, 10]["values_m_eur"].values())
    oversized = {"two_way": {"delay_months": list(range(9)), "equipment_price_shock_pct": [10]}}
    assert (
        client.post(endpoint, json={**request, "sensitivity_options": oversized}).status_code == 422
    )
    missing = client.post(
        endpoint,
        json={
            "scenario": request["scenario"],
            "sensitivity_options": options,
        },
    )
    assert missing.status_code == 200
    incomplete = missing.json()["enhanced_sensitivity"]["two_way"]["cells"]
    assert all(cell["status"] == "unavailable" and cell["reason"] for cell in incomplete)


def test_financing_and_mitigation_sensitivity_keep_separate_metrics() -> None:
    body = {
        "scenario": delay_run(),
        "mock_project_id": "mock_onshore_line",
        "residual_project_npv_loss_m_eur": 10,
        "sensitivity_options": {
            "parameters": [
                {
                    "parameter": "scenario_new_rate_pct",
                    "mode": "percentage_points",
                    "changes": [-1, 1],
                },
                {"parameter": "mitigation_cost_m_eur", "mode": "value", "changes": [8, 28]},
            ]
        },
    }
    analysis = analyze_cost_of_disruption(CostOfDisruptionRequest.model_validate(body))
    assert analysis.enhanced_sensitivity is not None
    low_rate, high_rate, low_cost, high_cost = analysis.enhanced_sensitivity.points
    assert low_rate.metric == high_rate.metric == "incremental_interest_m_eur"
    assert high_rate.change_m_eur == pytest.approx(2.8152)
    assert low_cost.metric == high_cost.metric == "conditional_net_benefit_m_eur"
    assert low_cost.change_m_eur == pytest.approx(10)
    assert high_cost.change_m_eur == pytest.approx(-10)
    assert all(point.adjusted_npv_m_eur is None for point in analysis.enhanced_sensitivity.points)
    assert [bar.rank for bar in analysis.enhanced_sensitivity.tornado] == [1, 1]
    body.pop("residual_project_npv_loss_m_eur")
    unavailable = analyze_cost_of_disruption(CostOfDisruptionRequest.model_validate(body))
    assert unavailable.enhanced_sensitivity is not None
    assert unavailable.enhanced_sensitivity.points[-1].status == "unavailable"
