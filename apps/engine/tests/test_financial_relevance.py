"""Financial workflow decisions reuse validated, separately scoped engine outputs."""

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_cost_of_disruption import delay_run

from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    ProjectInputs,
    ProjectProfile,
    analyze_cost_of_disruption,
    scenario_run_hash,
)
from engine.financial_analysis.disruption_sensitivity import InputProvenance
from engine.financial_analysis.impact import SystemImpactResponse, calculate_system_impact
from engine.financial_analysis.relevance import (
    AssessmentContext,
    AssessmentSnapshot,
    EligibilityRequest,
    ImpactLink,
    MatchedSystemImpact,
    MaterialityAssessment,
    MaterialityRequest,
    MetricComparison,
    assess_financial_eligibility,
    assess_financial_materiality,
    assess_financial_reassessment,
    filter_materiality,
    filter_sort_materiality,
    financial_assessment_snapshot,
)
from engine.grid.network import network
from engine.scenario.run import ScenarioRunRequest, run
from engine.scenario.spec import validate_spec


def test_permit_exposure_requires_inputs_and_offers_explicit_mock() -> None:
    scenario = delay_run()
    request = EligibilityRequest(
        spec=scenario.spec,
        project_kind="onshore_line",
        links=[
            ImpactLink(
                pathway="project_delay",
                exposure="Ventilus",
                consequence="Permit suspension delays commissioning",
                source="Verified permit record",
                confirmed=True,
            ),
        ],
    )
    partial = assess_financial_eligibility(request)
    assert partial.context.event_id == "event-1"
    assert partial.status == "eligible_partial"
    assert partial.mock_assumptions_available
    assert "remaining_capex_m_eur" in partial.missing_inputs
    assert all(item.origin != "mock" for item in partial.available_inputs)
    ready = assess_financial_eligibility(
        request.model_copy(update={"mock_project_id": "mock_onshore_line"})
    )
    assert ready.status == "eligible_ready"
    assert not ready.missing_inputs
    assert any(item.origin == "mock" for item in ready.available_inputs)


def test_international_supply_risk_has_identifiable_procurement_exposure() -> None:
    result = assess_financial_eligibility(
        EligibilityRequest(
            project_key="ventilus",
            links=[
                ImpactLink(
                    pathway="equipment_procurement",
                    exposure="German supplier on the equipment shortlist",
                    consequence="Documented shortage may raise uncommitted package costs",
                    source="Supplier notice linked by Procurement",
                    confirmed=True,
                )
            ],
        )
    )
    assert result.status == "pending_inputs"
    assert "exposed_equipment_m_eur" in result.missing_inputs
    assert "equipment_price_shock_pct" in result.required_inputs


@pytest.mark.parametrize("event_id", ["unrelated-international", "peaceful-demonstration"])
def test_event_without_exposure_remains_available_to_intelligence(event_id: str) -> None:
    result = assess_financial_eligibility(
        EligibilityRequest(context=AssessmentContext(event_id=event_id, event_origin="observed"))
    )
    assert result.status == "not_applicable"
    assert result.context.event_id == event_id
    assert result.models == []


def test_weather_exposure_requires_analyst_confirmation() -> None:
    result = assess_financial_eligibility(
        EligibilityRequest(
            links=[
                ImpactLink(
                    pathway="operational_disruption",
                    exposure="Grid equipment within the warning area",
                    consequence="Forecast conditions could reduce availability",
                    source="Weather warning and analyst hypothesis",
                )
            ],
        )
    )
    assert result.status == "analyst_review"
    assert result.analyst_confirmation_required
    assert result.missing_inputs == ["technical_scenario_result"]


@pytest.fixture(scope="module")
def outage_request() -> ScenarioRunRequest:
    net = network()
    bus = next(
        b for b in net.bus_ids if net.buses[b]["name"] == "Zeebrugge" and net.buses[b]["kv"] == 380
    )
    return ScenarioRunRequest(
        spec=validate_spec(
            {
                "type": "outage",
                "title": "Station outage",
                "event_id": "demo-case",
                "params": {"disruption": "substation_outage", "bus_id": bus},
            }
        )
    )


def test_operational_outage_pending_until_screen_is_available(
    outage_request: ScenarioRunRequest,
) -> None:
    pending = assess_financial_eligibility(EligibilityRequest(spec=outage_request.spec))
    assert pending.status == "pending_inputs"
    ready = assess_financial_eligibility(EligibilityRequest(scenario_run=run(outage_request)))
    assert ready.status == "eligible_ready"
    assert ready.models == ["cost-of-disruption-v1"]


def test_project_materiality_preserves_mixed_provenance_and_sensitivity() -> None:
    scenario = delay_run("mock_onshore_line")
    analysis = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    result = assess_financial_materiality(
        MaterialityRequest(
            context=AssessmentContext(event_origin="historical", scenario_origin="hypothetical"),
            scenario=scenario,
            analysis=analysis,
            comparison_scope="Onshore mock portfolio",
        )
    )
    metrics = {item.id: item for item in result.metrics}
    assert result.coverage == "assessed"
    assert result.illustrative
    assert result.context.event_origin == "historical"
    assert result.context.scenario_origin == "hypothetical"
    assert result.analysis_id == analysis.inputs_hash
    assert result.sensitivity == analysis.enhanced_sensitivity
    assert result.sensitivity is not None
    assert result.sensitivity.tornado
    assert result.alternatives["risk"]
    assert any(item.origin == "reference" for item in result.assumptions)
    assert any(item.origin == "mock" for item in result.assumptions)
    assert metrics["npv_loss"].value > 0
    assert metrics["delay"].unit == "months"
    assert metrics["npv_loss"].horizon.basis == "present_value"
    assert {"finance", "procurement", "project_delivery"} <= set(
        metrics["incremental_capex"].departments
    )
    assert {"finance", "treasury"} <= set(metrics["incremental_interest"].departments)


def test_partial_operator_screen_and_bound_matched_economics(
    outage_request: ScenarioRunRequest,
) -> None:
    scenario = run(outage_request)
    assert scenario.load_flow is not None
    # GridKit v3 backfeed covers the screened Zeebrugge load after this outage.
    assert scenario.load_flow.unserved_mwh == 0
    cost = scenario.outputs.elia_cost_eur
    cost.breakdown = [
        item.model_copy(update={"item": "Redispatch (Elia area)"})
        if item.item == "Redispatch"
        else item
        for item in cost.breakdown
    ]
    confirmed_input = InputProvenance(
        name="technical_fixture",
        value="demo-v1",
        source="Synthetic paired runs",
        origin="mock",
    )
    inputs = {
        "baseline": {"hours": 24, "system_cost_meur": 10, "shed_mwh": 100},
        "scenario": {"hours": 24, "system_cost_meur": 10, "shed_mwh": 0},
    }
    matched = MatchedSystemImpact(
        scenario_run_hash=scenario_run_hash(scenario),
        result=SystemImpactResponse(
            **calculate_system_impact(**inputs, model_penalty_eur_mwh=3000, voll_eur_mwh=12_832.48),
            assumptions=[],
        ),
        scope="BE model zone",
        provenance=[confirmed_input],
    )
    context = AssessmentContext(event_origin="synthetic", scenario_origin="synthetic")
    analysis = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    result = assess_financial_materiality(
        MaterialityRequest(
            context=context,
            scenario=scenario,
            analysis=analysis,
            matched_system=matched,
        )
    )
    metrics = {item.id: item for item in result.metrics}
    assert result.coverage == "partial"
    assert result.context.event_origin == "synthetic"
    assert result.context.scenario_origin == "synthetic"
    assert result.illustrative
    assert result.missing_inputs
    assert metrics["redispatch"].perspective == "operator_financial"
    assert metrics["unserved_energy"].value == 0
    assert "reliability_loss" not in metrics
    assert metrics["redispatch"].label == "Redispatch (Elia area)"
    assert metrics["system_resource_cost"].value == pytest.approx(0.3)
    assert metrics["system_resource_cost"].perspective == "system_economic"
    assert metrics["incremental_unserved_energy"].value == -100
    loss = metrics["incremental_reliability_loss"]
    assert loss.value == matched.result.incremental_societal_loss_m_eur
    assert loss.perspective == "societal"
    assert loss.horizon.hours == 24
    assert {"grid_operations", "security_risk", "economics_system_planning"} <= set(
        loss.departments
    )
    assert "elia_cost_eur" not in metrics
    snapshot = financial_assessment_snapshot(scenario, analysis, matched_system=matched)
    assert snapshot.technical["matched_system.technical_fixture"] == {
        "value": "demo-v1",
        "unit": None,
        "source": "Synthetic paired runs",
        "origin": "mock",
        "observation_period": None,
    }
    with pytest.raises(ValueError, match="exact operational run"):
        assess_financial_materiality(
            MaterialityRequest(
                scenario=scenario,
                analysis=analysis,
                matched_system=matched.model_copy(update={"scenario_run_hash": "another-run"}),
            )
        )


def test_missing_and_zero_are_distinct_and_sort_stays_in_its_cohort() -> None:
    scenario = delay_run("mock_onshore_line")
    req = CostOfDisruptionRequest(scenario=scenario)

    def assessment(cost: float) -> MaterialityAssessment:
        req.overrides = ProjectInputs(incremental_capex_m_eur=cost, delay_cost_m_eur_per_month=0)
        return assess_financial_materiality(
            MaterialityRequest(
                scenario=scenario,
                analysis=analyze_cost_of_disruption(req),
                comparison_scope="Same mock project",
            )
        )

    unknown = assess_financial_materiality(MaterialityRequest())
    zero, increase, decrease = (assessment(cost) for cost in (0, 10, -10))
    assert unknown.metrics == []
    assert filter_materiality([unknown, zero], {"unknown"}) == [unknown]
    metric = next(item for item in zero.metrics if item.id == "incremental_capex")
    assert metric.value == 0
    assert metric.currency == "EUR"
    comparison = MetricComparison(
        metric_id=metric.id,
        perspective=metric.perspective,
        unit=metric.unit,
        horizon=metric.horizon,
        scope="Same mock project",
        source=metric.source,
        basis=metric.basis,
        illustrative=metric.illustrative,
        scenario_origin="unknown",
        event_origin="unknown",
    )
    different_horizon = comparison.model_copy(
        update={"horizon": metric.horizon.model_copy(update={"basis": "annual", "years": 1})}
    )
    different_currency = comparison.model_copy(update={"unit": "USD million"})
    for different in (different_horizon, different_currency):
        assert filter_sort_materiality([zero], different) == []
    rows = filter_sort_materiality([unknown, zero, decrease, increase], comparison)
    assert [row.metric.value for row in rows] == [10, 0, -10]


def test_reassessment_tracks_values_provenance_versions_and_metadata() -> None:
    before = AssessmentSnapshot(
        financial={
            "delay_months": 6,
            "equipment_price_shock_pct": 12,
            "remaining_capex_m_eur.origin": "mock",
            "debt_funding_pct": 40,
        },
        technical={"unserved_mwh": 0},
        references_and_models={"benchmarks": "2026-12-09"},
        metadata={"title": "One", "notification_priority": "P0"},
    )
    assert assess_financial_reassessment(before, before).current
    metadata_only = before.model_copy(
        update={"metadata": {"title": "Two", "notification_priority": "P0"}}
    )
    assert assess_financial_reassessment(before, metadata_only).current
    after = before.model_copy(
        update={
            "financial": {
                "delay_months": 8,
                "equipment_price_shock_pct": 10,
                "remaining_capex_m_eur.origin": "project",
                "debt_funding_pct": 50,
                "commissioning_date": "2027-01-01",
            },
            "technical": {"unserved_mwh": 10},
            "references_and_models": {"benchmarks": "2026-12-10"},
        }
    )
    result = assess_financial_reassessment(before, after)
    changes = {item.field: item for item in result.changes}
    assert not result.current
    assert result.reassessment_recommended
    assert result.recalculation == ["financial", "technical", "reference_or_model"]
    assert changes["delay_months"].magnitude == 2
    assert changes["equipment_price_shock_pct"].direction == "decreased"
    assert changes["commissioning_date"].direction == "added"
    assert changes["remaining_capex_m_eur.origin"].updated == "project"
    assert changes["debt_funding_pct"].previous == 40
    assert changes["unserved_mwh"].previous == 0
    assert before.metadata["notification_priority"] == "P0"


def test_snapshot_detects_approved_project_replacing_same_mock_values() -> None:
    scenario = delay_run("mock_onshore_line")
    request = CostOfDisruptionRequest(scenario=scenario)
    original = analyze_cost_of_disruption(request)
    value = next(item for item in original.assumptions if item.name == "remaining_capex_m_eur")
    request.project_assumptions = ProjectProfile(
        project_key="mock_onshore_line",
        source="Approved case record",
        inputs=ProjectInputs(remaining_capex_m_eur=float(value.value)),
    )
    updated = analyze_cost_of_disruption(request)
    prior = financial_assessment_snapshot(scenario, original)
    current = financial_assessment_snapshot(scenario, updated)
    result = assess_financial_reassessment(prior, current)
    assert result.reassessment_recommended
    assert any(change.field == "remaining_capex_m_eur.origin" for change in result.changes)
    assert prior.financial["remaining_capex_m_eur"] == current.financial["remaining_capex_m_eur"]


def test_existing_public_api_and_explicit_probabilities(client: TestClient) -> None:
    scenario = delay_run("mock_onshore_line")
    response = client.post(
        "/v1/financial-analysis/cost-of-disruption",
        json={"scenario": scenario.model_dump(mode="json")},
    )
    assert response.status_code == 200
    assert response.json()["project_financial"]["risk"]["expected_loss_m_eur"] is None
    with pytest.raises(ValidationError, match="confidence"):
        EligibilityRequest.model_validate({"confidence": 0.99})
    analysis = analyze_cost_of_disruption(CostOfDisruptionRequest(scenario=scenario))
    with pytest.raises(ValueError, match="exact scenario run"):
        assess_financial_materiality(MaterialityRequest(scenario=delay_run(), analysis=analysis))
