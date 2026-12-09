"""Scenario Lab reports project existing outputs into audience-specific views."""

from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from test_cost_of_disruption import MOCKS, delay_run

from engine.financial_analysis import disruption_reference as reference
from engine.financial_analysis import macro_data
from engine.financial_analysis.department_reports import (
    Department,
    DepartmentReport,
    DepartmentReportsRequest,
    DepartmentReportsResponse,
    ReportEvidence,
    ReportMetric,
    generate_department_reports,
)
from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    CostOfDisruptionResponse,
    ProjectInputs,
    analyze_cost_of_disruption,
)
from engine.grid.network import network
from engine.scenario.context import EventContext, TrackedProject
from engine.scenario.run import ScenarioRunRequest, ScenarioRunResponse, run
from engine.scenario.spec import validate_spec

ENDPOINT = "/v1/financial-analysis/department-reports"


@pytest.fixture(autouse=True)
def prevent_network(monkeypatch: pytest.MonkeyPatch) -> None:
    def blocked(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("Department reporting attempted a live fetch.")

    monkeypatch.setattr(macro_data, "_urlopen_https", blocked)


def metrics(report: DepartmentReport) -> dict[str, ReportMetric]:
    return {metric.id: metric for metric in report.metrics}


def run_http_workflow(
    client: TestClient,
    request: ScenarioRunRequest,
    financial_inputs: dict[str, Any] | None = None,
) -> tuple[ScenarioRunResponse, CostOfDisruptionResponse, DepartmentReportsResponse]:
    run_response = client.post("/v1/scenario/run", json=request.model_dump(mode="json"))
    assert run_response.status_code == 200
    scenario = run_response.json()
    cost_response = client.post(
        "/v1/financial-analysis/cost-of-disruption",
        json={"scenario": scenario, **(financial_inputs or {})},
    )
    assert cost_response.status_code == 200
    analysis = cost_response.json()
    assert analysis["enhanced_sensitivity"]
    response = client.post(ENDPOINT, json={"scenario": scenario, "analysis": analysis})
    assert response.status_code == 200
    return (
        ScenarioRunResponse.model_validate(scenario),
        CostOfDisruptionResponse.model_validate(analysis),
        DepartmentReportsResponse.model_validate(response.json()),
    )


def test_project_delay_http_workflow_returns_matrix_and_all_reports(client: TestClient) -> None:
    key = "mock_onshore_line"
    request = ScenarioRunRequest(
        spec=delay_run(key).spec,
        projects=[TrackedProject(key=key, name="Illustrative line", kind="onshore_line")],
    )
    _, analysis, result = run_http_workflow(
        client,
        request,
        {
            "mock_project_id": key,
            "overrides": {"equipment_price_shock_pct": 10},
            "sensitivity_options": {
                "two_way": {"delay_months": [0, 6], "equipment_price_shock_pct": [0, 10]},
            },
        },
    )
    assert analysis.status == "complete"
    enhanced = analysis.enhanced_sensitivity
    assert enhanced is not None
    assert enhanced.tornado
    assert enhanced.two_way is not None
    assert len(enhanced.two_way.cells) == 4
    assert all(cell.status == "valid" for cell in enhanced.two_way.cells)
    reports = {report.department: report for report in result.reports}
    assert len(reports) == 7
    finance = metrics(reports["finance"])
    assert finance["case_npv"].value == 350.9
    assert finance["additional_expenditure"].value == pytest.approx(
        enhanced.two_way.cells[-1].values_m_eur["additional_expenditure_m_eur"]
    )


@pytest.mark.parametrize("mock", MOCKS, ids=[mock["id"] for mock in MOCKS])
def test_project_reports_share_validated_financial_values(mock: dict[str, Any]) -> None:
    evidence = ReportEvidence.model_validate(
        {
            "event": {
                "id": "event-1",
                "title": "Permit decision under review",
                "kind": "decision",
                "categories": ["permitting_legal"],
                "evidence_status": "unverified",
            },
            "confidence": 0.6,
            "relevance": 2,
            "categories_origin": "rules",
            "sources": [
                {
                    "title": "Published decision",
                    "url": "https://example.com/decision",
                    "source_name": "Example authority",
                    "source_tier": 1,
                    "is_syndicated_copy": True,
                    "via_gdelt": True,
                }
            ],
        }
    )
    scenario = run(
        ScenarioRunRequest(
            spec=delay_run(mock["id"]).spec,
            event=evidence.event,
            projects=[
                TrackedProject(key=mock["id"], name="Example project", kind=mock["project_kind"]),
            ],
        )
    )
    analysis = analyze_cost_of_disruption(
        CostOfDisruptionRequest(
            scenario=scenario,
            mock_project_id=mock["id"],
            overrides=ProjectInputs(equipment_price_shock_pct=10, mitigation_cost_m_eur=3),
            residual_project_npv_loss_m_eur=4,
        )
    )
    request = DepartmentReportsRequest(scenario=scenario, analysis=analysis, evidence=evidence)
    result = generate_department_reports(request)
    reports = {report.department: report for report in result.reports}
    assert len(reports) == 7
    assert result.not_applicable_departments == ["grid_operations"]
    assert result.scenario_run_hash == analysis.scenario_run_hash
    assert result.analysis_inputs_hash == analysis.inputs_hash
    assert result.event_id == "event-1"
    assert result.generated_at.utcoffset() is not None
    assert "finance-v4" in result.model_versions
    assert "actions-v1" in result.model_versions
    assert all(report.illustrative for report in reports.values())
    assert all("illustrative" in " ".join(report.executive_summary) for report in reports.values())

    project = analysis.project_financial
    assert project is not None
    assert project.valuation is not None
    assert project.capex_exposure is not None
    assert project.funding is not None
    assert project.interest is not None
    assert project.mitigation is not None
    finance = metrics(reports["finance"])
    executive = metrics(reports["executive_management"])
    assert finance["case_npv"] == executive["case_npv"]
    assert finance["npv_loss"] == executive["npv_loss"]
    assert finance["case_npv"].value == project.valuation["npv_m_eur"]
    assert finance["capex"].value == project.capex_exposure["scenario_total_capex_m_eur"]
    assert (
        finance["annual_opex"].value
        == project.valuation["operating_projection"]["opex"]["scenario_annual_m_eur"]
    )
    assert "carrying_cost" not in finance
    assert all(
        metric.id != "total_cost" for report in reports.values() for metric in report.metrics
    )
    treasury = metrics(reports["treasury"])
    assert "case_npv" not in treasury
    assert treasury["funding"].value == project.funding["additional_expenditure_m_eur"]
    assert treasury["incremental_interest"].value == project.interest["incremental_interest_m_eur"]
    assert all(
        bar.metric == "incremental_interest_m_eur"
        for bar in reports["treasury"].sensitivity_findings
    )
    assert reports["finance"].sensitivity_findings
    assert reports["project_delivery"].sensitivity_findings
    delivery = metrics(reports["project_delivery"])
    assert delivery["delay"].value == 6
    assert delivery["carrying_cost"].value == project.delay_carrying_m_eur
    assert delivery["carrying_cost"].unit == "EUR million"
    assert (
        delivery["deferred_benefits"]
        == metrics(reports["economics_system_planning"])["deferred_benefits"]
    )
    procurement = metrics(reports["procurement"])
    assert procurement["equipment_shock"].origin == "user_input"
    assert procurement["equipment_exposure"].origin == "mock"
    assert procurement["grid_material_cost_index"].value == pytest.approx(117.54, abs=0.01)
    assert procurement["construction_price_growth"].source == "Eurostat"
    assert procurement["construction_price_growth"].observation_period
    assert procurement["construction_price_growth"].retrieved_at
    mitigation = reports["procurement"].mitigation
    assert mitigation is not None
    assert (
        mitigation.conditional_net_benefit_m_eur
        == project.mitigation["conditional_net_benefit_m_eur"]
    )
    assert mitigation.probability_pct is None
    assert mitigation.expected_net_benefit_m_eur is None
    assert reports["treasury"].mitigation is None
    security = reports["security_risk"]
    assert security.evidence == evidence
    assert security.evidence_status == "unverified"
    assert security.recommended_actions
    assert all(
        action.conditional for action in security.recommended_actions if action.kind != "verify"
    )
    assert all(
        key in executive
        for alt in reports["executive_management"].alternatives
        for key in alt.metric_ids
    )
    selected = generate_department_reports(request.model_copy(update={"department": "treasury"}))
    assert selected.reports == [reports["treasury"]]


def test_missing_inputs_and_historical_snapshots() -> None:
    scenario = delay_run()
    analysis = analyze_cost_of_disruption(
        CostOfDisruptionRequest(scenario=scenario, as_of=date(2021, 1, 1))
    )
    output = generate_department_reports(
        DepartmentReportsRequest(scenario=scenario, analysis=analysis)
    )
    reports = {report.department: report for report in output.reports}
    assert output.analysis_status == "unavailable"
    assert reports["finance"].analysis_status == "unavailable"
    assert metrics(reports["finance"])["case_npv"].value is None
    assert reports["finance"].missing_information
    assert reports["procurement"].mitigation is None
    assert not reports["finance"].illustrative
    assert not any(
        metric.perspective == "historical_context"
        for report in output.reports
        for metric in report.metrics
    )
    assert any(
        item.field == "event_sources" for item in reports["security_risk"].missing_information
    )


@pytest.mark.parametrize(
    ("kind", "params", "report_department"),
    [
        ("winter_stress", {"wind_factor": 0.2}, "grid_operations"),
        ("solar_surplus", {"solar_factor": 1.5}, "grid_operations"),
        (
            "large_load",
            {"sites": [{"name": "Test site", "lat": 51.2, "lon": 4.4, "country": "BE", "mw": 400}]},
            "grid_operations",
        ),
        ("price_policy", {"co2_eur_t": 100}, "procurement"),
    ],
)
def test_operational_reports_follow_scenario_scope(
    client: TestClient, kind: str, params: dict[str, Any], report_department: Department
) -> None:
    scenario, analysis, result = run_http_workflow(
        client,
        ScenarioRunRequest(spec=validate_spec({"type": kind, "title": kind, "params": params})),
    )
    enhanced = analysis.enhanced_sensitivity
    assert enhanced is not None
    if enhanced.status == "unavailable":
        assert enhanced.limitations
        assert not enhanced.points
    reports = {report.department: report for report in result.reports}
    assert result.analysis_status == "partial"
    assert "treasury" in result.not_applicable_departments
    assert "case_npv" not in metrics(reports["finance"])
    economics = reports["economics_system_planning"]
    assert metrics(economics)["system_cost"].value is None
    assert economics.missing_information
    assert "elia_cost_eur" not in str(result.model_dump())
    scoped = metrics(reports[report_department])
    if kind == "price_policy":
        assert scoped["loss_purchase"].value == 4_600_000
        assert scoped["loss_purchase"].unit == "EUR"
    else:
        assert scenario.load_flow is not None
        assert scoped["unserved_energy"].value == scenario.load_flow.unserved_mwh
    if kind == "large_load":
        proxy = next(
            item
            for item in analysis.operator_financial.investment_proxies
            if item.item.startswith("Grid connection")
        )
        assert scoped["connection"].value == proxy.value
        assert scoped["connection"].source_url == proxy.url


def test_outage_separates_reliability_redispatch_and_history(client: TestClient) -> None:
    net = network()
    bus = next(
        b for b in net.bus_ids if net.buses[b]["name"] == "Zeebrugge" and net.buses[b]["kv"] == 380
    )
    _, analysis, report = run_http_workflow(
        client,
        ScenarioRunRequest(
            spec=validate_spec(
                {
                    "type": "outage",
                    "title": "Station outage",
                    "params": {"disruption": "substation_outage", "bus_id": bus},
                }
            ),
        ),
    )
    reports = {item.department: item for item in report.reports}
    economics = metrics(reports["economics_system_planning"])
    grid = metrics(reports["grid_operations"])
    assert economics["reliability_loss"].value == analysis.societal.belgian_reliability_cost_m_eur
    assert economics["reliability_loss"].perspective == "societal"
    assert economics["voll"].value == 12_832.48
    assert economics["voll"].origin == "benchmark"
    assert economics["voll"].source_url
    assert economics["voll"].observation_period
    congestion = economics["historical_congestion_expenditure"]
    assert congestion.origin == "observed"
    assert congestion.unit == "EUR/month"
    assert congestion.perspective == "historical_context"
    assert "Elia Transmission Belgium SA" in congestion.source
    assert congestion.retrieved_at
    assert "redispatch" not in economics
    assert "reliability_loss" not in grid
    assert all(
        action.eur_at_stake is None
        for action in reports["grid_operations"].recommended_actions
        if "separately scoped" in action.eur_basis
    )
    assert reports["economics_system_planning"].sensitivity_findings
    assert "16033" not in report.model_dump_json()


def test_pinned_mount_layout(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    # The reader must use the configured directory and find the sibling panel in Compose.
    financial = tmp_path / "financial-reference"
    financial.mkdir()
    (tmp_path / "commodities_eur_panel_5y.csv").write_text(
        "date_utc,grid_material_cost_index_base100\n2026-12-08,117.54\n", encoding="utf-8"
    )
    monkeypatch.setenv("ENGINE_FINANCIAL_REFERENCE_DIR", str(financial))
    context = reference.report_context("2026-12-09", "BE")
    assert set(context) == {"grid_material_cost_index"}
    assert context["grid_material_cost_index"]["value"] == "117.54"


def test_unusable_optional_observations_do_not_hide_other_results(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    financial = tmp_path / "financial-reference"
    financial.mkdir()
    (tmp_path / "commodities_eur_panel_5y.csv").write_text(
        "date_utc,grid_material_cost_index_base100\n2026-12-08,117.54\n2026-12-09,not-a-price\n",
        encoding="utf-8",
    )
    (financial / f"elia_congestion_asof_{reference.REFERENCE_VINTAGE}.csv").write_text(
        "component,value\ncongbesystem_redispatchingandcountertrading,123\n", encoding="utf-8"
    )
    monkeypatch.setenv("ENGINE_FINANCIAL_REFERENCE_DIR", str(financial))
    _, _, result = run_http_workflow(
        client,
        ScenarioRunRequest(
            spec=validate_spec(
                {"type": "price_policy", "title": "Carbon price", "params": {"co2_eur_t": 100}}
            )
        ),
    )
    reports = {report.department: report for report in result.reports}
    procurement = metrics(reports["procurement"])
    assert procurement["grid_material_cost_index"].value == 117.54
    assert procurement["loss_purchase"].value == 4_600_000
    economics = reports["economics_system_planning"]
    assert "historical_congestion_expenditure" not in metrics(economics)
    assert any("No usable pinned Elia" in limitation for limitation in economics.limitations)


def test_api_accepts_exact_run_and_rejects_mismatches(client: TestClient) -> None:
    event = EventContext(
        id="event-1", title="Example permit review", evidence_status="corroborated"
    )
    request = ScenarioRunRequest(spec=delay_run().spec, event=event)
    response = client.post("/v1/scenario/run", json=request.model_dump(mode="json"))
    assert response.status_code == 200
    scenario = response.json()
    response = client.post("/v1/financial-analysis/cost-of-disruption", json={"scenario": scenario})
    assert response.status_code == 200
    evidence = event.model_dump(mode="json")
    body = {"scenario": scenario, "analysis": response.json()}
    response = client.post(ENDPOINT, json=body | {"department": "grid_operations"})
    assert response.status_code == 200
    assert response.json()["reports"] == []
    assert response.json()["not_applicable_departments"] == ["grid_operations"]
    for changed in (
        {"scenario": scenario | {"headline": "Another run of the same spec"}},
        {"analysis": body["analysis"] | {"scenario_run_hash": None}},
        {"evidence": {"event": evidence | {"id": "other-event"}}},
        {"evidence": {"event": evidence | {"evidence_status": "disputed"}}},
    ):
        response = client.post(ENDPOINT, json=body | changed)
        assert response.status_code == 422
    response = client.post(ENDPOINT, json=body | {"department": "treasury"})
    assert response.status_code == 200
    assert response.json()["reports"][0]["department"] == "treasury"
    paths = client.get("/openapi.json").json()["paths"]
    assert paths[ENDPOINT]["post"]["operationId"] == "generateDepartmentReports"
    assert paths["/v1/scenario/run"]["post"]["operationId"] == "runScenario"
    assert paths["/v1/financial-analysis/cost-of-disruption"]["post"]["operationId"] == (
        "analyzeCostOfDisruption"
    )
