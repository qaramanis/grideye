"""Cost of Disruption from a completed Scenario Lab run."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import date
from typing import Annotated, Any, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine.financial_analysis import disruption_reference as reference
from engine.financial_analysis.disruption_sensitivity import (
    INTEREST_INPUTS,
    SENSITIVITY_VERSION,
    EnhancedSensitivity,
    InputProvenance,
    Origin,
    SensitivityOptions,
    belgian_reliability_cost_m_eur,
    build_sensitivity,
    equipment_capex_change,
)
from engine.financial_analysis.financing import (
    FINANCING_VERSION,
    calculate_funding_requirements,
    calculate_interest_exposure,
)
from engine.financial_analysis.impact import IMPACT_VERSION, calculate_deferred_benefits
from engine.financial_analysis.macro_data import BORROWING_SERIES, FORECAST_SERIES
from engine.financial_analysis.risk import RISK_VERSION, calculate_risk_exposure, compare_mitigation
from engine.financial_analysis.valuation import (
    VALUATION_MODEL_VERSION,
    _evaluate_with_unrounded_delta,
    cash_flow_schedule,
    npv,
    validate_finite_results,
)
from engine.models import Assumption, EngineResponse, reject_boolean_input
from engine.scenario.costs import CostItem
from engine.scenario.run import DelayFinance, ScenarioOutputs, ScenarioRunResponse
from engine.scenario.spec import ScenarioType, spec_hash

MODEL_VERSION: Final = "cost-of-disruption-v1"
Status = Literal["complete", "partial", "unavailable", "not_applicable"]
Nonnegative = Annotated[float, Field(ge=0)]
Percent = Annotated[float, Field(ge=0, le=100)]
Fraction = Annotated[float, Field(ge=0, le=1)]
Discount = Annotated[float, Field(gt=-100)]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ProjectInputs(_Model):
    _reject_booleans = field_validator("*", mode="before")(reject_boolean_input)

    valuation_perspective: Literal["full_project", "forward_looking"] | None = None
    capex_m_eur: Nonnegative | None = None
    approved_capex_m_eur: Annotated[float, Field(gt=0)] | None = None
    actual_capex_m_eur: Nonnegative | None = None
    remaining_capex_m_eur: Nonnegative | None = None
    construction_years: Annotated[int, Field(ge=1, le=150)] | None = None
    remaining_construction_years: Annotated[int, Field(ge=0, le=150)] | None = None
    lifetime_years: Annotated[int, Field(ge=1, le=150)] | None = None
    annual_revenue_m_eur: Nonnegative | None = None
    opex_m_eur_per_year: Nonnegative | None = None
    discount_rate_pct: Discount | None = None
    delay_cost_m_eur_per_month: Nonnegative | None = None
    capitalised_delay_cost_fraction: Fraction | None = None
    deferred_capex_fraction: Fraction | None = None
    capex_price_basis: Literal["nominal", "valuation_date"] | None = None
    operating_price_basis: Literal["first_operating_year", "valuation_date"] | None = None
    capex_escalation_pct: Discount | None = None
    opex_escalation_pct: Discount | None = None
    revenue_escalation_pct: Discount | None = None
    incremental_capex_m_eur: float | None = Field(
        default=None,
        description=(
            "Incremental CAPEX excluding carrying, mitigation and a separately supplied shock."
        ),
    )
    incremental_revenue_m_eur_per_year: float | None = None
    incremental_opex_m_eur_per_year: float | None = None
    equipment_price_shock_pct: Annotated[float, Field(ge=-100)] | None = None
    exposed_equipment_m_eur: Nonnegative | None = None
    geography: Literal["BE", "DE", "EURO_AREA"] | None = None
    annual_economic_benefit_m_eur: Nonnegative | None = None
    social_discount_rate_pct: Discount | None = None
    planned_commissioning_years: Nonnegative | None = None
    debt_funding_pct: Percent | None = None
    existing_fixed_debt_m_eur: Nonnegative | None = None
    existing_fixed_rate_pct: float | None = None
    existing_floating_debt_m_eur: Nonnegative | None = None
    baseline_floating_rate_pct: float | None = None
    scenario_floating_rate_pct: float | None = None
    baseline_new_debt_m_eur: Nonnegative | None = None
    scenario_new_debt_m_eur: Nonnegative | None = None
    baseline_new_rate_pct: float | None = None
    scenario_new_rate_pct: float | None = None
    floating_rate_shock_pp: float | None = None
    new_borrowing_shock_pp: float | None = None
    exposure_months: Nonnegative | None = None
    mitigation_cost_m_eur: Nonnegative | None = Field(
        default=None,
        description="Mitigation spend at present value on the valuation date.",
    )


class ProjectProfile(_Model):
    project_key: str = Field(min_length=1, max_length=100)
    source: str = Field(min_length=1, max_length=500)
    observation_date: date | None = None
    source_url: str | None = None
    limitation: str | None = None
    inputs: ProjectInputs


class CostOfDisruptionRequest(_Model):
    _reject_booleans = field_validator(
        "residual_project_npv_loss_m_eur", "event_probability_pct", mode="before"
    )(reject_boolean_input)

    scenario: ScenarioRunResponse
    as_of: date = date.fromisoformat(reference.REFERENCE_VINTAGE)
    project_assumptions: ProjectProfile | None = None
    mock_project_id: str | None = Field(default=None, max_length=100)
    overrides: ProjectInputs = Field(default_factory=ProjectInputs)
    residual_project_npv_loss_m_eur: Nonnegative | None = Field(
        default=None,
        description="Residual loss on the same project NPV basis, before mitigation spend.",
    )
    event_probability_pct: Percent | None = Field(
        default=None,
        description="Explicit user probability for the delay versus an on-schedule case.",
    )
    sensitivity_options: SensitivityOptions = Field(default_factory=SensitivityOptions)


class MissingInput(_Model):
    field: str
    calculation: str
    reason: str
    required: bool = True


class ProjectMetrics(_Model):
    valuation: dict[str, Any] | None = None
    capex_exposure: dict[str, Any] | None = None
    delay_carrying_m_eur: float | None = None
    deferred_revenue_pv_loss_m_eur: float | None = None
    funding: dict[str, Any] | None = None
    interest: dict[str, Any] | None = None
    risk: dict[str, Any] | None = None
    mitigation: dict[str, Any] | None = None


class OperatorMetrics(_Model):
    expenditure_proxies: list[CostItem] = Field(default_factory=list)
    investment_proxies: list[CostItem] = Field(default_factory=list)
    tariff_proxies: list[CostItem] = Field(default_factory=list)


class SystemMetrics(_Model):
    status: Status
    adjusted_economic_cost_m_eur: float | None = None
    unserved_mwh: float | None = None


class SocietalMetrics(_Model):
    belgian_unserved_mwh: float | None = None
    belgian_voll_eur_mwh: float | None = None
    belgian_reliability_cost_m_eur: float | None = None
    deferred_benefits: dict[str, Any] | None = None


class ScreeningEstimates(_Model):
    delay_finance: DelayFinance | None
    outputs: ScenarioOutputs
    assumptions: list[Assumption]


class CostOfDisruptionResponse(EngineResponse):
    model_version: Literal["cost-of-disruption-v1"] = MODEL_VERSION
    status: Status
    scenario_type: ScenarioType
    scenario_spec_hash: str
    scenario_run_hash: str | None = None
    event_id: str | None
    inputs_hash: str
    as_of: date
    illustrative: bool
    project_financial: ProjectMetrics | None
    operator_financial: OperatorMetrics
    system_economic: SystemMetrics
    societal: SocietalMetrics
    screening: ScreeningEstimates
    sensitivity: list[dict[str, Any]]
    enhanced_sensitivity: EnhancedSensitivity | None = None
    assumptions: list[InputProvenance]  # type: ignore[assignment]  # Adds provenance to the wire DTO.
    missing_inputs: list[MissingInput]
    limitations: list[str]
    model_versions: list[str]


def _unit(name: str) -> str | None:
    for ending, unit in (
        ("_m_eur_per_year", "EUR million/year"),
        ("_m_eur_per_month", "EUR million/month"),
        ("_m_eur", "EUR million"),
        ("_pct", "%"),
        ("_pp", "percentage points"),
        ("_years", "years"),
        ("_months", "months"),
        ("_fraction", "share"),
    ):
        if name.endswith(ending):
            return unit
    return None


@dataclass
class _Analysis:
    assumptions: dict[str, InputProvenance] = field(default_factory=dict)
    missing: list[MissingInput] = field(default_factory=list)
    limitations: list[str] = field(default_factory=list)

    def set(self, name: str, value: Any, origin: Origin, source: str, **metadata: Any) -> None:
        self.assumptions[name] = InputProvenance(
            name=name,
            value=value,
            origin=origin,
            source=source,
            unit=metadata.pop("unit", _unit(name)),
            **metadata,
        )

    def need(
        self, calculation: str, fields: list[str], reason: str, *, required: bool = True
    ) -> None:
        self.missing.extend(
            MissingInput(field=name, calculation=calculation, reason=reason, required=required)
            for name in fields
        )

    def values(self) -> dict[str, Any]:
        return {name: assumption.value for name, assumption in self.assumptions.items()}


_VALUATION_DEFAULTS = {
    "capitalised_delay_cost_fraction": 1.0,
    "deferred_capex_fraction": 0.0,
    "capex_price_basis": "nominal",
    "operating_price_basis": "first_operating_year",
    "capex_escalation_pct": 0.0,
    "opex_escalation_pct": 0.0,
    "revenue_escalation_pct": 0.0,
    "incremental_capex_m_eur": 0.0,
    "incremental_revenue_m_eur_per_year": 0.0,
    "incremental_opex_m_eur_per_year": 0.0,
}


def _resolve_project(
    analysis: _Analysis,
    key: str,
    kind: str | None,
    *,
    as_of: date,
    mock_project_id: str | None,
    project: ProjectProfile | None,
    overrides: ProjectInputs,
) -> None:
    mock_id = mock_project_id or (key if key.startswith("mock_") else None)
    if mock_id:
        mock = reference.mock_project(mock_id)
        if mock is None:
            analysis.need(
                "project valuation",
                ["mock_project_id"],
                "Selected mock project was not found in the pinned file.",
            )
        else:
            profile, dataset = mock
            if kind is not None and key != mock_id and profile["project_kind"] != kind:
                raise ValueError(
                    "Selected mock project kind does not match the scenario project kind."
                )
            if kind is None or key == mock_id:
                analysis.set(
                    "project_kind",
                    profile["project_kind"],
                    "mock",
                    f"{reference.MOCK_FILE}#{mock_id}",
                    limitation=dataset["limitation"],
                )
            # The fixture's own scenario is a separate example. It does not supply shocks or
            # residual outcomes for this run.
            raw = {name: profile[name] for name in ProjectInputs.model_fields if name in profile}
            raw.update(profile["financing"])
            raw["valuation_perspective"] = "forward_looking"
            for name, value in (
                ProjectInputs.model_validate(raw).model_dump(exclude_none=True).items()
            ):
                analysis.set(
                    name,
                    value,
                    "mock",
                    f"{reference.MOCK_FILE}#{mock_id}",
                    observation_period=dataset["valuation_date"],
                    limitation=dataset["limitation"],
                )
    if project:
        if project.project_key != key:
            raise ValueError("Project assumptions must match the scenario project key.")
        for name, value in project.inputs.model_dump(exclude_none=True).items():
            analysis.set(
                name,
                value,
                "project",
                project.source,
                source_url=project.source_url,
                observation_period=project.observation_date.isoformat()
                if project.observation_date
                else None,
                limitation=project.limitation,
            )
    for name, value in overrides.model_dump(exclude_none=True).items():
        analysis.set(name, value, "user_input", "Explicit request override")

    def use_macro(name: str, series: str, limitation: str, *, replace_mock: bool = False) -> None:
        previous = analysis.assumptions.get(name)
        if previous is not None and not (replace_mock and previous.origin == "mock"):
            return
        row = reference.macro_observation(series, as_of.isoformat())
        if row:
            analysis.set(
                name,
                float(row["value"]),
                "reference",
                series,
                source_url=row["source_url"],
                observation_period=row["observation_period"],
                retrieved_at=row["retrieved_at"],
                unit=row["unit"],
                limitation=limitation,
            )

    use_macro(
        "opex_escalation_pct",
        f"SPF.{FORECAST_SERIES['long_term']}",
        "Long-term euro-area inflation expectation used as an OPEX escalation proxy.",
    )
    country = analysis.values().get("geography")
    if country in BORROWING_SERIES:
        use_macro(
            "baseline_new_rate_pct",
            f"MIR.{BORROWING_SERIES[country]}",
            "Corporate borrowing benchmark. Company-specific margins and terms are excluded.",
            replace_mock=True,
        )


def _project_valuation_requirements(perspective: str) -> list[str]:
    capital = (
        ["actual_capex_m_eur", "remaining_capex_m_eur", "remaining_construction_years"]
        if perspective == "forward_looking"
        else ["capex_m_eur", "construction_years"]
    )
    return [
        *capital,
        "annual_revenue_m_eur",
        "opex_m_eur_per_year",
        "lifetime_years",
        "discount_rate_pct",
        "delay_cost_m_eur_per_month",
    ]


def _valuation(
    analysis: _Analysis,
    project: ProjectMetrics,
    delay: float,
) -> tuple[list[dict[str, Any]], dict[str, Any] | None, float | None]:
    data = analysis.values()
    perspective = data.get("valuation_perspective", "forward_looking")
    if "valuation_perspective" not in data:
        analysis.set("valuation_perspective", perspective, "default", MODEL_VERSION)
    required = _project_valuation_requirements(perspective)
    missing = [key for key in required if key not in data]
    if "equipment_price_shock_pct" in data and "exposed_equipment_m_eur" not in data:
        missing.append("exposed_equipment_m_eur")
    if missing:
        analysis.need(
            "project valuation",
            missing,
            "Supply project assumptions or explicitly select a mock profile.",
        )
        return [], None, None

    params = {name: data[name] for name in required}
    params.update(valuation_perspective=perspective, delay_months=delay)
    if "approved_capex_m_eur" in data:
        params["approved_capex_m_eur"] = data["approved_capex_m_eur"]
    else:
        analysis.need(
            "budget variance",
            ["approved_capex_m_eur"],
            "Forecast CAPEX is available. Budget variance requires an approved budget.",
        )
    for name, default in _VALUATION_DEFAULTS.items():
        params[name] = data.get(name, default)
        if name not in data:
            analysis.set(name, default, "default", VALUATION_MODEL_VERSION)
    if "opex_escalation_pct" not in data:
        analysis.limitations.append(
            "OPEX escalation is zero because no approved assumption or dated SPF proxy was found."
        )
    before_uplift = params.copy()
    if "equipment_price_shock_pct" in data:
        uplift = equipment_capex_change(
            params,
            data["exposed_equipment_m_eur"],
            data["equipment_price_shock_pct"],
        )
        analysis.set(
            "equipment_capex_change_m_eur",
            uplift,
            "derived",
            "Exposed equipment times requested shock",
        )
        params["incremental_capex_m_eur"] += uplift
    analysis.set(
        "effective_incremental_capex_m_eur",
        params["incremental_capex_m_eur"],
        "derived",
        "Other incremental CAPEX plus explicitly specified equipment uplift",
    )
    result, delta = _evaluate_with_unrounded_delta(params)
    project.valuation = {key: value for key, value in result.items() if key != "sensitivity"}
    project.capex_exposure = result["budget_exposure"]
    project.delay_carrying_m_eur = result["capex_breakdown"]["delay_expenditure_m_eur"]
    # Isolate the timing effect at unchanged operating volumes. Reuse valuation's schedule
    # and discounting so escalation and first-receipt conventions remain consistent.
    timing = dict(params, incremental_revenue_m_eur_per_year=0.0)
    build = params[
        "remaining_construction_years" if perspective == "forward_looking" else "construction_years"
    ]
    rate = params["discount_rate_pct"] / 100
    revenue_pvs = []
    for months in (0.0, delay):
        schedule = cash_flow_schedule(dict(timing, delay_months=months))
        annual = schedule["revenue"]["annual_projection_m_eur"]
        start = max(1, build) + months / 12
        revenue_pvs.append(npv(rate, annual, [start + y for y in range(len(annual))]))
    project.deferred_revenue_pv_loss_m_eur = revenue_pvs[0] - revenue_pvs[1]
    return list(result["sensitivity"]), before_uplift, -delta


def _financing(analysis: _Analysis, project: ProjectMetrics) -> None:
    if project.valuation is None:
        return
    breakdown = project.valuation["capex_breakdown"]
    # Nominal increment includes the capitalised share. Add only the expensed share.
    expenditure = breakdown["incremental_nominal_capex_m_eur"] + breakdown["expensed_delay_m_eur"]
    analysis.set(
        "incremental_cash_expenditure_m_eur",
        expenditure,
        "derived",
        "Nominal incremental CAPEX plus expensed carrying cost",
    )
    data = analysis.values()
    if "debt_funding_pct" not in data:
        analysis.need(
            "funding", ["debt_funding_pct"], "An approved debt funding share is required."
        )
        analysis.need("interest", ["debt_funding_pct"], "Resolve incremental funding first.")
        return
    if expenditure < 0:
        analysis.limitations.append(
            "The case reduces cash expenditure. Additional funding is zero."
        )
    project.funding = calculate_funding_requirements(
        max(0.0, expenditure), data["debt_funding_pct"]
    )
    if "baseline_new_debt_m_eur" not in data:
        # Use the model's nominal baseline expenditure, including any chosen escalation.
        amount = breakdown["baseline_future_nominal_capex_m_eur"] * data["debt_funding_pct"] / 100
        analysis.set(
            "baseline_new_debt_m_eur",
            amount,
            "derived",
            "Baseline future CAPEX times debt funding share",
        )
    data = analysis.values()
    if "scenario_new_debt_m_eur" not in data:
        amount = max(
            0.0, data["baseline_new_debt_m_eur"] + expenditure * data["debt_funding_pct"] / 100
        )
        analysis.set(
            "scenario_new_debt_m_eur",
            amount,
            "derived",
            "Baseline debt plus financed net expenditure",
        )
    for kind, shock in (("floating", "floating_rate_shock_pp"), ("new", "new_borrowing_shock_pp")):
        baseline, scenario = f"baseline_{kind}_rate_pct", f"scenario_{kind}_rate_pct"
        if scenario not in data and baseline in data and shock in data:
            analysis.set(
                scenario, data[baseline] + data[shock], "derived", f"{baseline} plus {shock}"
            )
    data = analysis.values()
    missing = [name for name in INTEREST_INPUTS if name not in data]
    if missing:
        analysis.need(
            "interest",
            missing,
            "Supply debt balances, rates or explicit shocks, and the financing horizon.",
        )
    else:
        project.interest = calculate_interest_exposure(
            **{name: data[name] for name in INTEREST_INPUTS}
        )


def _risk(
    req: CostOfDisruptionRequest, analysis: _Analysis, project: ProjectMetrics, loss: float
) -> None:
    if project.valuation is None:
        return
    basis = f"{project.valuation['valuation_perspective']} project NPV loss"
    probability = req.event_probability_pct
    cases: list[dict[str, Any]] = [
        {"name": "On schedule", "loss_m_eur": 0.0},
        {"name": "Scenario delay", "loss_m_eur": loss},
    ]
    if probability is not None:
        analysis.set(
            "event_probability_pct", probability, "user_input", "Explicit two-case probability"
        )
        cases[0]["probability_pct"] = 100.0 - probability
        cases[1]["probability_pct"] = probability
    project.risk = calculate_risk_exposure(cases, basis)
    residual = req.residual_project_npv_loss_m_eur
    spend = analysis.values().get("mitigation_cost_m_eur")
    if residual is not None:
        analysis.set(
            "residual_project_npv_loss_m_eur",
            residual,
            "user_input",
            "Comparable residual NPV loss before mitigation spend",
        )
    if residual is None or spend is None:
        missing = [
            name
            for name, value in (
                ("residual_project_npv_loss_m_eur", residual),
                ("mitigation_cost_m_eur", spend),
            )
            if value is None
        ]
        analysis.need(
            "mitigation",
            missing,
            "Optional. Supply a comparable residual loss and the PV of mitigation spend.",
            required=False,
        )
    elif loss < 0:
        analysis.limitations.append(
            "Mitigation BCR is unavailable because the unmitigated case improves project NPV."
        )
    else:
        project.mitigation = compare_mitigation(loss, residual, spend, basis, probability)


def _deferred_benefits(analysis: _Analysis, societal: SocietalMetrics, delay: float) -> None:
    data = analysis.values()
    start = data.get("planned_commissioning_years")
    if start is None:
        build_field = (
            "construction_years"
            if data.get("valuation_perspective") == "full_project"
            else "remaining_construction_years"
        )
        if build_field in data:
            start = data[build_field]
            analysis.set("planned_commissioning_years", start, "derived", build_field)
    fields = ("annual_economic_benefit_m_eur", "lifetime_years", "social_discount_rate_pct")
    missing = [name for name in fields if name not in data]
    if start is None:
        missing.append("planned_commissioning_years")
    if start is None or missing:
        analysis.need(
            "deferred societal benefits",
            missing,
            "Supply a scoped benefit stream, social discount rate and commissioning assumptions.",
        )
    else:
        societal.deferred_benefits = calculate_deferred_benefits(
            data[fields[0]],
            data[fields[1]],
            delay,
            data[fields[2]],
            start,
        )


def _operational(
    req: CostOfDisruptionRequest,
    analysis: _Analysis,
    operator: OperatorMetrics,
    system: SystemMetrics,
    societal: SocietalMetrics,
) -> Status:
    scenario = req.scenario
    for item in scenario.outputs.elia_cost_eur.breakdown:
        if item.kind == "capex":
            operator.investment_proxies.append(item)
        elif item.kind == "tariff":
            operator.tariff_proxies.append(item)
        elif item.item.startswith(("Redispatch", "Grid-loss purchases")):
            operator.expenditure_proxies.append(item)
    analysis.limitations.extend(
        [
            "Legacy elia_cost_eur mixes cost perspectives. No operator cash total is inferred.",
            "Redispatch proxies newly overloaded lines. Reinforcement uses straight-line length "
            "and ACER unit costs.",
            "Connection CAPEX and tariff are screening estimates. Asset ownership and regulated "
            "recovery are unresolved.",
        ]
    )
    flow = scenario.load_flow
    if scenario.type == "price_policy":
        analysis.need(
            "system economic impact",
            ["matched_market_costs"],
            "The price rule does not solve zonal dispatch.",
        )
        if not operator.expenditure_proxies:
            analysis.need(
                "grid-loss purchase sensitivity",
                ["co2_eur_t or gas_price_factor"],
                "The scenario did not produce a Belgian wholesale price change.",
            )
    else:
        analysis.need(
            "system economic impact",
            [
                "matched_system_costs_m_eur",
                "baseline_unserved_mwh_by_zone",
                "scenario_unserved_mwh_by_zone",
                "embedded_shedding_penalty",
            ],
            "DC screening lacks matched dispatch costs and complete zonal energy.",
        )
    if flow is not None:
        system.unserved_mwh = flow.unserved_mwh
        analysis.limitations.extend(flow.limitations)
        analysis.set(
            "grid_duration_hours", flow.duration_hours, "scenario", flow.model_version, unit="hours"
        )
        belgian = next(
            (item.unserved_mwh for item in flow.value_of_lost_load if item.country == "BE"), None
        )
        if belgian is not None:
            societal.belgian_unserved_mwh = belgian
            analysis.set(
                "belgian_unserved_mwh",
                belgian,
                "scenario",
                flow.model_version,
                unit="MWh",
                limitation="Static islanding proxy for the scenario duration.",
            )
            benchmark = reference.belgian_voll(req.as_of.isoformat())
            if benchmark:
                voll = float(benchmark["value"])
                societal.belgian_voll_eur_mwh = voll
                societal.belgian_reliability_cost_m_eur = belgian_reliability_cost_m_eur(
                    belgian, voll
                )
                analysis.set(
                    "belgian_voll_eur_mwh",
                    voll,
                    "reference",
                    benchmark["id"],
                    unit=benchmark["unit"],
                    source_url=benchmark["source_url"],
                    observation_period=benchmark["observation_period"],
                    retrieved_at=benchmark["retrieved_at"],
                    limitation=benchmark["limitation"],
                )
            else:
                analysis.need(
                    "Belgian reliability cost",
                    ["belgian_voll_eur_mwh"],
                    "The pinned benchmark is missing or the analysis date predates it.",
                )
        if flow.unserved_mwh > (belgian or 0) + 0.05:
            analysis.need(
                "non-Belgian reliability cost",
                ["non_be_unserved_mwh_by_zone", "local_voll_eur_mwh"],
                "Some unserved energy has no country-level output or applicable pinned VoLL.",
            )
    return "partial" if flow is not None or any(operator.model_dump().values()) else "unavailable"


def scenario_run_hash(scenario: ScenarioRunResponse) -> str:
    """Bind downstream reports to the full completed run, including its operating context."""
    data = json.dumps(scenario.model_dump(mode="json"), sort_keys=True).encode()
    return hashlib.sha256(data).hexdigest()


def analyze_cost_of_disruption(req: CostOfDisruptionRequest) -> CostOfDisruptionResponse:
    scenario = req.scenario
    analysis = _Analysis()
    project: ProjectMetrics | None = None
    operator = OperatorMetrics()
    societal = SocietalMetrics()
    sensitivity: list[dict[str, Any]] = []
    sensitivity_inputs = None
    versions = [*scenario.engines, MODEL_VERSION]
    if scenario.type != scenario.spec.type or scenario.spec_hash != spec_hash(scenario.spec):
        raise ValueError("Scenario result type and hash must match its spec.")
    if scenario.spec.type == "project_delay":
        project = ProjectMetrics()
        key = scenario.spec.params.project_key
        delay = scenario.spec.params.delay_years * 12
        legacy = scenario.delay_finance
        if legacy and (legacy.project_key != key or abs(legacy.delay_months - delay) > 1e-8):
            raise ValueError(
                "Project and delay in the screening result must match the scenario spec."
            )
        kind = legacy.project_kind if legacy else None
        analysis.set("project_key", key, "scenario", scenario.spec_version)
        if legacy is not None:
            analysis.set("project_kind", legacy.project_kind, "scenario", legacy.model_version)
        analysis.set("delay_months", delay, "scenario", "Scenario spec delay_years times 12")
        _resolve_project(
            analysis,
            key,
            kind if legacy and legacy.project_name else None,
            as_of=req.as_of,
            mock_project_id=req.mock_project_id,
            project=req.project_assumptions,
            overrides=req.overrides,
        )
        sensitivity, sensitivity_inputs, loss = _valuation(analysis, project, delay)
        if loss is not None:
            _financing(analysis, project)
            _risk(req, analysis, project, loss)
            versions += [VALUATION_MODEL_VERSION, RISK_VERSION]
            if project.funding or project.interest:
                versions.append(FINANCING_VERSION)
        else:
            analysis.need(
                "funding, interest and financial risk",
                ["project valuation inputs"],
                "Resolve project valuation before pricing its funding and loss exposure.",
            )
        _deferred_benefits(analysis, societal, delay)
        if societal.deferred_benefits is not None:
            versions.append(IMPACT_VERSION)
        if project.valuation is None and societal.deferred_benefits is None:
            status: Status = "unavailable"
        else:
            status = "partial" if any(item.required for item in analysis.missing) else "complete"
        system = SystemMetrics(status="not_applicable")
        analysis.limitations.extend(
            [
                "Detailed valuation covers project cash flows. Legacy delay-cost-v1 appears "
                "under screening.",
                "NPV includes the deferred-revenue timing effect. Funding and interest are "
                "shown separately.",
                "Deferred economic benefits use a supplied constant stream. Valuing actual "
                "grid benefits requires a planned-line counterfactual.",
            ]
        )
    else:
        if (
            req.project_assumptions
            or req.mock_project_id
            or req.overrides.model_fields_set
            or req.residual_project_npv_loss_m_eur is not None
            or req.event_probability_pct is not None
        ):
            raise ValueError("Project financial inputs apply to project_delay only.")
        system = SystemMetrics(status="unavailable")
        status = _operational(req, analysis, operator, system, societal)
    assumptions = list(analysis.assumptions.values())
    enhanced = build_sensitivity(
        scenario.spec_hash,
        req.sensitivity_options,
        analysis.assumptions,
        valuation_inputs=sensitivity_inputs,
        interest_available=project is not None and project.interest is not None,
        mitigation=project.mitigation if project is not None else None,
        is_project=scenario.type == "project_delay",
    )
    digest_input = {
        "scenario": scenario.model_dump(mode="json"),
        "as_of": req.as_of.isoformat(),
        "assumptions": [a.model_dump(mode="json") for a in assumptions],
        "model_version": MODEL_VERSION,
    }
    if req.sensitivity_options.model_fields_set:
        digest_input["sensitivity_options"] = req.sensitivity_options.model_dump(mode="json")
    result = CostOfDisruptionResponse(
        status=status,
        scenario_type=scenario.type,
        scenario_spec_hash=scenario.spec_hash,
        scenario_run_hash=scenario_run_hash(scenario),
        event_id=scenario.spec.event_id,
        inputs_hash=hashlib.sha256(json.dumps(digest_input, sort_keys=True).encode()).hexdigest(),
        as_of=req.as_of,
        illustrative=any(a.origin == "mock" for a in assumptions),
        project_financial=project,
        operator_financial=operator,
        system_economic=system,
        societal=societal,
        screening=ScreeningEstimates(
            delay_finance=scenario.delay_finance,
            outputs=scenario.outputs,
            assumptions=scenario.assumptions,
        ),
        sensitivity=sensitivity,
        enhanced_sensitivity=enhanced,
        assumptions=assumptions,
        missing_inputs=analysis.missing,
        limitations=list(dict.fromkeys([*analysis.limitations, *scenario.notes])),
        model_versions=list(dict.fromkeys([*versions, SENSITIVITY_VERSION])),
    )
    validate_finite_results(result.model_dump())
    return result
