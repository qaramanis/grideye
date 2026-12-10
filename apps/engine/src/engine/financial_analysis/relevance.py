"""Financial eligibility, materiality and change detection for analyst workflows."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, StringConstraints

from engine.financial_analysis import disruption_reference as reference
from engine.financial_analysis.department_reports import (
    Department,
    Perspective,
    ReportMetric,
    departments_for_metric,
    financial_report_metrics,
    validate_analysis_run,
)
from engine.financial_analysis.disruption import (
    CostOfDisruptionResponse,
    MissingInput,
    ProjectInputs,
    ProjectProfile,
    _Analysis,
    _project_valuation_requirements,
    _resolve_project,
)
from engine.financial_analysis.disruption_sensitivity import EnhancedSensitivity, InputProvenance
from engine.financial_analysis.impact import SystemImpactResponse
from engine.models import ILLUSTRATIVE_SCREENING_DEFAULT, Assumption
from engine.scenario.run import ScenarioRunResponse
from engine.scenario.spec import ScenarioSpec, spec_hash

Pathway = Literal[
    "project_delay",
    "construction_cost",
    "equipment_procurement",
    "material_price",
    "financing",
    "operational_disruption",
    "redispatch_congestion",
    "system_cost",
    "societal_reliability",
    "deferred_benefits",
    "new_investment",
]
Model = Literal[
    "finance-v4",
    "delay-cost-v1",
    "financing-v1",
    "cost-of-disruption-v1",
    "impact-v1",
]
EventOrigin = Literal["observed", "historical", "synthetic", "unknown"]
ScenarioOrigin = Literal["historical", "hypothetical", "synthetic", "unknown"]
EligibilityStatus = Literal[
    "eligible_ready",
    "eligible_partial",
    "pending_inputs",
    "analyst_review",
    "not_applicable",
]
Coverage = Literal["assessed", "partial", "unknown"]
Category = Literal["project", "financing", "operator", "system", "societal"]
Recalculation = Literal["financial", "technical", "reference_or_model"]
_Text = Annotated[str, StringConstraints(min_length=1, strip_whitespace=True)]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class AssessmentContext(_Model):
    event_id: str | None = None
    scenario_id: str | None = None
    event_origin: EventOrigin = "unknown"
    scenario_origin: ScenarioOrigin = "unknown"


class ImpactLink(_Model):
    """A structured exposure supplied by an analyst or upstream relevance rules."""

    pathway: Pathway
    exposure: _Text
    consequence: _Text
    source: _Text
    confirmed: bool = False


class EligibilityRequest(_Model):
    context: AssessmentContext = Field(default_factory=AssessmentContext)
    spec: ScenarioSpec | None = None
    scenario_run: ScenarioRunResponse | None = None
    links: list[ImpactLink] = Field(default_factory=list)
    project_key: str | None = None
    project_kind: str | None = None
    project_assumptions: ProjectProfile | None = None
    overrides: ProjectInputs = Field(default_factory=ProjectInputs)
    mock_project_id: str | None = None
    available_inputs: list[InputProvenance] = Field(default_factory=list)
    as_of: date = date.fromisoformat(reference.REFERENCE_VINTAGE)


class EligibilityAssessment(_Model):
    context: AssessmentContext
    status: EligibilityStatus
    pathways: list[ImpactLink]
    models: list[Model]
    required_inputs: list[str]
    available_inputs: list[InputProvenance]
    missing_inputs: list[str]
    mock_assumptions_available: bool
    analyst_confirmation_required: bool
    reasons: list[str]
    limitations: list[str]


_PATHWAYS: dict[Pathway, tuple[Model, tuple[str, ...]]] = {
    "project_delay": ("finance-v4", ("project_key", "delay_months")),
    "construction_cost": ("finance-v4", ("project_key", "incremental_capex_m_eur")),
    "equipment_procurement": (
        "finance-v4",
        ("project_key", "exposed_equipment_m_eur", "equipment_price_shock_pct"),
    ),
    "material_price": (
        "finance-v4",
        ("project_key", "exposed_equipment_m_eur", "equipment_price_shock_pct"),
    ),
    "financing": (
        "financing-v1",
        ("project_key", "incremental_cash_expenditure_m_eur", "debt_funding_pct"),
    ),
    "operational_disruption": ("cost-of-disruption-v1", ("technical_scenario_result",)),
    "redispatch_congestion": ("cost-of-disruption-v1", ("technical_scenario_result",)),
    "system_cost": (
        "impact-v1",
        (
            "matched_system_costs_m_eur",
            "matched_simulation_hours",
            "embedded_shedding_penalty",
            "baseline_unserved_mwh",
            "scenario_unserved_mwh",
        ),
    ),
    "societal_reliability": (
        "impact-v1",
        ("baseline_unserved_mwh_by_zone", "scenario_unserved_mwh_by_zone", "applicable_voll"),
    ),
    "deferred_benefits": (
        "impact-v1",
        (
            "delay_months",
            "annual_economic_benefit_m_eur",
            "social_discount_rate_pct",
            "lifetime_years",
            "planned_commissioning_years",
        ),
    ),
    "new_investment": (
        "cost-of-disruption-v1",
        ("technical_scenario_result", "investment_cost_basis"),
    ),
}


def _context(context: AssessmentContext, event_id: str | None) -> AssessmentContext:
    if event_id is not None and context.event_id not in (None, event_id):
        raise ValueError("Assessment event does not match the scenario event.")
    return context.model_copy(update={"event_id": event_id or context.event_id})


def _scenario_link(spec: ScenarioSpec) -> ImpactLink | None:
    pathway: Pathway
    if spec.type == "project_delay":
        pathway, exposure = "project_delay", spec.params.project_key
    elif spec.type == "large_load":
        pathway, exposure = "new_investment", ", ".join(site.name for site in spec.params.sites)
    elif spec.type == "price_policy":
        if spec.params.co2_eur_t is None and spec.params.gas_price_factor is None:
            return None
        pathway, exposure = "system_cost", "Zonal electricity dispatch and fuel costs"
    elif spec.type == "outage":
        params = spec.params
        target = {
            "line_outage": params.line_id,
            "line_derate": params.line_id,
            "substation_outage": params.bus_id,
            "plant_outage": params.plant_name,
            "generation_trip": params.country if params.mw is not None else None,
        }[params.disruption]
        if target is None or target == "":
            return None
        pathway, exposure = "operational_disruption", f"{params.disruption}: {target}"
    else:
        pathway, exposure = (
            "operational_disruption",
            "Grid operation under changed supply or demand",
        )
    return ImpactLink(
        pathway=pathway,
        exposure=exposure,
        consequence=spec.title,
        source="Validated scenario specification",
        confirmed=True,
    )


def assess_financial_eligibility(req: EligibilityRequest) -> EligibilityAssessment:
    """Identify analysis pathways without classifying news or running a model."""
    run = req.scenario_run
    spec = run.spec if run else req.spec
    if run and (
        run.spec_hash != spec_hash(run.spec)
        or run.type != run.spec.type
        or (req.spec is not None and req.spec != run.spec)
    ):
        raise ValueError("Eligibility scenario run must match its specification.")
    context = _context(req.context, spec.event_id if spec else None)
    links = list(req.links)
    if (
        spec
        and (link := _scenario_link(spec))
        and not any(item.pathway == link.pathway for item in links)
    ):
        links.append(link)
    key = req.project_key or (
        req.project_assumptions.project_key if req.project_assumptions else None
    )
    if spec and spec.type == "project_delay":
        if key and key != spec.params.project_key:
            raise ValueError("Eligibility project does not match the scenario project.")
        key = spec.params.project_key

    resolved = _Analysis()
    if key:
        resolved.set("project_key", key, "scenario" if spec else "user_input", "Identified project")
    if spec and spec.type == "project_delay":
        resolved.set("delay_months", spec.params.delay_years * 12, "scenario", "Scenario spec")
    models = list(dict.fromkeys(_PATHWAYS[item.pathway][0] for item in links))
    project_scope = any(
        pathway.pathway in {"deferred_benefits", "financing"}
        or _PATHWAYS[pathway.pathway][0] == "finance-v4"
        for pathway in links
    )
    implicit_mock = key if key and key.startswith("mock_") else None
    candidate = (
        req.mock_project_id
        or implicit_mock
        or (f"mock_{req.project_kind}" if req.project_kind else None)
    )
    mock = reference.mock_project(candidate) if candidate and project_scope else None
    mock_available = mock is not None and (
        req.project_kind is None or mock[0]["project_kind"] == req.project_kind
    )
    if project_scope and any(
        item.name in ProjectInputs.model_fields for item in req.available_inputs
    ):
        raise ValueError("Supply project inputs through a profile or validated overrides.")
    if project_scope and key:
        _resolve_project(
            resolved,
            key,
            req.project_kind,
            as_of=req.as_of,
            mock_project_id=req.mock_project_id,
            project=req.project_assumptions,
            overrides=req.overrides,
        )
    required = list(dict.fromkeys(field for item in links for field in _PATHWAYS[item.pathway][1]))
    available = {item.name: item for item in req.available_inputs}
    available.update(resolved.assumptions)
    if run and run.load_flow is not None:
        available["technical_scenario_result"] = InputProvenance(
            name="technical_scenario_result",
            value=run.load_flow.model_version,
            origin="scenario",
            source=run.model_version,
        )
    if "finance-v4" in models:
        perspective = available.get("valuation_perspective")
        required.extend(
            _project_valuation_requirements(
                str(perspective.value) if perspective else "forward_looking"
            )
        )
    required = list(dict.fromkeys(required))
    missing = [field for field in required if field not in available]
    review = any(not item.confirmed for item in links)
    reasons = [f"{item.exposure}: {item.consequence}" for item in links]
    status: EligibilityStatus
    if not links:
        status = "not_applicable"
        reasons.append("No identifiable exposure and financial consequence were supplied.")
    elif review:
        status = "analyst_review"
        reasons.append(
            "Confirm the proposed exposure and consequence before relying on this assessment."
        )
    elif missing:
        # An exposure ID is context. It does not by itself make a calculation partly ready.
        has_values = any(field in available for field in required if field != "project_key")
        status = "eligible_partial" if has_values else "pending_inputs"
        reasons.append("One or more inputs for the selected analysis pathways are unavailable.")
    else:
        status = "eligible_ready"
    return EligibilityAssessment(
        context=context,
        status=status,
        pathways=links,
        models=models,
        required_inputs=required,
        available_inputs=list(available.values()),
        missing_inputs=missing,
        mock_assumptions_available=mock_available,
        analyst_confirmation_required=review,
        reasons=reasons,
        limitations=[
            "Readiness checks supplied inputs. The selected model still validates their values.",
            *(item.reason for item in resolved.missing),
        ],
    )


class MatchedSystemImpact(_Model):
    scenario_run_hash: str
    result: SystemImpactResponse
    scope: _Text
    provenance: list[InputProvenance] = Field(min_length=1)


class MaterialityRequest(_Model):
    context: AssessmentContext = Field(default_factory=AssessmentContext)
    scenario: ScenarioRunResponse | None = None
    analysis: CostOfDisruptionResponse | None = None
    matched_system: MatchedSystemImpact | None = None
    comparison_scope: _Text | None = None


class MetricHorizon(_Model):
    basis: Literal["period", "annual", "one_off", "present_value", "delay", "unknown"]
    hours: float | None = None
    months: float | None = None
    years: float | None = None
    as_of: date | None = None


class MaterialityMetric(ReportMetric):
    value: float
    category: Category
    currency: Literal["EUR"] | None = None
    horizon: MetricHorizon
    scope: _Text | None = None
    departments: list[Department]


class MaterialityAssessment(_Model):
    context: AssessmentContext
    coverage: Coverage
    analysis_id: str | None = None
    scenario_run_hash: str | None = None
    metrics: list[MaterialityMetric] = Field(default_factory=list)
    assumptions: list[InputProvenance] = Field(default_factory=list)
    model_assumptions: list[Assumption] = Field(default_factory=list)
    matched_system_assumptions: list[Assumption] = Field(default_factory=list)
    illustrative: bool = False
    sensitivity: EnhancedSensitivity | None = None
    alternatives: dict[str, JsonValue] = Field(default_factory=dict)
    missing_inputs: list[MissingInput] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


_FINANCING = {"funding", "debt_funding", "non_debt_funding", "incremental_interest"}
_PROJECT = {
    "npv_loss",
    "incremental_capex",
    "additional_expenditure",
    "carrying_cost",
    "deferred_revenue",
    "delay",
    "incremental_opex",
    "equipment_uplift",
    *_FINANCING,
}
_AUDIENCES: dict[str, tuple[Department, ...]] = {
    "incremental_capex": ("procurement", "project_delivery"),
    "equipment_uplift": ("finance",),
    "carrying_cost": ("finance",),
    "delay": ("finance",),
    "deferred_revenue": ("finance",),
    "funding": ("finance",),
    "debt_funding": ("finance",),
    "non_debt_funding": ("finance",),
    "incremental_interest": ("finance",),
    "loss_purchase": ("grid_operations",),
    "reliability_loss": ("grid_operations",),
}


def _horizon(
    metric: ReportMetric, analysis: CostOfDisruptionResponse, scenario: ScenarioRunResponse
) -> MetricHorizon:
    values = {item.name: item.value for item in analysis.assumptions}
    if metric.id in {"npv_loss", "deferred_revenue", "deferred_benefits"}:
        life = values.get("lifetime_years")
        return MetricHorizon(
            basis="present_value",
            as_of=analysis.as_of,
            years=float(life) if isinstance(life, (int, float)) else None,
        )
    if metric.id == "incremental_interest":
        months = values.get("exposure_months")
        return MetricHorizon(
            basis="period",
            months=float(months) if isinstance(months, (int, float)) else None,
        )
    if metric.id == "delay":
        return MetricHorizon(basis="delay")
    if metric.unit in {"EUR/MWh", "EUR million/year"}:
        return MetricHorizon(basis="annual", years=1)
    if metric.id in {"redispatch", "loss_purchase"}:
        return MetricHorizon(basis="period", hours=scenario.outputs.elia_cost_eur.period_hours)
    if metric.id in {"unserved_energy", "reliability_loss"} and scenario.load_flow is not None:
        return MetricHorizon(basis="period", hours=scenario.load_flow.duration_hours)
    if metric.id == "system_cost":
        return MetricHorizon(basis="unknown")
    if metric.perspective == "operator_financial":
        return MetricHorizon(basis="one_off")
    if metric.id == "carrying_cost":
        months = values.get("delay_months")
        return MetricHorizon(
            basis="period", months=float(months) if isinstance(months, (int, float)) else None
        )
    return MetricHorizon(basis="one_off")


def _material_metric(
    metric: ReportMetric,
    category: Category,
    horizon: MetricHorizon,
    scope: str | None,
    *,
    department_key: str | None = None,
) -> MaterialityMetric | None:
    value = metric.value
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    key = department_key or metric.id
    departments = list(dict.fromkeys([*departments_for_metric(key), *_AUDIENCES.get(key, ())]))
    fields = metric.model_dump(exclude={"value"})
    return MaterialityMetric(
        **fields,
        value=value,
        category=category,
        currency="EUR" if metric.unit.startswith("EUR") else None,
        horizon=horizon,
        scope=scope,
        departments=departments,
    )


def assess_financial_materiality(req: MaterialityRequest) -> MaterialityAssessment:
    """Project trusted server-produced outputs into comparable, signed metrics.

    Run binding checks association. The caller owns authorisation and result integrity.
    """
    scenario, analysis = req.scenario, req.analysis
    context = _context(req.context, scenario.spec.event_id if scenario else None)
    if analysis is None:
        if req.matched_system is not None:
            raise ValueError("Matched system impact requires a bound Cost of Disruption analysis.")
        return MaterialityAssessment(
            context=context,
            coverage="unknown",
            missing_inputs=[
                MissingInput(
                    field="financial_analysis",
                    calculation="materiality",
                    reason="No validated financial result supplied.",
                )
            ],
        )
    if scenario is None:
        raise ValueError("Provide the original scenario run with its analysis.")
    digest = validate_analysis_run(scenario, analysis)
    metrics: list[MaterialityMetric] = []
    model_assumptions = analysis.screening.assumptions
    screening_defaults = any(
        item.source == ILLUSTRATIVE_SCREENING_DEFAULT for item in model_assumptions
    )
    valuation = analysis.project_financial.valuation if analysis.project_financial else None
    for metric in financial_report_metrics(scenario, analysis):
        category: Category
        if metric.id in _PROJECT:
            category = "financing" if metric.id in _FINANCING else "project"
        elif metric.perspective == "operator_financial":
            category = "operator"
            metric = metric.model_copy(update={"illustrative": screening_defaults})
        elif metric.id in {"unserved_energy", "reliability_loss", "deferred_benefits"}:
            category = "societal"
        else:
            continue
        if category == "project" and valuation and "valuation_perspective" in valuation:
            metric = metric.model_copy(
                update={"basis": f"{metric.basis} {valuation['valuation_perspective']}."}
            )
        scope = req.comparison_scope
        if scope is not None and category == "operator":
            scope = f"{scope} / {metric.label}"
        if scope is not None and metric.id in {"reliability_loss", "unserved_energy"}:
            scope = f"{scope} / {'BE' if metric.id == 'reliability_loss' else 'screened network'}"
        if item := _material_metric(metric, category, _horizon(metric, analysis, scenario), scope):
            metrics.append(item)

    matched = req.matched_system
    if matched is not None:
        if matched.scenario_run_hash != digest or scenario.type == "project_delay":
            raise ValueError("Matched system impact must identify this exact operational run.")
        result = matched.result
        entries: tuple[tuple[str, str, float | None, str, Category, Perspective, str], ...] = (
            (
                "system_resource_cost",
                "Incremental non-shedding system cost",
                result.incremental_non_shedding_cost_m_eur,
                "EUR million",
                "system",
                "system_economic",
                "system_cost",
            ),
            (
                "incremental_unserved_energy",
                "Incremental unserved energy",
                result.incremental_unserved_energy_mwh,
                "MWh",
                "societal",
                "societal",
                "unserved_energy",
            ),
            (
                "incremental_reliability_loss",
                "Incremental societal reliability loss",
                result.incremental_societal_loss_m_eur,
                "EUR million",
                "societal",
                "societal",
                "reliability_loss",
            ),
        )
        for id_, label, value, unit, category, perspective, department_key in entries:
            if value is not None:
                report_metric = ReportMetric(
                    id=id_,
                    label=label,
                    value=value,
                    unit=unit,
                    perspective=perspective,
                    origin="model",
                    status="available",
                    basis="Matched baseline and scenario runs.",
                    source=result.model_version,
                    illustrative=any(item.origin == "mock" for item in matched.provenance),
                )
                item = _material_metric(
                    report_metric,
                    category,
                    MetricHorizon(basis="period", hours=result.simulation_hours),
                    matched.scope,
                    department_key=department_key,
                )
                if item is not None:
                    metrics.append(item)
    missing = list(analysis.missing_inputs)
    project = analysis.project_financial
    alternatives: dict[str, JsonValue] = {}
    if project:
        if project.risk is not None:
            alternatives["risk"] = project.risk
        if project.mitigation is not None:
            alternatives["mitigation"] = project.mitigation
    has_financial_values = any(metric.currency is not None for metric in metrics)
    coverage: Coverage = "unknown"
    if has_financial_values:
        coverage = "assessed" if analysis.status == "complete" else "partial"
    assumptions = [*analysis.assumptions, *(matched.provenance if matched else [])]
    return MaterialityAssessment(
        context=context,
        coverage=coverage,
        analysis_id=analysis.inputs_hash,
        scenario_run_hash=digest,
        metrics=metrics,
        assumptions=assumptions,
        model_assumptions=model_assumptions,
        matched_system_assumptions=matched.result.assumptions if matched else [],
        illustrative=(
            analysis.illustrative
            or any(item.origin == "mock" for item in assumptions)
            or any(metric.illustrative for metric in metrics)
        ),
        sensitivity=analysis.enhanced_sensitivity,
        alternatives=alternatives,
        missing_inputs=missing,
        limitations=[
            *analysis.limitations,
            *(
                [
                    "Cost of Disruption gaps describe its screening path. Verify the matched "
                    "result and its scope upstream."
                ]
                if matched
                else []
            ),
        ],
    )


class MetricComparison(_Model):
    metric_id: str
    perspective: Perspective
    unit: str
    horizon: MetricHorizon
    scope: _Text
    source: str
    basis: str
    illustrative: bool
    scenario_origin: ScenarioOrigin
    event_origin: EventOrigin


class ComparableMateriality(_Model):
    assessment: MaterialityAssessment
    metric: MaterialityMetric


def filter_materiality(
    assessments: Iterable[MaterialityAssessment],
    coverage: set[Coverage],
) -> list[MaterialityAssessment]:
    return [assessment for assessment in assessments if assessment.coverage in coverage]


def filter_sort_materiality(
    assessments: Iterable[MaterialityAssessment],
    comparison: MetricComparison,
    *,
    coverage: set[Coverage] | None = None,
    descending: bool = True,
) -> list[ComparableMateriality]:
    """Sort signed values only within an explicitly selected comparable cohort."""
    matches = [
        ComparableMateriality(assessment=assessment, metric=metric)
        for assessment in assessments
        if (coverage is None or assessment.coverage in coverage)
        and assessment.context.scenario_origin == comparison.scenario_origin
        and assessment.context.event_origin == comparison.event_origin
        for metric in assessment.metrics
        if metric.id == comparison.metric_id
        and metric.perspective == comparison.perspective
        and metric.unit == comparison.unit
        and metric.scope == comparison.scope
        and metric.horizon == comparison.horizon
        and metric.horizon.basis != "unknown"
        and metric.basis == comparison.basis
        and metric.source == comparison.source
        and metric.illustrative == comparison.illustrative
    ]
    return sorted(matches, key=lambda match: match.metric.value, reverse=descending)


class AssessmentSnapshot(_Model):
    """Caller-supplied inputs, separated from descriptive metadata."""

    context: AssessmentContext = Field(default_factory=AssessmentContext)
    scenario_run_hash: str | None = None
    financial: dict[str, JsonValue] = Field(default_factory=dict)
    technical: dict[str, JsonValue] = Field(default_factory=dict)
    references_and_models: dict[str, JsonValue] = Field(default_factory=dict)
    metadata: dict[str, JsonValue] = Field(default_factory=dict)


def financial_assessment_snapshot(
    scenario: ScenarioRunResponse,
    analysis: CostOfDisruptionResponse,
    *,
    context: AssessmentContext | None = None,
    reference_versions: dict[str, JsonValue] | None = None,
    matched_system: MatchedSystemImpact | None = None,
) -> AssessmentSnapshot:
    """Extract comparable inputs from an exact run. Add external inputs in their typed groups."""
    digest = validate_analysis_run(scenario, analysis)
    if matched_system is not None and (
        matched_system.scenario_run_hash != digest or scenario.type == "project_delay"
    ):
        raise ValueError("Matched system impact must identify this exact operational run.")
    technical: dict[str, JsonValue] = {}
    if scenario.spec.type != "project_delay":
        flow = scenario.load_flow
        technical = {
            "scenario_spec_hash": scenario.spec_hash,
            "disruption_duration_hours": scenario.spec.duration_hours,
            "unserved_mwh": flow.unserved_mwh if flow else None,
            "technical_outputs": scenario.outputs.model_dump(mode="json"),
            "load_flow": (
                flow.model_dump(mode="json", exclude={"headline", "limitations"}) if flow else None
            ),
        }
    if matched_system is not None:
        technical["matched_system"] = matched_system.result.model_dump(
            mode="json",
            exclude={"engine_version", "model_version", "assumptions", "perspective"},
        )
        technical["matched_system_scope"] = matched_system.scope
    financial: dict[str, JsonValue] = {
        key: value
        for item in analysis.assumptions
        if item.origin not in {"derived", "scenario", "reference"}
        for key, value in ((item.name, item.value), (f"{item.name}.origin", item.origin))
    }
    financial["valuation_date"] = analysis.as_of.isoformat()
    if scenario.spec.type == "project_delay":
        financial["delay_months"] = scenario.spec.params.delay_years * 12
    version_set = set(analysis.model_versions)
    if matched_system is not None:
        version_set.add(matched_system.result.model_version)
    versions: list[JsonValue] = [*sorted(version_set)]
    references: dict[str, JsonValue] = {
        item.name: item.model_dump(
            mode="json", include={"value", "unit", "source", "observation_period"}
        )
        for item in analysis.assumptions
        if item.origin == "reference"
    }
    if matched_system is not None:
        for item in matched_system.provenance:
            fields = {"value", "unit", "source", "origin", "observation_period"}
            group = references if item.origin == "reference" else technical
            group[f"matched_system.{item.name}"] = item.model_dump(mode="json", include=fields)
    return AssessmentSnapshot(
        context=_context(context or AssessmentContext(), scenario.spec.event_id),
        scenario_run_hash=digest,
        financial=financial,
        technical=technical,
        references_and_models={
            "engine_version": analysis.engine_version,
            "model_versions": versions,
            "spec_version": scenario.spec_version,
            **references,
            "datasets": reference_versions or {},
        },
        metadata={
            "title": scenario.title,
            "evidence_status": scenario.actions.evidence_status,
        },
    )


class InputChange(_Model):
    group: Recalculation | Literal["metadata"]
    field: str
    previous: JsonValue
    updated: JsonValue
    direction: Literal["increased", "decreased", "added", "removed", "changed"]
    magnitude: float | None = None


class ReassessmentDecision(_Model):
    current: bool
    reassessment_recommended: bool
    changes: list[InputChange]
    reasons: list[str]
    recalculation: list[Recalculation]
    limitations: list[str]


def _change(
    group: Recalculation | Literal["metadata"],
    name: str,
    old: JsonValue,
    new: JsonValue,
) -> InputChange:
    direction: Literal["increased", "decreased", "added", "removed", "changed"] = "changed"
    magnitude = None
    if old is None:
        direction = "added"
    elif new is None:
        direction = "removed"
    elif (
        isinstance(old, (int, float))
        and isinstance(new, (int, float))
        and not isinstance(old, bool)
        and not isinstance(new, bool)
    ):
        magnitude = abs(new - old)
        direction = "increased" if new > old else "decreased"
    return InputChange(
        group=group,
        field=name,
        previous=old,
        updated=new,
        direction=direction,
        magnitude=magnitude,
    )


def assess_financial_reassessment(
    previous: AssessmentSnapshot,
    updated: AssessmentSnapshot,
) -> ReassessmentDecision:
    """Compare calculation inputs and recommend recalculation without triggering it."""
    for name in ("event_id", "scenario_id"):
        before, after = getattr(previous.context, name), getattr(updated.context, name)
        if before is not None and after is not None and before != after:
            raise ValueError("Compare snapshots for the same event and scenario record.")
    groups: tuple[
        tuple[Recalculation | Literal["metadata"], dict[str, JsonValue], dict[str, JsonValue]], ...
    ] = (
        ("financial", previous.financial, updated.financial),
        ("technical", previous.technical, updated.technical),
        ("reference_or_model", previous.references_and_models, updated.references_and_models),
        (
            "metadata",
            previous.metadata
            | previous.context.model_dump(mode="json")
            | {"scenario_run_hash": previous.scenario_run_hash},
            updated.metadata
            | updated.context.model_dump(mode="json")
            | {"scenario_run_hash": updated.scenario_run_hash},
        ),
    )
    changes: list[InputChange] = []
    recalculation: list[Recalculation] = []
    for group, before_fields, after_fields in groups:
        changed = [
            _change(group, key, before_fields.get(key), after_fields.get(key))
            for key in sorted(before_fields.keys() | after_fields.keys())
            if before_fields.get(key) != after_fields.get(key)
        ]
        changes.extend(changed)
        if changed and group != "metadata":
            recalculation.append(group)
    reasons = [f"Changed inputs: {group}." for group in recalculation]
    if any(change.direction == "added" and change.group != "metadata" for change in changes):
        reasons.append("Previously unavailable calculation inputs are now available.")
    if not reasons:
        reasons.append("Only descriptive metadata changed." if changes else "Inputs are identical.")
    return ReassessmentDecision(
        current=not recalculation,
        reassessment_recommended=bool(recalculation),
        changes=changes,
        reasons=reasons,
        recalculation=recalculation,
        limitations=[
            "Retain calculation inputs and version identifiers in both snapshots.",
            "A recommendation does not trigger a simulation or change notification priority.",
        ],
    )
