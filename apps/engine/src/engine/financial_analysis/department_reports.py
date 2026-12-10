"""Audience views over the same validated Scenario Lab and Cost of Disruption results."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl

from engine.delay import EvidenceStatus
from engine.financial_analysis import disruption_reference as reference
from engine.financial_analysis.disruption import (
    CostOfDisruptionResponse,
    MissingInput,
    Status,
    scenario_run_hash,
)
from engine.financial_analysis.disruption_sensitivity import InputProvenance, TornadoBar
from engine.models import EngineResponse
from engine.scenario.actions import RecommendedAction
from engine.scenario.context import EventContext
from engine.scenario.costs import CostItem
from engine.scenario.run import ScenarioRunResponse
from engine.scenario.spec import ScenarioType, spec_hash

REPORT_VERSION: Final = "department-report-v1"
Department = Literal[
    "finance",
    "treasury",
    "procurement",
    "project_delivery",
    "grid_operations",
    "economics_system_planning",
    "security_risk",
    "executive_management",
]
Perspective = Literal[
    "project_financial",
    "operator_financial",
    "system_economic",
    "societal",
    "technical",
    "historical_context",
]
MetricOrigin = Literal["model", "observed", "benchmark", "mock", "user_input", "project"]
_LABELS: dict[Department, str] = {
    "finance": "Finance",
    "treasury": "Treasury",
    "procurement": "Procurement",
    "project_delivery": "Project Delivery and Infrastructure Planning",
    "grid_operations": "Grid Operations",
    "economics_system_planning": "Economics and System Planning",
    "security_risk": "Security and Risk",
    "executive_management": "Executive Management",
}


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class EvidenceSource(_Model):
    article_id: str | None = Field(default=None, max_length=100)
    title: str = Field(min_length=1, max_length=500)
    url: HttpUrl
    outlet: str | None = Field(default=None, max_length=250)
    language: str | None = Field(default=None, max_length=30)
    source_name: str | None = Field(default=None, max_length=250)
    published_at: datetime | None = None
    source_tier: int | None = Field(default=None, ge=1, le=3)
    is_syndicated_copy: bool = False
    via_gdelt: bool = False
    is_representative: bool = False


class ReportEvidence(_Model):
    event: EventContext
    sources: list[EvidenceSource] = Field(default_factory=list, max_length=20)
    confidence: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description="Evidence confidence. It is not a probability.",
    )
    relevance: int | None = Field(default=None, ge=0, le=3)
    assessment: str | None = Field(default=None, max_length=2000)
    categories_origin: Literal["rules", "llm"] | None = None
    classify_version: str | None = Field(default=None, max_length=100)


class DepartmentReportsRequest(_Model):
    scenario: ScenarioRunResponse
    analysis: CostOfDisruptionResponse
    department: Department | Literal["all"] = "all"
    evidence: ReportEvidence | None = None


class ReportMetric(_Model):
    id: str
    label: str
    perspective: Perspective
    value: float | int | str | None
    unit: str
    origin: MetricOrigin
    status: Literal["available", "unavailable"]
    basis: str
    source: str
    source_url: str | None = None
    observation_period: str | None = None
    retrieved_at: str | None = None
    licence: str | None = None
    illustrative: bool = False


class ReportAlternative(_Model):
    label: str
    metric_ids: list[str]
    conditional: bool
    action_rank: int | None = None


class ConditionalMitigation(_Model):
    loss_basis: str
    unmitigated_loss_m_eur: float
    residual_loss_m_eur: float
    mitigation_cost_m_eur: float
    conditional_avoided_loss_m_eur: float
    conditional_net_benefit_m_eur: float
    conditional_benefit_cost_ratio: float | None
    break_even_probability_pct: float | None
    probability_pct: float | None
    expected_net_benefit_m_eur: float | None
    assumption: str


class DepartmentReport(_Model):
    report_id: str
    department: Department
    title: str
    executive_summary: list[str]
    scenario_description: str
    analysis_status: Status
    illustrative: bool
    metrics: list[ReportMetric]
    sensitivity_findings: list[TornadoBar]
    evidence_status: EvidenceStatus | None
    evidence: ReportEvidence | None
    recommended_actions: list[RecommendedAction]
    alternatives: list[ReportAlternative]
    mitigation: ConditionalMitigation | None
    assumptions: list[InputProvenance]
    missing_information: list[MissingInput]
    limitations: list[str]


class DepartmentReportsResponse(EngineResponse):
    model_version: Literal["department-report-v1"] = REPORT_VERSION
    scenario_spec_hash: str
    scenario_run_hash: str
    scenario_type: ScenarioType
    event_id: str | None
    analysis_inputs_hash: str
    analysis_status: Status
    as_of: date
    generated_at: datetime
    assumptions: list[InputProvenance]  # type: ignore[assignment]
    model_versions: list[str]
    reports: list[DepartmentReport]
    not_applicable_departments: list[Department]


@dataclass(frozen=True)
class _Metric:
    id: str
    label: str
    unit: str
    path: str
    basis: str = "Detailed project valuation on the selected cash-flow basis."


_PROJECT_METRICS = (
    _Metric("baseline_npv", "On-schedule NPV", "EUR million", "valuation.baseline.npv_m_eur"),
    _Metric("case_npv", "Scenario NPV", "EUR million", "valuation.npv_m_eur"),
    _Metric("baseline_irr", "On-schedule IRR", "%", "valuation.baseline.irr_pct"),
    _Metric("case_irr", "Scenario IRR", "%", "valuation.irr_pct"),
    _Metric("baseline_payback", "On-schedule payback", "years", "valuation.baseline.payback_years"),
    _Metric("case_payback", "Scenario payback", "years", "valuation.payback_years"),
    _Metric(
        "budget_variance",
        "Scenario budget variance",
        "EUR million",
        "capex_exposure.scenario_budget_variance_m_eur",
    ),
    _Metric("capex", "Scenario CAPEX", "EUR million", "capex_exposure.scenario_total_capex_m_eur"),
    _Metric(
        "incremental_capex",
        "Incremental CAPEX",
        "EUR million",
        "capex_exposure.incremental_risk_capex_m_eur",
    ),
    _Metric(
        "annual_opex",
        "Scenario annual OPEX before escalation",
        "EUR million/year",
        "valuation.operating_projection.opex.scenario_annual_m_eur",
    ),
    _Metric(
        "incremental_opex",
        "Incremental annual OPEX",
        "EUR million/year",
        "valuation.operating_projection.opex.incremental_annual_m_eur",
    ),
    _Metric(
        "carrying_cost",
        "Delay carrying cost",
        "EUR million",
        "delay_carrying_m_eur",
        "Already reflected in project cash flows.",
    ),
    _Metric(
        "deferred_revenue",
        "Present value of deferred revenue",
        "EUR million",
        "deferred_revenue_pv_loss_m_eur",
        "Timing effect already reflected in project NPV.",
    ),
    _Metric(
        "funding",
        "Additional funding requirement",
        "EUR million",
        "funding.additional_expenditure_m_eur",
        "Positive incremental expenditure funded.",
    ),
    _Metric(
        "debt_funding",
        "Additional debt funding",
        "EUR million",
        "funding.additional_debt_m_eur",
        "Part of the additional funding requirement.",
    ),
    _Metric(
        "non_debt_funding",
        "Additional non-debt funding",
        "EUR million",
        "funding.additional_non_debt_funding_m_eur",
        "Part of the additional funding requirement.",
    ),
    _Metric(
        "incremental_interest",
        "Incremental interest exposure",
        "EUR million",
        "interest.incremental_interest_m_eur",
        "Separate from unlevered project NPV.",
    ),
)
_ASSUMPTION_METRICS = (
    _Metric(
        "remaining_capex",
        "Remaining expenditure before the scenario",
        "EUR million",
        "remaining_capex_m_eur",
    ),
    _Metric(
        "additional_expenditure",
        "Net additional cash expenditure",
        "EUR million",
        "incremental_cash_expenditure_m_eur",
        "Nominal incremental CAPEX plus expensed carrying cost.",
    ),
    _Metric("delay", "Construction delay", "months", "delay_months"),
    _Metric(
        "equipment_exposure",
        "Exposed equipment expenditure",
        "EUR million",
        "exposed_equipment_m_eur",
    ),
    _Metric("equipment_shock", "Equipment price shock", "%", "equipment_price_shock_pct"),
    _Metric(
        "equipment_uplift",
        "Equipment-related CAPEX change",
        "EUR million",
        "equipment_capex_change_m_eur",
        "Already included in detailed CAPEX.",
    ),
    _Metric("baseline_borrowing", "Baseline new borrowing rate", "%", "baseline_new_rate_pct"),
    _Metric("scenario_borrowing", "Scenario new borrowing rate", "%", "scenario_new_rate_pct"),
)
_SELECTION: dict[Department, tuple[str, ...]] = {
    "finance": (
        "baseline_npv",
        "case_npv",
        "npv_loss",
        "baseline_irr",
        "case_irr",
        "baseline_payback",
        "case_payback",
        "budget_variance",
        "capex",
        "incremental_capex",
        "annual_opex",
        "incremental_opex",
        "additional_expenditure",
        "redispatch",
        "loss_purchase",
        "reinforcement",
        "connection",
    ),
    "treasury": (
        "funding",
        "debt_funding",
        "non_debt_funding",
        "incremental_interest",
        "baseline_borrowing",
        "scenario_borrowing",
    ),
    "procurement": (
        "equipment_exposure",
        "equipment_shock",
        "equipment_uplift",
        "loss_purchase",
        "connection",
        "grid_material_cost_index",
        "construction_price_growth",
    ),
    "project_delivery": (
        "delay",
        "commissioning_delay",
        "carrying_cost",
        "remaining_capex",
        "deferred_revenue",
        "deferred_benefits",
        "equipment_uplift",
        "connection",
        "reinforcement",
    ),
    "grid_operations": (
        "overloaded_lines",
        "unserved_energy",
        "islanded_substations",
        "open_branches",
        "derated_lines",
        "generation_trip",
        "redispatch",
        "reinforcement",
        "connection",
        "tariff",
    ),
    "economics_system_planning": (
        "system_cost",
        "unserved_energy",
        "reliability_loss",
        "voll",
        "deferred_benefits",
        "historical_congestion_expenditure",
    ),
    "security_risk": (
        "delay",
        "npv_loss",
        "overloaded_lines",
        "unserved_energy",
        "islanded_substations",
        "open_branches",
        "derated_lines",
        "reliability_loss",
        "redispatch",
    ),
    "executive_management": (
        "case_npv",
        "npv_loss",
        "budget_variance",
        "funding",
        "reliability_loss",
        "baseline_npv",
        "deferred_benefits",
        "system_cost",
        "loss_purchase",
        "reinforcement",
        "connection",
    ),
}

_ASSUMPTION_FILTERS: dict[Department, tuple[str, ...]] = {
    "finance": (
        "capex",
        "revenue",
        "opex",
        "discount_rate",
        "delay_cost",
        "lifetime",
        "price_basis",
    ),
    "treasury": (
        "debt",
        "borrowing",
        "rate_pct",
        "rate_shock",
        "exposure_months",
        "cash_expenditure",
    ),
    "procurement": ("equipment", "capex_escalation", "mitigation_cost", "residual"),
    "project_delivery": (
        "delay",
        "commissioning",
        "remaining_capex",
        "equipment",
        "economic_benefit",
    ),
    "grid_operations": (
        "grid_duration",
        "unserved",
        "redispatch",
        "rating",
        "capacity",
        "grid_loss",
    ),
    "economics_system_planning": (
        "voll",
        "benefit",
        "social_discount",
        "grid_duration",
        "unserved",
    ),
    "security_risk": ("project_key", "grid_duration", "delay_months", "voll"),
    "executive_management": ("valuation_perspective", "discount_rate", "delay_months", "voll"),
}
_ACTION_OWNERS: dict[Department, set[str]] = {
    "finance": {"Project Management", "Regulatory Affairs", "Grid Development"},
    "treasury": {"Energy Procurement", "Project Management", "Regulatory Affairs"},
    "procurement": {"Asset Management", "Energy Procurement", "Customer Connections"},
    "project_delivery": {
        "Project Management",
        "Permitting & Legal",
        "Stakeholder Management",
        "Grid Development",
        "Asset Management",
        "Customer Connections",
    },
    "grid_operations": {"National Control Centre", "System Operations", "Asset Management"},
    "economics_system_planning": {
        "System Operations",
        "Grid Development",
        "Energy Procurement",
        "Regulatory Affairs",
    },
    "security_risk": {
        "Corporate Security",
        "Risk Analyst",
        "National Control Centre",
        "Permitting & Legal",
    },
    "executive_management": set(),
}


def _extract(data: dict[str, Any], path: str) -> Any:
    value: Any = data
    for key in path.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


def _metric(
    id_: str,
    label: str,
    unit: str,
    value: Any,
    perspective: Perspective,
    *,
    basis: str,
    source: str,
    **metadata: Any,
) -> ReportMetric:
    return ReportMetric(
        id=id_,
        label=label,
        unit=unit,
        value=value,
        perspective=perspective,
        basis=basis,
        source=source,
        status="available" if value is not None else "unavailable",
        origin=metadata.pop("origin", "model"),
        **metadata,
    )


def _assumption_metric(
    definition: _Metric,
    assumptions: dict[str, InputProvenance],
    perspective: Perspective,
) -> ReportMetric:
    item = assumptions.get(definition.path)
    origin: MetricOrigin = "model"
    if item is not None:
        if item.origin in ("mock", "user_input", "project"):
            origin = item.origin
        elif item.origin == "reference":
            origin = "benchmark"
    return _metric(
        definition.id,
        definition.label,
        definition.unit,
        item.value if item else None,
        perspective,
        basis=(item.limitation if item and item.limitation else definition.basis),
        source=item.source if item else "Cost of Disruption assumptions",
        origin=origin,
        source_url=item.source_url if item else None,
        observation_period=item.observation_period if item else None,
        retrieved_at=item.retrieved_at if item else None,
        illustrative=origin == "mock",
    )


def _project_metrics(
    analysis: CostOfDisruptionResponse,
    assumptions: dict[str, InputProvenance],
) -> list[ReportMetric]:
    project = analysis.project_financial
    if project is None:
        return []
    data = project.model_dump()
    metrics = [
        _metric(
            item.id,
            item.label,
            item.unit,
            _extract(data, item.path),
            "project_financial",
            basis=item.basis,
            source="financing-v1"
            if item.path.startswith(("funding.", "interest."))
            else "finance-v4",
            illustrative=analysis.illustrative,
        )
        for item in _PROJECT_METRICS
    ]
    metrics.extend(
        _assumption_metric(item, assumptions, "project_financial") for item in _ASSUMPTION_METRICS
    )
    cases = _extract(data, "risk.scenarios")
    loss = (
        next(
            (
                case.get("loss_m_eur")
                for case in cases
                if isinstance(case, dict) and case.get("name") == "Scenario delay"
            ),
            None,
        )
        if isinstance(cases, list)
        else None
    )
    metrics.append(
        _metric(
            "npv_loss",
            "Project NPV loss",
            "EUR million",
            loss,
            "project_financial",
            basis="On-schedule NPV less scenario NPV.",
            source="risk-v1",
            illustrative=analysis.illustrative,
        )
    )
    # This is a relative delay. A revised commissioning date needs an actual project schedule.
    metrics.append(
        _assumption_metric(
            _Metric(
                "commissioning_delay",
                "Commissioning slip if delay reaches the critical path",
                "months",
                "delay_months",
                "Scenario timing assumption. Calendar date requires a project schedule.",
            ),
            assumptions,
            "technical",
        )
    )
    return metrics


def _proxy_id(item: CostItem) -> str | None:
    for prefix, id_ in (
        ("Redispatch", "redispatch"),
        ("Grid-loss purchases", "loss_purchase"),
        ("Reinforcement", "reinforcement"),
        ("Grid connection", "connection"),
        ("Tariff effect", "tariff"),
    ):
        if item.item.startswith(prefix):
            return id_
    return None


def _operational_metrics(
    scenario: ScenarioRunResponse,
    analysis: CostOfDisruptionResponse,
) -> list[ReportMetric]:
    operator = analysis.operator_financial
    # Select individual, scoped proxies. The legacy blended headline never enters this list.
    proxies = [
        *operator.expenditure_proxies,
        *operator.investment_proxies,
        *operator.tariff_proxies,
    ]
    metrics = [
        _metric(
            id_,
            item.item,
            item.unit,
            item.value,
            "operator_financial",
            basis=(
                f"Screening proxy over {scenario.outputs.elia_cost_eur.period_hours:g} hours. "
                f"{item.formula}"
                if item.kind == "operating"
                else f"Screening proxy. {item.formula}"
            ),
            source=item.source,
            source_url=item.url,
        )
        for item in proxies
        if (id_ := _proxy_id(item)) is not None
    ]
    if scenario.type != "project_delay":
        metrics.append(
            _metric(
                "system_cost",
                "Adjusted system economic cost",
                "EUR million",
                analysis.system_economic.adjusted_economic_cost_m_eur,
                "system_economic",
                basis="Requires matched dispatch inputs and the embedded shedding penalty.",
                source="impact-v1",
            )
        )
    flow = scenario.load_flow
    if flow is None:
        return metrics
    overloaded = scenario.outputs.overloaded_lines.value
    technical = (
        (
            "overloaded_lines",
            "Newly overloaded lines shown",
            "lines",
            len(overloaded) if overloaded is not None else None,
            "Screened against typical ratings.",
        ),
        (
            "unserved_energy",
            "Unserved energy",
            "MWh",
            flow.unserved_mwh,
            "Static islanding proxy for the scenario duration.",
        ),
        (
            "islanded_substations",
            "Islanded substations",
            "substations",
            flow.islanded_substations,
            "Isolation identified by the static grid model.",
        ),
        (
            "open_branches",
            "Open branches",
            "branches",
            len(flow.open_branches),
            "Reported model branch outages.",
        ),
        (
            "derated_lines",
            "Derated lines",
            "lines",
            len(flow.derated_lines),
            ", ".join(
                f"{line.name}: {line.remaining_rating_pct:g}% rating remains"
                for line in flow.derated_lines
            )
            or "No line deratings reported.",
        ),
    )
    metrics.extend(
        _metric(id_, label, unit, value, "technical", basis=basis, source=flow.model_version)
        for id_, label, unit, value, basis in technical
    )
    if flow.generation_trip is not None:
        metrics.append(
            _metric(
                "generation_trip",
                "Modelled generation trip",
                "MW",
                flow.generation_trip.mw,
                "technical",
                basis=flow.generation_trip.reason,
                source=flow.model_version,
            )
        )
    return metrics


def _societal_metrics(
    analysis: CostOfDisruptionResponse,
    assumptions: dict[str, InputProvenance],
    *,
    has_grid: bool,
) -> list[ReportMetric]:
    out = []
    if has_grid:
        basis = "Belgian modelled unserved energy valued at applicable Belgian VoLL."
        if analysis.societal.belgian_unserved_mwh is None:
            basis = "The grid result contains no priced Belgian unserved-energy quantity."
        elif analysis.societal.belgian_voll_eur_mwh is None:
            basis = "The analysis has no applicable pinned Belgian VoLL for this date."
        out.extend(
            [
                _metric(
                    "reliability_loss",
                    "Belgian societal reliability loss",
                    "EUR million",
                    analysis.societal.belgian_reliability_cost_m_eur,
                    "societal",
                    basis=basis,
                    source="Cost of Disruption",
                ),
                _assumption_metric(
                    _Metric("voll", "Applicable Belgian VoLL", "EUR/MWh", "belgian_voll_eur_mwh"),
                    assumptions,
                    "societal",
                ),
            ]
        )
    if analysis.scenario_type == "project_delay":
        value = (analysis.societal.deferred_benefits or {}).get("deferred_benefit_cost_m_eur")
        out.append(
            _metric(
                "deferred_benefits",
                "Present value of deferred economic benefits",
                "EUR million",
                value,
                "societal",
                basis="Value of a supplied benefit stream.",
                source="impact-v1",
                illustrative=analysis.illustrative,
            )
        )
    return out


def _historical_metrics(
    analysis: CostOfDisruptionResponse,
    assumptions: dict[str, InputProvenance],
) -> list[ReportMetric]:
    geography = assumptions.get("geography")
    rows = reference.report_context(
        analysis.as_of.isoformat(), str(geography.value) if geography else None
    )
    labels = {
        "grid_material_cost_index": "Grid Material Cost Index",
        "construction_price_growth": "Residential construction price growth proxy",
        "historical_congestion_expenditure": "Observed Belgian system congestion expenditure",
    }
    return [
        _metric(
            key,
            labels[key],
            row["unit"],
            float(row["value"]),
            "historical_context",
            basis=row["limitation"],
            source=row["source"],
            source_url=row["source_url"],
            observation_period=row["observation_period"],
            retrieved_at=row.get("retrieved_at"),
            licence=row.get("licence"),
            origin="benchmark" if key == "grid_material_cost_index" else "observed",
        )
        for key, row in rows.items()
    ]


def _applicable(req: DepartmentReportsRequest) -> set[Department]:
    kind = req.scenario.type
    applicable: set[Department] = {"finance", "executive_management", "economics_system_planning"}
    if kind == "project_delay":
        applicable |= {"treasury", "procurement", "project_delivery"}
    elif kind == "large_load":
        applicable |= {"procurement", "project_delivery", "grid_operations"}
    elif kind == "price_policy":
        applicable.add("procurement")
    else:
        applicable.add("grid_operations")
    if req.scenario.spec.event_id or kind == "outage":
        applicable.add("security_risk")
    return applicable


def _bar_matches(department: Department, bar: TornadoBar) -> bool:
    if department == "treasury":
        return bar.metric == "incremental_interest_m_eur"
    if department == "procurement":
        return "equipment" in bar.parameter or bar.parameter in {
            "capex_escalation_pct",
            "mitigation_cost_m_eur",
        }
    if department == "project_delivery":
        return "delay" in bar.parameter or "equipment" in bar.parameter
    if department in ("economics_system_planning", "grid_operations"):
        return bar.metric == "belgian_reliability_cost_m_eur"
    return department == "executive_management" or bar.metric == "npv_m_eur"


def _missing_applies(department: Department, item: MissingInput) -> bool:
    group = item.calculation.lower()
    if department == "executive_management":
        return item.required
    if department == "treasury":
        return "interest" in group or "funding" in group
    if department in ("grid_operations", "economics_system_planning"):
        return any(word in group for word in ("system", "reliability", "societal"))
    if department == "procurement":
        return "mitigation" in group or "equipment" in item.field or "purchase" in group
    if department == "project_delivery":
        return "valuation" in group or "benefit" in group
    return "valuation" in group or "risk" in group or "budget" in group or "mitigation" in group


def _summary(
    scenario: ScenarioRunResponse, metrics: list[ReportMetric], illustrative: bool
) -> list[str]:
    lines = [f"Review of the {scenario.type_label.lower()} scenario."]
    if illustrative:
        lines.append("Project figures use illustrative assumptions in whole or in part.")
    available = [
        item
        for item in metrics
        if item.value is not None and item.perspective != "historical_context"
    ]
    for item in available[:3]:
        if isinstance(item.value, (float, int)):
            figure = f"{item.value:,.3f}".rstrip("0").rstrip(".")
        else:
            figure = str(item.value)
        lines.append(f"{item.label} is {figure} {item.unit}.")
    if not available:
        lines.append("Key figures for this audience require more information.")
    return lines


def _alternatives(
    metrics: list[ReportMetric],
    mitigation: ConditionalMitigation | None,
    actions: list[RecommendedAction],
) -> list[ReportAlternative]:
    available = {m.id for m in metrics if m.status == "available"}
    out = []
    comparison = ["baseline_npv", "case_npv", "npv_loss"]
    if set(comparison) <= available:
        out.append(
            ReportAlternative(
                label="Compare delivery on schedule with the scenario",
                metric_ids=comparison,
                conditional=True,
            )
        )
    if mitigation is not None:
        out.append(
            ReportAlternative(
                label="Retain the unmitigated case",
                metric_ids=["npv_loss"] if "npv_loss" in available else [],
                conditional=True,
            )
        )
        out.append(
            ReportAlternative(
                label="Review the supplied mitigation case", metric_ids=[], conditional=True
            )
        )
    if "case_npv" not in available and actions:
        decision = next((action for action in actions if action.kind in ("operate", "plan")), None)
        if decision:
            out.append(
                ReportAlternative(
                    label="Review the scenario team's proposed action",
                    metric_ids=[],
                    conditional=decision.conditional,
                    action_rank=decision.rank,
                )
            )
        out.append(
            ReportAlternative(
                label="Gather evidence and reassess before committing resources",
                metric_ids=[],
                conditional=True,
            )
        )
    return out


def validate_analysis_run(scenario: ScenarioRunResponse, analysis: CostOfDisruptionResponse) -> str:
    """Verify run association. The caller must supply a trusted server-produced analysis."""
    digest = scenario_run_hash(scenario)
    if (
        scenario.spec_hash != spec_hash(scenario.spec)
        or scenario.type != scenario.spec.type
        or analysis.scenario_run_hash != digest
        or analysis.scenario_spec_hash != scenario.spec_hash
        or analysis.scenario_type != scenario.type
        or analysis.event_id != scenario.spec.event_id
        or analysis.screening.outputs != scenario.outputs
        or analysis.screening.delay_finance != scenario.delay_finance
        or analysis.screening.assumptions != scenario.assumptions
    ):
        raise ValueError("Cost of Disruption analysis must come from this exact scenario run.")
    return digest


def financial_report_metrics(
    scenario: ScenarioRunResponse, analysis: CostOfDisruptionResponse
) -> list[ReportMetric]:
    assumptions = {item.name: item for item in analysis.assumptions}
    return [
        *_project_metrics(analysis, assumptions),
        *_operational_metrics(scenario, analysis),
        *_societal_metrics(analysis, assumptions, has_grid=scenario.load_flow is not None),
    ]


def departments_for_metric(metric_id: str) -> list[Department]:
    return [department for department, metrics in _SELECTION.items() if metric_id in metrics]


def generate_department_reports(
    req: DepartmentReportsRequest,
    *,
    generated_at: datetime | None = None,
) -> DepartmentReportsResponse:
    scenario, analysis = req.scenario, req.analysis
    digest = validate_analysis_run(scenario, analysis)
    evidence = req.evidence
    status = scenario.actions.evidence_status
    if evidence is not None:
        if evidence.event.id is None or evidence.event.id != scenario.spec.event_id:
            raise ValueError("Evidence must match the scenario event ID.")
        if status is not None and evidence.event.evidence_status not in (None, status):
            raise ValueError("Evidence status must match the completed scenario assessment.")
        status = status or evidence.event.evidence_status
    applicable = _applicable(req)
    selected = list(_LABELS) if req.department == "all" else [req.department]
    assumptions = {item.name: item for item in analysis.assumptions}
    metrics = financial_report_metrics(scenario, analysis)
    if any(
        department in applicable
        for department in selected
        if department in ("procurement", "economics_system_planning")
    ):
        metrics.extend(_historical_metrics(analysis, assumptions))
    by_id: dict[str, list[ReportMetric]] = defaultdict(list)
    for metric in metrics:
        by_id[metric.id].append(metric)
    mitigation = None
    if analysis.project_financial and analysis.project_financial.mitigation:
        raw = analysis.project_financial.mitigation
        mitigation = ConditionalMitigation.model_validate(
            {name: raw.get(name) for name in ConditionalMitigation.model_fields}
        )
    evidence_key = evidence.model_dump(mode="json") if evidence is not None else None
    report_key = json.dumps(
        [REPORT_VERSION, digest, analysis.inputs_hash, evidence_key], sort_keys=True
    ).encode()
    reports = [
        _make_report(
            department,
            req,
            by_id,
            mitigation,
            status,
            report_key,
        )
        for department in selected
        if department in applicable
    ]
    return DepartmentReportsResponse(
        scenario_spec_hash=scenario.spec_hash,
        scenario_run_hash=digest,
        scenario_type=scenario.type,
        event_id=scenario.spec.event_id,
        analysis_inputs_hash=analysis.inputs_hash,
        analysis_status=analysis.status,
        as_of=analysis.as_of,
        generated_at=generated_at or datetime.now(UTC),
        engine_version=analysis.engine_version,
        assumptions=list(
            dict.fromkeys(assumption for report in reports for assumption in report.assumptions)
        ),
        model_versions=list(
            dict.fromkeys(
                [
                    *analysis.model_versions,
                    scenario.actions.model_version,
                    REPORT_VERSION,
                ]
            )
        ),
        reports=reports,
        not_applicable_departments=[d for d in selected if d not in applicable],
    )


def _make_report(
    department: Department,
    req: DepartmentReportsRequest,
    metrics: dict[str, list[ReportMetric]],
    mitigation: ConditionalMitigation | None,
    evidence_status: EvidenceStatus | None,
    report_key: bytes,
) -> DepartmentReport:
    scenario, analysis = req.scenario, req.analysis
    selected = [metric for key in _SELECTION[department] for metric in metrics.get(key, ())]
    enhanced = analysis.enhanced_sensitivity
    bars = (
        [bar for bar in enhanced.tornado if _bar_matches(department, bar)][:5] if enhanced else []
    )
    missing = [item for item in analysis.missing_inputs if _missing_applies(department, item)]
    if department == "project_delivery" and scenario.type == "project_delay":
        missing.append(
            MissingInput(
                field="baseline_commissioning_date",
                calculation="calendar schedule",
                reason="Supply the baseline commissioning date to state a revised date.",
                required=False,
            )
        )
    missing_sources = scenario.spec.event_id and (req.evidence is None or not req.evidence.sources)
    if missing_sources and department in {
        "security_risk",
        "executive_management",
    }:
        missing.append(
            MissingInput(
                field="event_sources",
                calculation="evidence review",
                reason="Supply the event and supporting references from the event record.",
            )
        )
    if department == "procurement" and scenario.type == "project_delay":
        missing.append(
            MissingInput(
                field="supplier_quotes_and_commitments",
                calculation="supplier exposure",
                reason="Supply quote validity, contracted prices and open purchase orders.",
                required=False,
            )
        )
    include_mitigation = department in {
        "finance",
        "procurement",
        "project_delivery",
        "security_risk",
        "executive_management",
    }
    if not include_mitigation:
        mitigation = None
    conditional = bool(
        analysis.status != "complete"
        or missing_sources
        or evidence_status not in ("confirmed", "corroborated")
    )
    actions = []
    for action in scenario.actions.actions:
        if (
            action.kind != "verify"
            and department != "executive_management"
            and (action.owner not in _ACTION_OWNERS[department])
        ):
            continue
        updates: dict[str, Any] = {}
        if conditional and action.kind != "verify":
            updates["conditional"] = True
        if action.eur_basis.startswith("Unserved energy"):
            updates.update(
                eur_at_stake=None,
                eur_basis="See the separately scoped societal reliability metric.",
            )
        actions.append(action.model_copy(update=updates) if updates else action)
    limitations = []
    for item in selected:
        if item.status == "available" and item.perspective in (
            "historical_context",
            "operator_financial",
        ):
            limitations.append(item.basis)
    if scenario.load_flow is not None and department in (
        "grid_operations",
        "economics_system_planning",
        "security_risk",
        "executive_management",
    ):
        limitations.extend(scenario.load_flow.limitations)
    if department in ("treasury", "finance") and scenario.type == "project_delay":
        limitations.append("Funding and financing are separate from unlevered valuation.")
    if department in ("finance", "executive_management") and scenario.type == "project_delay":
        limitations.extend(analysis.limitations)
    if scenario.type != "project_delay" and department in (
        "economics_system_planning",
        "executive_management",
    ):
        limitations.append(
            "System economics require matched dispatch runs and the shedding penalty."
        )
    if department == "procurement":
        if "grid_material_cost_index" not in metrics:
            limitations.append("No usable pinned Grid Material Cost Index for this analysis date.")
        if scenario.type == "project_delay" and "construction_price_growth" not in metrics:
            limitations.append("No usable pinned construction price proxy for this scope and date.")
    if (
        department == "economics_system_planning"
        and "historical_congestion_expenditure" not in metrics
    ):
        limitations.append("No usable pinned Elia congestion cost observation for this date.")
    if conditional and actions:
        limitations.append(
            "Verify incomplete evidence and assumptions before acting on recommendations."
        )
    if req.evidence and req.evidence.confidence is not None:
        limitations.append("Evidence confidence measures source assessment only.")
    if not any(
        item.status == "available" and item.perspective != "historical_context" for item in selected
    ):
        report_status: Status = "unavailable"
    elif (
        (scenario.type != "project_delay" and analysis.status == "partial")
        or any(item.required for item in missing)
        or any(m.status == "unavailable" for m in selected)
    ):
        report_status = "partial"
    else:
        report_status = "complete"
    assumptions = [
        item
        for item in analysis.assumptions
        if any(term in item.name for term in _ASSUMPTION_FILTERS[department])
    ]
    if department == "grid_operations":
        assumptions.extend(
            InputProvenance(
                **item.model_dump(),
                origin="scenario",
            )
            for item in scenario.assumptions
            if any(term in item.name for term in _ASSUMPTION_FILTERS[department])
        )
    return DepartmentReport(
        report_id=hashlib.sha256(report_key + department.encode()).hexdigest(),
        department=department,
        title=f"{_LABELS[department]} | {scenario.title}",
        executive_summary=_summary(scenario, selected, analysis.illustrative),
        scenario_description=(
            scenario.load_flow.headline
            if scenario.load_flow is not None
            else f"{scenario.type_label}. {scenario.title}"
        ),
        analysis_status=report_status,
        illustrative=analysis.illustrative,
        metrics=selected,
        sensitivity_findings=bars,
        evidence_status=evidence_status,
        evidence=req.evidence,
        recommended_actions=actions,
        alternatives=_alternatives(selected, mitigation, actions)
        if department == "executive_management"
        else [],
        mitigation=mitigation,
        assumptions=assumptions,
        missing_information=missing,
        limitations=list(dict.fromkeys(limitations)),
    )
