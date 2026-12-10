"""Deterministic sensitivity projections for the Cost of Disruption response."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Final, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from engine.financial_analysis.financing import calculate_interest_exposure
from engine.financial_analysis.risk import compare_mitigation
from engine.financial_analysis.valuation import (
    sensitivity_defaults,
    sensitivity_npv,
    sensitivity_valuation,
)
from engine.models import Assumption, reject_boolean_input

SENSITIVITY_VERSION: Final = "disruption-sensitivity-v1"
_SensitivityNumber = Annotated[float, BeforeValidator(reject_boolean_input)]
Origin = Literal["user_input", "project", "mock", "reference", "scenario", "derived", "default"]
Mode = Literal["relative_pct", "percentage_points", "value"]
MatrixMetric = Literal["npv_m_eur", "npv_loss_m_eur", "additional_expenditure_m_eur"]
DEFAULT_MATRIX_METRICS: tuple[MatrixMetric, ...] = (
    "npv_m_eur",
    "npv_loss_m_eur",
    "additional_expenditure_m_eur",
)
PointMetric = Literal[
    "npv_m_eur",
    "incremental_interest_m_eur",
    "conditional_net_benefit_m_eur",
    "belgian_reliability_cost_m_eur",
]
ValidationStatus = Literal["valid", "rejected", "unavailable"]

INTEREST_INPUTS = (
    "existing_fixed_debt_m_eur",
    "existing_fixed_rate_pct",
    "existing_floating_debt_m_eur",
    "baseline_floating_rate_pct",
    "scenario_floating_rate_pct",
    "baseline_new_debt_m_eur",
    "baseline_new_rate_pct",
    "scenario_new_debt_m_eur",
    "scenario_new_rate_pct",
    "exposure_months",
)


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class InputProvenance(Assumption):
    origin: Origin
    observation_period: str | None = None
    retrieved_at: str | None = None
    source_url: str | None = None
    limitation: str | None = None


class SensitivityRange(_Model):
    parameter: str = Field(min_length=1, max_length=80)
    mode: Mode
    changes: list[_SensitivityNumber] = Field(min_length=1, max_length=8)


class TwoWayOptions(_Model):
    delay_months: list[_SensitivityNumber] = Field(min_length=1, max_length=8)
    equipment_price_shock_pct: list[_SensitivityNumber] = Field(min_length=1, max_length=8)
    metrics: list[MatrixMetric] = Field(
        default_factory=lambda: list(DEFAULT_MATRIX_METRICS),
        min_length=1,
        max_length=3,
    )


class SensitivityOptions(_Model):
    # Omitted ranges request legacy defaults. An empty list requests no one-way points.
    parameters: list[SensitivityRange] | None = Field(default=None, max_length=16)
    two_way: TwoWayOptions | None = None


class AvailableParameter(_Model):
    parameter: str
    label: str
    unit: str
    original_value: float
    provenance: InputProvenance
    modes: list[Mode]
    metric: PointMetric


class SensitivityPointResult(_Model):
    parameter: str
    label: str
    unit: str | None
    original_value: float | None
    mode: Mode
    requested_change: float
    effective_value: float | None = None
    scenario_spec_hash: str
    provenance: InputProvenance | None
    status: ValidationStatus
    reason: str | None = None
    metric: PointMetric | None
    baseline_value_m_eur: float | None = None
    adjusted_value_m_eur: float | None = None
    change_m_eur: float | None = None
    baseline_npv_m_eur: float | None = None
    adjusted_npv_m_eur: float | None = None
    npv_change_m_eur: float | None = None
    absolute_npv_change_m_eur: float | None = None
    npv_change_pct: float | None = None


class TornadoEndpoint(_Model):
    assumption_value: float
    result_m_eur: float
    change_m_eur: float


class TornadoBar(_Model):
    parameter: str
    label: str
    unit: str
    metric: PointMetric
    rank: int
    original_value: float
    baseline_m_eur: float
    lower: TornadoEndpoint | None
    upper: TornadoEndpoint | None
    max_absolute_change_m_eur: float
    asymmetric: bool | None


class TwoWayCell(_Model):
    delay_months: float
    equipment_price_shock_pct: float
    status: ValidationStatus
    reason: str | None = None
    values_m_eur: dict[MatrixMetric, float | None]


class TwoWayResult(_Model):
    delay_months: list[float]
    equipment_price_shock_pct: list[float]
    metrics: list[MatrixMetric]
    provenance: list[InputProvenance]
    cells: list[TwoWayCell]


class EnhancedSensitivity(_Model):
    model_version: Literal["disruption-sensitivity-v1"] = SENSITIVITY_VERSION
    scenario_spec_hash: str
    status: Literal["complete", "partial", "unavailable"]
    available_parameters: list[AvailableParameter]
    points: list[SensitivityPointResult]
    tornado: list[TornadoBar]
    two_way: TwoWayResult | None
    limitations: list[str]


@dataclass(frozen=True)
class _Parameter:
    label: str
    unit: str
    metric: PointMetric = "npv_m_eur"


_PARAMETERS = {
    "capex_m_eur": _Parameter("Project CAPEX", "EUR million"),
    "remaining_capex_m_eur": _Parameter("Remaining CAPEX", "EUR million"),
    "annual_revenue_m_eur": _Parameter("Annual revenue", "EUR million/year"),
    "opex_m_eur_per_year": _Parameter("Annual OPEX", "EUR million/year"),
    "delay_months": _Parameter("Construction delay", "months"),
    "delay_cost_m_eur_per_month": _Parameter("Monthly carrying cost", "EUR million/month"),
    "equipment_price_shock_pct": _Parameter("Equipment price shock", "%"),
    "exposed_equipment_m_eur": _Parameter("Exposed equipment expenditure", "EUR million"),
    "discount_rate_pct": _Parameter("Discount rate", "%"),
    "capex_escalation_pct": _Parameter("CAPEX escalation", "%"),
    "opex_escalation_pct": _Parameter("OPEX escalation", "%"),
    "revenue_escalation_pct": _Parameter("Revenue escalation", "%"),
    "existing_fixed_rate_pct": _Parameter("Fixed debt rate", "%", "incremental_interest_m_eur"),
    "baseline_floating_rate_pct": _Parameter(
        "Baseline floating debt rate",
        "%",
        "incremental_interest_m_eur",
    ),
    "scenario_floating_rate_pct": _Parameter(
        "Scenario floating debt rate",
        "%",
        "incremental_interest_m_eur",
    ),
    "baseline_new_rate_pct": _Parameter(
        "Baseline new borrowing rate",
        "%",
        "incremental_interest_m_eur",
    ),
    "scenario_new_rate_pct": _Parameter(
        "Scenario new borrowing rate",
        "%",
        "incremental_interest_m_eur",
    ),
    "mitigation_cost_m_eur": _Parameter(
        "Mitigation expenditure (PV)",
        "EUR million",
        "conditional_net_benefit_m_eur",
    ),
    "grid_duration_hours": _Parameter(
        "Disruption duration",
        "hours",
        "belgian_reliability_cost_m_eur",
    ),
    "belgian_voll_eur_mwh": _Parameter(
        "Belgian value of lost load",
        "EUR/MWh",
        "belgian_reliability_cost_m_eur",
    ),
}


def equipment_capex_change(params: Mapping[str, Any], exposure: float, shock: float) -> float:
    """The scenario and sensitivity paths share the same equipment exposure rule."""
    capex = (
        "remaining_capex_m_eur"
        if params["valuation_perspective"] == "forward_looking"
        else "capex_m_eur"
    )
    if not 0 <= exposure <= params[capex]:
        raise ValueError("Exposed equipment expenditure must be within the applicable CAPEX base.")
    if shock < -100:
        raise ValueError("Equipment price shock cannot be below -100%.")
    return exposure * shock / 100


def belgian_reliability_cost_m_eur(unserved_mwh: float, voll_eur_mwh: float) -> float:
    return unserved_mwh * voll_eur_mwh / 1e6


@dataclass(frozen=True)
class _Driver:
    parameter: str
    assumption: InputProvenance
    value: float
    evaluate: Callable[[float], float]

    def modes(self) -> list[Mode]:
        modes: list[Mode] = ["relative_pct", "value"]
        if _PARAMETERS[self.parameter].unit == "%":
            modes.append("percentage_points")
        return modes

    def describe(self) -> AvailableParameter:
        meta = _PARAMETERS[self.parameter]
        return AvailableParameter(
            parameter=self.parameter,
            label=meta.label,
            unit=meta.unit,
            original_value=self.value,
            provenance=self.assumption,
            modes=self.modes(),
            metric=meta.metric,
        )


@dataclass(frozen=True)
class _Valuation:
    # These are the exact inputs used for the central case, before equipment uplift.
    inputs: Mapping[str, Any]
    provenance: Mapping[str, InputProvenance]

    def adjusted_inputs(self, changes: Mapping[str, float]) -> dict[str, Any]:
        params = dict(self.inputs)
        params.update({k: v for k, v in changes.items() if k in params})
        if not 0 <= params["delay_months"] <= 72:
            raise ValueError("Scenario Lab delay sensitivity supports 0 to 72 months.")
        exposure = changes.get("exposed_equipment_m_eur", self.number("exposed_equipment_m_eur"))
        shock = changes.get("equipment_price_shock_pct", self.number("equipment_price_shock_pct"))
        if shock is not None or exposure is not None:
            if exposure is None:
                raise ValueError("An equipment shock requires eligible exposed expenditure.")
            if shock is not None or "exposed_equipment_m_eur" in changes:
                params["incremental_capex_m_eur"] += equipment_capex_change(
                    params,
                    exposure,
                    shock or 0.0,
                )
            elif any(key in changes for key in ("remaining_capex_m_eur", "capex_m_eur")):
                equipment_capex_change(params, exposure, 0)
        return params

    def number(self, name: str) -> float | None:
        item = self.provenance.get(name)
        return float(item.value) if item is not None else None


@dataclass
class _Sweep:
    scenario_spec_hash: str
    provenance: dict[str, InputProvenance]
    drivers: dict[str, _Driver]
    baseline: dict[PointMetric, float]
    unavailable: dict[str, str]

    def register(
        self,
        name: str,
        evaluate: Callable[[float], float],
        *,
        original: float | None = None,
    ) -> None:
        source = self.provenance[name]
        self.drivers[name] = _Driver(
            name, source, float(source.value) if original is None else original, evaluate
        )

    def point(self, request: SensitivityRange, change: float) -> SensitivityPointResult:
        name = request.parameter
        meta = _PARAMETERS.get(name)
        driver = self.drivers.get(name)
        baseline = self.baseline.get(meta.metric) if meta else None
        source = self.provenance.get(name)
        result = SensitivityPointResult(
            parameter=name,
            label=meta.label if meta else name,
            unit=meta.unit if meta else None,
            original_value=float(source.value) if source is not None and meta else None,
            mode=request.mode,
            requested_change=change,
            scenario_spec_hash=self.scenario_spec_hash,
            provenance=source,
            status="unavailable",
            metric=meta.metric if meta else None,
            baseline_value_m_eur=baseline,
            baseline_npv_m_eur=baseline if meta and meta.metric == "npv_m_eur" else None,
        )
        if meta is None:
            result.status, result.reason = "rejected", "Unknown sensitivity parameter."
            return result
        if driver is None:
            result.reason = self.unavailable.get(
                name, "Parameter is unavailable for this scenario."
            )
            return result
        if baseline is None:
            result.reason = "The central financial metric is unavailable."
            return result
        if request.mode not in driver.modes():
            result.status, result.reason = (
                "rejected",
                "Percentage points require a percent-valued input.",
            )
            return result
        value = change
        if request.mode == "relative_pct":
            value = driver.value * (1 + change / 100)
        elif request.mode == "percentage_points":
            value = driver.value + change
        try:
            if not math.isfinite(value):
                raise ValueError("Adjusted value must be finite.")
            result.effective_value = value
            adjusted = driver.evaluate(value)
            delta = adjusted - baseline
            if not math.isfinite(adjusted) or not math.isfinite(delta):
                raise ValueError("Adjusted result must be finite.")
        except (ValueError, ArithmeticError) as error:
            result.status, result.reason = "rejected", str(error)
            return result
        result.status = "valid"
        result.adjusted_value_m_eur = adjusted
        result.change_m_eur = delta
        if meta.metric == "npv_m_eur":
            result.adjusted_npv_m_eur = adjusted
            result.npv_change_m_eur = delta
            result.absolute_npv_change_m_eur = abs(delta)
            if round(baseline, 1) > 0:
                percentage = delta / baseline * 100
                result.npv_change_pct = percentage if math.isfinite(percentage) else None
        return result


def _tornado(points: Sequence[SensitivityPointResult]) -> list[TornadoBar]:
    groups: dict[str, list[SensitivityPointResult]] = {}
    for point in points:
        if point.status == "valid":
            groups.setdefault(point.parameter, []).append(point)
    bars: list[TornadoBar] = []
    for accepted in groups.values():
        point = accepted[0]
        original, unit, metric, baseline = (
            point.original_value,
            point.unit,
            point.metric,
            point.baseline_value_m_eur,
        )
        if original is None or unit is None or metric is None or baseline is None:
            continue
        low = high = None
        for sample in accepted:
            assumption, value, change = (
                sample.effective_value,
                sample.adjusted_value_m_eur,
                sample.change_m_eur,
            )
            if assumption is None or value is None or change is None:
                continue
            end = TornadoEndpoint(
                assumption_value=assumption, result_m_eur=value, change_m_eur=change
            )
            if assumption < original and (low is None or assumption < low.assumption_value):
                low = end
            if assumption > original and (high is None or assumption > high.assumption_value):
                high = end
        if low is None and high is None:
            continue
        # Rank over all accepted levels as an interior response can exceed an endpoint.
        maximum = max(abs(p.change_m_eur or 0.0) for p in accepted)
        bars.append(
            TornadoBar(
                parameter=point.parameter,
                label=point.label,
                unit=unit,
                metric=metric,
                rank=0,
                original_value=original,
                baseline_m_eur=baseline,
                lower=low,
                upper=high,
                max_absolute_change_m_eur=maximum,
                asymmetric=(
                    not math.isclose(low.change_m_eur, -high.change_m_eur, abs_tol=1e-8)
                    if low is not None and high is not None
                    else None
                ),
            )
        )
    bars.sort(key=lambda bar: (bar.metric, -bar.max_absolute_change_m_eur, bar.parameter))
    ranks: dict[PointMetric, int] = {}
    for bar in bars:
        ranks[bar.metric] = bar.rank = ranks.get(bar.metric, 0) + 1
    return bars


def _valuation_drivers(sweep: _Sweep, model: _Valuation) -> list[SensitivityRange]:
    sweep.baseline["npv_m_eur"] = sensitivity_npv(model.adjusted_inputs({}))
    defaults = sensitivity_defaults(model.inputs, include_zero=True)
    available = {name for name, _, _ in defaults}
    if "exposed_equipment_m_eur" in model.provenance:
        available |= {"equipment_price_shock_pct", "exposed_equipment_m_eur"}
        sweep.provenance.setdefault(
            "equipment_price_shock_pct",
            InputProvenance(
                name="equipment_price_shock_pct",
                value=0.0,
                unit="%",
                origin="default",
                source="Central valuation has no equipment shock.",
            ),
        )
    for name in sorted(available):

        def evaluate(value: float, parameter: str = name) -> float:
            return sensitivity_npv(model.adjusted_inputs({parameter: value}))

        sweep.register(name, evaluate)
    sweep.unavailable["capex_escalation_pct"] = "CAPEX escalation requires valuation-date CAPEX."
    for name in ("capex_m_eur", "remaining_capex_m_eur"):
        sweep.unavailable[name] = "This CAPEX field is outside the selected valuation perspective."
    for name in ("equipment_price_shock_pct", "exposed_equipment_m_eur"):
        sweep.unavailable[name] = "Supply eligible exposed equipment expenditure first."
    ranges = []
    for name, mode, changes in defaults:
        if mode == "relative_pct":
            ranges.append(
                SensitivityRange(
                    parameter=name,
                    mode="relative_pct",
                    changes=[round(change * 100, 8) for change in changes],
                )
            )
        else:
            ranges.append(
                SensitivityRange(
                    parameter=name,
                    mode="percentage_points",
                    changes=list(changes),
                )
            )
    return ranges


def _interest_drivers(sweep: _Sweep) -> None:
    rates = {name: float(sweep.provenance[name].value) for name in INTEREST_INPUTS}
    baseline = calculate_interest_exposure(**rates)
    sweep.baseline["incremental_interest_m_eur"] = baseline["incremental_interest_m_eur"]
    for name in INTEREST_INPUTS:
        if not name.endswith("_rate_pct"):
            continue

        def evaluate(value: float, parameter: str = name) -> float:
            adjusted = {**rates, parameter: value}
            other = parameter.replace("baseline_", "scenario_", 1)
            # Preserve a specified shock when the counterpart rate was derived from it.
            if other != parameter and sweep.provenance[other].origin == "derived":
                adjusted[other] = rates[other] + (value - rates[parameter])
            return float(calculate_interest_exposure(**adjusted)["incremental_interest_m_eur"])

        sweep.register(name, evaluate)


def _mitigation_driver(sweep: _Sweep, central: Mapping[str, Any]) -> None:
    sweep.baseline["conditional_net_benefit_m_eur"] = central["conditional_net_benefit_m_eur"]

    def evaluate(value: float) -> float:
        result = compare_mitigation(
            central["unmitigated_loss_m_eur"],
            central["residual_loss_m_eur"],
            value,
            central["loss_basis"],
            central["probability_pct"],
        )
        return float(result["conditional_net_benefit_m_eur"])

    sweep.register("mitigation_cost_m_eur", evaluate)


def _reliability_drivers(sweep: _Sweep) -> list[SensitivityRange]:
    required = ("grid_duration_hours", "belgian_unserved_mwh", "belgian_voll_eur_mwh")
    if any(name not in sweep.provenance for name in required):
        return []
    hours, energy, voll = (float(sweep.provenance[name].value) for name in required)
    sweep.baseline["belgian_reliability_cost_m_eur"] = belgian_reliability_cost_m_eur(energy, voll)

    def duration(value: float) -> float:
        if not 0 < value <= 8760:
            raise ValueError("Duration must be greater than zero and at most 8,760 hours.")
        return belgian_reliability_cost_m_eur(energy * value / hours, voll)

    def benchmark(value: float) -> float:
        if value < 0:
            raise ValueError("Value of lost load cannot be negative.")
        return belgian_reliability_cost_m_eur(energy, value)

    sweep.register("grid_duration_hours", duration)
    sweep.register("belgian_voll_eur_mwh", benchmark)
    return [
        SensitivityRange(parameter=name, mode="relative_pct", changes=[-20, -10, 10, 20])
        for name in ("grid_duration_hours", "belgian_voll_eur_mwh")
    ]


def _matrix(sweep: _Sweep, model: _Valuation | None, opts: TwoWayOptions) -> TwoWayResult:
    cells: list[TwoWayCell] = []
    metrics = list(dict.fromkeys(opts.metrics))
    for months in opts.delay_months:
        for shock in opts.equipment_price_shock_pct:
            values: dict[MatrixMetric, float | None] = dict.fromkeys(metrics)
            cell = TwoWayCell(
                delay_months=months,
                equipment_price_shock_pct=shock,
                status="unavailable",
                values_m_eur=values,
            )
            if model is None or "exposed_equipment_m_eur" not in sweep.provenance:
                cell.reason = (
                    "Requires project valuation and eligible exposed equipment expenditure."
                )
            else:
                try:
                    computed = sensitivity_valuation(
                        model.adjusted_inputs(
                            {"delay_months": months, "equipment_price_shock_pct": shock}
                        )
                    )
                    if not all(math.isfinite(value) for value in computed):
                        raise ValueError("Adjusted result must be finite.")
                    all_values = dict(
                        zip(
                            ("npv_m_eur", "npv_loss_m_eur", "additional_expenditure_m_eur"),
                            computed,
                            strict=True,
                        )
                    )
                    cell.values_m_eur = {name: all_values[name] for name in metrics}
                    cell.status = "valid"
                except (ValueError, ArithmeticError) as error:
                    cell.status, cell.reason = "rejected", str(error)
            cells.append(cell)
    return TwoWayResult(
        delay_months=opts.delay_months,
        equipment_price_shock_pct=opts.equipment_price_shock_pct,
        metrics=metrics,
        cells=cells,
        provenance=[
            sweep.provenance[name]
            for name in (
                "delay_months",
                "equipment_price_shock_pct",
                "exposed_equipment_m_eur",
            )
            if name in sweep.provenance
        ],
    )


def build_sensitivity(
    scenario_spec_hash: str,
    options: SensitivityOptions,
    provenance: Mapping[str, InputProvenance],
    *,
    valuation_inputs: Mapping[str, Any] | None,
    interest_available: bool,
    mitigation: Mapping[str, Any] | None,
    is_project: bool,
) -> EnhancedSensitivity:
    sweep = _Sweep(scenario_spec_hash, dict(provenance), {}, {}, {})
    model = _Valuation(valuation_inputs, sweep.provenance) if valuation_inputs is not None else None
    limitations = [
        "NPV percentage change requires a positive central NPV at finance-v4 reporting precision.",
        "Tornado ranks are separate for each metric. Monetary results are in EUR million.",
    ]
    defaults: list[SensitivityRange] = []
    if model is not None:
        defaults = _valuation_drivers(sweep, model)
        limitations.append(
            "One-way NPV uses the central scenario as reference. Two-way NPV loss and expenditure "
            "use each cell's matching on-schedule counterfactual."
        )
    if interest_available:
        _interest_drivers(sweep)
        limitations.append(
            "Financing rate sensitivity measures incremental interest outside unlevered NPV."
        )
    elif is_project:
        for name, metadata in _PARAMETERS.items():
            if metadata.metric == "incremental_interest_m_eur":
                sweep.unavailable[name] = "Resolve financing inputs before varying interest rates."
    if mitigation is not None:
        _mitigation_driver(sweep, mitigation)
        limitations.append(
            "Mitigation sensitivity holds the supplied residual loss fixed and varies spend."
        )
    elif is_project:
        sweep.unavailable["mitigation_cost_m_eur"] = (
            "Mitigation sensitivity requires a comparable residual loss and present-value spend."
        )
    if not is_project:
        defaults = _reliability_drivers(sweep)
        limitations.append(
            "Operational sensitivity varies Belgian reliability screening only. Duration holds "
            "modelled unserved MW constant. Dispatch and operator costs stay outside this sweep."
        )
        if not defaults:
            limitations.append("No applicable Belgian shedding and VoLL pair is available.")
    elif model is None:
        limitations.append("Resolve project valuation inputs before running sensitivity.")
    ranges = options.parameters if options.parameters is not None else defaults
    points = [sweep.point(request, change) for request in ranges for change in request.changes]
    matrix = _matrix(sweep, model, options.two_way) if options.two_way is not None else None
    statuses = [point.status for point in points]
    if matrix is not None:
        statuses.extend(cell.status for cell in matrix.cells)
    status: Literal["complete", "partial", "unavailable"]
    if "valid" in statuses:
        status = "complete" if all(item == "valid" for item in statuses) else "partial"
    else:
        status = "complete" if not statuses and sweep.drivers else "unavailable"
    return EnhancedSensitivity(
        scenario_spec_hash=scenario_spec_hash,
        status=status,
        available_parameters=[driver.describe() for driver in sweep.drivers.values()],
        points=points,
        tornado=_tornado(points),
        two_way=matrix,
        limitations=limitations,
    )
