"""FastAPI router and Pydantic v2 contracts for `financial_analysis` (`CLAUDE.md` §7).

All endpoints are stateless and return `EngineResponse` subclasses carrying
`engine_version`, `data_origin="model"`, and explicit `assumptions`.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from engine.financial_analysis.department_reports import (
    DepartmentReportsRequest,
    DepartmentReportsResponse,
    generate_department_reports,
)
from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    CostOfDisruptionResponse,
    analyze_cost_of_disruption,
)
from engine.financial_analysis.financing import (
    calculate_funding_requirements,
    calculate_interest_exposure,
)
from engine.financial_analysis.impact import (
    calculate_deferred_benefits,
    calculate_system_impact,
)
from engine.financial_analysis.risk import (
    calculate_risk_exposure,
    compare_mitigation,
)
from engine.financial_analysis.valuation import (
    calculate_capex_exposure,
    evaluate_scenario_assumptions,
)
from engine.models import (
    ILLUSTRATIVE_SCREENING_DEFAULT,
    SOURCE_REQUEST,
    Assumption,
    EngineResponse,
)

router = APIRouter(prefix="/v1/financial-analysis", tags=["financial-analysis"])


def _validation_error(exc: Exception) -> HTTPException:
    return HTTPException(status_code=422, detail=str(exc))


@router.post(
    "/cost-of-disruption",
    operation_id="analyzeCostOfDisruption",
    response_model=CostOfDisruptionResponse,
)
def post_cost_of_disruption(body: CostOfDisruptionRequest) -> CostOfDisruptionResponse:
    try:
        return analyze_cost_of_disruption(body)
    except (ValueError, OverflowError) as exc:
        raise _validation_error(exc) from exc


@router.post(
    "/department-reports",
    operation_id="generateDepartmentReports",
    response_model=DepartmentReportsResponse,
)
def post_department_reports(body: DepartmentReportsRequest) -> DepartmentReportsResponse:
    try:
        return generate_department_reports(body)
    except ValueError as exc:
        raise _validation_error(exc) from exc


# ---------------------------------------------------------------------------
# 1. Project valuation (finance-v4)
# ---------------------------------------------------------------------------


class ValuationRequest(BaseModel):
    """Inputs for `POST /v1/financial-analysis/valuation` (`finance-v4`)."""

    model_config = ConfigDict(extra="forbid")

    valuation_perspective: Literal["full_project", "forward_looking"] = "full_project"
    capex_m_eur: float | None = Field(default=None, ge=0.0)
    construction_years: int | None = Field(default=None, ge=1, le=150)
    actual_capex_m_eur: float | None = Field(default=None, ge=0.0)
    remaining_capex_m_eur: float | None = Field(default=None, ge=0.0)
    remaining_construction_years: int | None = Field(default=None, ge=0, le=150)
    approved_capex_m_eur: float | None = Field(default=None, gt=0.0)
    annual_revenue_m_eur: float = Field(ge=0.0)
    opex_m_eur_per_year: float = Field(ge=0.0)
    lifetime_years: int = Field(default=25, ge=1, le=150)
    discount_rate_pct: float = Field(default=7.0, gt=-100.0)
    incremental_capex_m_eur: float = 0.0
    incremental_revenue_m_eur_per_year: float = 0.0
    incremental_opex_m_eur_per_year: float = 0.0
    delay_months: float = Field(default=0.0, ge=0.0, le=1200.0)
    delay_cost_m_eur_per_month: float | None = Field(default=None, ge=0.0)
    capitalised_delay_cost_fraction: float = Field(default=1.0, ge=0.0, le=1.0)
    deferred_capex_fraction: float = Field(default=0.0, ge=0.0, le=1.0)
    capex_escalation_pct: float = Field(default=0.0, gt=-100.0)
    opex_escalation_pct: float = Field(default=0.0, gt=-100.0)
    revenue_escalation_pct: float = Field(default=0.0, gt=-100.0)
    capex_price_basis: Literal["nominal", "valuation_date"] = "nominal"
    operating_price_basis: Literal["first_operating_year", "valuation_date"] = (
        "first_operating_year"
    )


class ValuationResponse(EngineResponse):
    """Output of `POST /v1/financial-analysis/valuation` (`finance-v4`)."""

    model_version: str
    inputs_hash: str
    npv_m_eur: float
    irr_pct: float | None
    payback_years: float | None
    total_capex_m_eur: float
    valuation_perspective: str
    baseline: dict[str, Any]
    delta_vs_baseline: dict[str, float]
    budget_exposure: dict[str, Any]
    capex_breakdown: dict[str, float]
    cash_flows_m_eur: list[float]
    baseline_cash_flows_m_eur: list[float]
    cash_flow_schedule: dict[str, Any]
    operating_projection: dict[str, Any]
    sensitivity: list[dict[str, Any]]
    exclusions: list[str]


@router.post(
    "/valuation",
    operation_id="evaluateFinancialValuation",
    response_model=ValuationResponse,
)
async def post_valuation(body: ValuationRequest) -> ValuationResponse:
    payload = body.model_dump(exclude_none=True)
    # Preserve explicit discount_rate_pct provenance distinction.
    explicit_fields = body.model_fields_set
    if "discount_rate_pct" not in explicit_fields:
        payload.pop("discount_rate_pct", None)

    try:
        raw = evaluate_scenario_assumptions(payload)
    except (ValueError, OverflowError) as exc:
        raise _validation_error(exc) from exc

    assumptions_list = [
        Assumption(
            name="valuation_perspective",
            value=body.valuation_perspective,
            source=SOURCE_REQUEST
            if "valuation_perspective" in explicit_fields
            else ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="discount_rate_pct",
            value=float(raw["assumptions"]["discount_rate_pct"]),
            unit="%",
            source=SOURCE_REQUEST
            if "discount_rate_pct" in explicit_fields
            else ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="lifetime_years",
            value=body.lifetime_years,
            unit="years",
            source=SOURCE_REQUEST
            if "lifetime_years" in explicit_fields
            else ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="delay_months",
            value=body.delay_months,
            unit="months",
            source=SOURCE_REQUEST
            if "delay_months" in explicit_fields
            else ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
    ]
    return ValuationResponse(
        model_version=str(raw["engine_version"]),
        inputs_hash=str(raw["inputs_hash"]),
        npv_m_eur=float(raw["npv_m_eur"]),
        irr_pct=raw["irr_pct"],
        payback_years=raw["payback_years"],
        total_capex_m_eur=float(raw["total_capex_m_eur"]),
        valuation_perspective=str(raw["valuation_perspective"]),
        baseline=raw["baseline"],
        delta_vs_baseline=raw["delta_vs_baseline"],
        budget_exposure=raw["budget_exposure"],
        capex_breakdown=raw["capex_breakdown"],
        cash_flows_m_eur=raw["cash_flows_m_eur"],
        baseline_cash_flows_m_eur=raw["baseline_cash_flows_m_eur"],
        cash_flow_schedule=raw["cash_flow_schedule"],
        operating_projection=raw["operating_projection"],
        sensitivity=raw["sensitivity"],
        exclusions=raw["exclusions"],
        assumptions=assumptions_list,
    )


# ---------------------------------------------------------------------------
# 2. CAPEX exposure (finance-v4)
# ---------------------------------------------------------------------------


class CapexExposureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved_capex_m_eur: float | None = Field(default=None, gt=0.0)
    actual_capex_m_eur: float = Field(ge=0.0)
    remaining_capex_m_eur: float = Field(ge=0.0)
    incremental_capex_m_eur: float


class CapexExposureResponse(EngineResponse):
    model_version: str
    approved_capex_m_eur: float | None
    actual_capex_m_eur: float
    remaining_capex_m_eur: float
    baseline_forecast_capex_m_eur: float
    incremental_capex_m_eur: float
    scenario_forecast_capex_m_eur: float
    future_capex_m_eur: float
    existing_budget_variance_m_eur: float | None
    scenario_budget_variance_m_eur: float | None
    scenario_budget_variance_pct: float | None
    risk_impact_pct_of_budget: float | None


@router.post(
    "/capex",
    operation_id="calculateCapexExposure",
    response_model=CapexExposureResponse,
)
async def post_capex(body: CapexExposureRequest) -> CapexExposureResponse:
    try:
        raw = calculate_capex_exposure(
            body.approved_capex_m_eur,
            body.actual_capex_m_eur,
            body.remaining_capex_m_eur,
            body.incremental_capex_m_eur,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    assumptions = [
        Assumption(
            name="actual_capex_m_eur",
            value=body.actual_capex_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="remaining_capex_m_eur",
            value=body.remaining_capex_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="incremental_capex_m_eur",
            value=body.incremental_capex_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
    ]
    if body.approved_capex_m_eur is not None:
        assumptions.append(
            Assumption(
                name="approved_capex_m_eur",
                value=body.approved_capex_m_eur,
                unit="EUR m",
                source=SOURCE_REQUEST,
            )
        )

    return CapexExposureResponse(
        model_version=str(raw["engine_version"]),
        approved_capex_m_eur=raw["approved_capex_m_eur"],
        actual_capex_m_eur=raw["actual_capex_m_eur"],
        remaining_capex_m_eur=raw["remaining_capex_m_eur"],
        baseline_forecast_capex_m_eur=raw["baseline_forecast_capex_m_eur"],
        incremental_capex_m_eur=raw["incremental_capex_m_eur"],
        scenario_forecast_capex_m_eur=raw["scenario_forecast_capex_m_eur"],
        future_capex_m_eur=raw["future_capex_m_eur"],
        existing_budget_variance_m_eur=raw["existing_budget_variance_m_eur"],
        scenario_budget_variance_m_eur=raw["scenario_budget_variance_m_eur"],
        scenario_budget_variance_pct=raw["scenario_budget_variance_pct"],
        risk_impact_pct_of_budget=raw["risk_impact_pct_of_budget"],
        assumptions=assumptions,
    )


# ---------------------------------------------------------------------------
# 3. Electricity system impact & deferred benefits (impact-v1)
# ---------------------------------------------------------------------------


class SystemRunInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hours: float = Field(ge=1.0)
    system_cost_meur: float
    shed_mwh: float = Field(ge=0.0)


class SystemImpactRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baseline: SystemRunInput
    scenario: SystemRunInput
    model_penalty_eur_mwh: float = Field(ge=0.0)
    voll_eur_mwh: float | None = Field(default=None, ge=0.0)


class SystemImpactResponse(EngineResponse):
    model_version: str
    simulation_hours: float
    baseline_system_cost_m_eur: float
    scenario_system_cost_m_eur: float
    incremental_model_cost_m_eur: float
    incremental_unserved_energy_mwh: float
    embedded_penalty_m_eur: float
    incremental_non_shedding_cost_m_eur: float
    incremental_societal_loss_m_eur: float | None
    adjusted_economic_cost_m_eur: float | None
    voll_eur_mwh: float | None
    model_penalty_eur_mwh: float
    perspective: str


@router.post(
    "/system-impact",
    operation_id="calculateSystemImpact",
    response_model=SystemImpactResponse,
)
async def post_system_impact(body: SystemImpactRequest) -> SystemImpactResponse:
    try:
        raw = calculate_system_impact(
            body.baseline.model_dump(),
            body.scenario.model_dump(),
            body.model_penalty_eur_mwh,
            body.voll_eur_mwh,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    assumptions = [
        Assumption(
            name="simulation_hours",
            value=body.baseline.hours,
            unit="h",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="model_penalty_eur_mwh",
            value=body.model_penalty_eur_mwh,
            unit="EUR/MWh",
            source=SOURCE_REQUEST,
        ),
    ]
    if body.voll_eur_mwh is not None:
        assumptions.append(
            Assumption(
                name="voll_eur_mwh",
                value=body.voll_eur_mwh,
                unit="EUR/MWh",
                source=SOURCE_REQUEST,
            )
        )
    return SystemImpactResponse(**raw, assumptions=assumptions)


class DeferredBenefitsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    annual_benefit_m_eur: float = Field(ge=0.0)
    lifetime_years: int = Field(ge=1, le=150)
    delay_months: float = Field(ge=0.0)
    discount_rate_pct: float = Field(gt=-100.0)
    planned_commissioning_years: float = Field(default=0.0, ge=0.0)


class DeferredBenefitsResponse(EngineResponse):
    model_version: str
    annual_benefit_m_eur: float
    delay_months: float
    baseline_benefits_pv_m_eur: float
    delayed_benefits_pv_m_eur: float
    deferred_benefit_cost_m_eur: float
    discount_rate_pct: float
    perspective: str
    assumption: str


@router.post(
    "/deferred-benefits",
    operation_id="calculateDeferredBenefits",
    response_model=DeferredBenefitsResponse,
)
async def post_deferred_benefits(body: DeferredBenefitsRequest) -> DeferredBenefitsResponse:
    try:
        raw = calculate_deferred_benefits(
            body.annual_benefit_m_eur,
            body.lifetime_years,
            body.delay_months,
            body.discount_rate_pct,
            body.planned_commissioning_years,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    assumptions = [
        Assumption(
            name="annual_benefit_m_eur",
            value=body.annual_benefit_m_eur,
            unit="EUR m/year",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="lifetime_years",
            value=body.lifetime_years,
            unit="years",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="delay_months",
            value=body.delay_months,
            unit="months",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="discount_rate_pct", value=body.discount_rate_pct, unit="%", source=SOURCE_REQUEST
        ),
    ]
    return DeferredBenefitsResponse(**raw, assumptions=assumptions)


# ---------------------------------------------------------------------------
# 4. Funding & interest exposure (financing-v1)
# ---------------------------------------------------------------------------


class FundingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    additional_expenditure_m_eur: float = Field(ge=0.0)
    debt_funding_pct: float = Field(ge=0.0, le=100.0)


class FundingResponse(EngineResponse):
    model_version: str
    additional_expenditure_m_eur: float
    debt_funding_pct: float
    additional_debt_m_eur: float
    additional_non_debt_funding_m_eur: float


@router.post(
    "/funding",
    operation_id="calculateFundingRequirements",
    response_model=FundingResponse,
)
async def post_funding(body: FundingRequest) -> FundingResponse:
    try:
        raw = calculate_funding_requirements(
            body.additional_expenditure_m_eur, body.debt_funding_pct
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    return FundingResponse(
        **raw,
        assumptions=[
            Assumption(
                name="additional_expenditure_m_eur",
                value=body.additional_expenditure_m_eur,
                unit="EUR m",
                source=SOURCE_REQUEST,
            ),
            Assumption(
                name="debt_funding_pct",
                value=body.debt_funding_pct,
                unit="%",
                source=SOURCE_REQUEST,
            ),
        ],
    )


class InterestExposureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    existing_fixed_debt_m_eur: float = Field(ge=0.0)
    existing_fixed_rate_pct: float
    existing_floating_debt_m_eur: float = Field(ge=0.0)
    baseline_floating_rate_pct: float
    scenario_floating_rate_pct: float
    baseline_new_debt_m_eur: float = Field(ge=0.0)
    baseline_new_rate_pct: float
    scenario_new_debt_m_eur: float = Field(ge=0.0)
    scenario_new_rate_pct: float
    exposure_months: float = Field(default=12.0, ge=0.0)


class InterestExposureResponse(EngineResponse):
    model_version: str
    exposure_months: float
    fixed_debt_interest_m_eur: float
    baseline: dict[str, float]
    scenario: dict[str, float]
    additional_debt_m_eur: float
    incremental_interest_m_eur: float
    interest_cost_drivers: dict[str, float]
    perspective: str
    assumption: str


@router.post(
    "/interest-exposure",
    operation_id="calculateInterestExposure",
    response_model=InterestExposureResponse,
)
async def post_interest_exposure(body: InterestExposureRequest) -> InterestExposureResponse:
    try:
        raw = calculate_interest_exposure(**body.model_dump())
    except ValueError as exc:
        raise _validation_error(exc) from exc

    return InterestExposureResponse(
        **raw,
        assumptions=[
            Assumption(
                name="exposure_months",
                value=body.exposure_months,
                unit="months",
                source=SOURCE_REQUEST
                if "exposure_months" in body.model_fields_set
                else ILLUSTRATIVE_SCREENING_DEFAULT,
            ),
            Assumption(
                name="scenario_new_debt_m_eur",
                value=body.scenario_new_debt_m_eur,
                unit="EUR m",
                source=SOURCE_REQUEST,
            ),
            Assumption(
                name="scenario_new_rate_pct",
                value=body.scenario_new_rate_pct,
                unit="%",
                source=SOURCE_REQUEST,
            ),
        ],
    )


# ---------------------------------------------------------------------------
# 5. Risk exposure & mitigation decisions (risk-v1)
# ---------------------------------------------------------------------------


class RiskScenarioInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    loss_m_eur: float
    probability_pct: float | None = Field(default=None, ge=0.0, le=100.0)


class RiskExposureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenarios: list[RiskScenarioInput] = Field(min_length=1)
    loss_basis: str = Field(min_length=1)


class RiskExposureResponse(EngineResponse):
    model_version: str
    loss_basis: str
    scenario_count: int
    minimum_loss_m_eur: float
    maximum_loss_m_eur: float
    exposure_range_m_eur: float
    expected_loss_m_eur: float | None
    probability_total_pct: float | None
    probability_weighted: bool
    scenarios: list[dict[str, Any]]
    assumption: str


@router.post(
    "/risk-exposure",
    operation_id="calculateRiskExposure",
    response_model=RiskExposureResponse,
)
async def post_risk_exposure(body: RiskExposureRequest) -> RiskExposureResponse:
    try:
        raw = calculate_risk_exposure(
            [item.model_dump() for item in body.scenarios],
            body.loss_basis,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    return RiskExposureResponse(
        **raw,
        assumptions=[
            Assumption(name="loss_basis", value=body.loss_basis, source=SOURCE_REQUEST),
            Assumption(name="scenario_count", value=len(body.scenarios), source=SOURCE_REQUEST),
        ],
    )


class MitigationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unmitigated_loss_m_eur: float = Field(ge=0.0)
    residual_loss_m_eur: float = Field(ge=0.0)
    mitigation_cost_m_eur: float = Field(ge=0.0)
    loss_basis: str = Field(min_length=1)
    probability_pct: float | None = Field(default=None, ge=0.0, le=100.0)


class MitigationResponse(EngineResponse):
    model_version: str
    loss_basis: str
    unmitigated_loss_m_eur: float
    residual_loss_m_eur: float
    mitigation_cost_m_eur: float
    conditional_avoided_loss_m_eur: float
    conditional_net_benefit_m_eur: float
    conditional_benefit_cost_ratio: float | None
    break_even_probability_pct: float | None
    probability_pct: float | None
    expected_loss_without_mitigation_m_eur: float | None
    expected_cost_with_mitigation_m_eur: float | None
    expected_net_benefit_m_eur: float | None
    financially_justified_on_expected_value: bool | None
    assumption: str


@router.post(
    "/mitigation",
    operation_id="compareMitigation",
    response_model=MitigationResponse,
)
async def post_mitigation(body: MitigationRequest) -> MitigationResponse:
    try:
        raw = compare_mitigation(
            body.unmitigated_loss_m_eur,
            body.residual_loss_m_eur,
            body.mitigation_cost_m_eur,
            body.loss_basis,
            body.probability_pct,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc

    assumptions = [
        Assumption(name="loss_basis", value=body.loss_basis, source=SOURCE_REQUEST),
        Assumption(
            name="unmitigated_loss_m_eur",
            value=body.unmitigated_loss_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="residual_loss_m_eur",
            value=body.residual_loss_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="mitigation_cost_m_eur",
            value=body.mitigation_cost_m_eur,
            unit="EUR m",
            source=SOURCE_REQUEST,
        ),
    ]
    if body.probability_pct is not None:
        assumptions.append(
            Assumption(
                name="probability_pct", value=body.probability_pct, unit="%", source=SOURCE_REQUEST
            )
        )
    return MitigationResponse(**raw, assumptions=assumptions)
