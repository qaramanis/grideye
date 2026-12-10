"""Deterministic project finance and investment valuation (`finance-v4`).

Unlevered, pre-tax, nominal cash flows in EUR million. Both `full_project` and
`forward_looking` perspectives are supported. Annual reporting is retained for
presentation, while valuation discounts exact fractional-year timings.
All escalation assumptions are caller-supplied, never retrieved inside this module.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import math
from collections.abc import Mapping, Sequence
from typing import Any

VALUATION_MODEL_VERSION = "finance-v4"
EXCLUSIONS: tuple[str, ...] = (
    "taxes",
    "debt / financing structure",
    "terminal value",
    "regulatory true-ups and allowed-revenue mechanics",
    "price escalation not explicitly supplied",
    "system-wide economic costs and benefits",
)


def validate_finite_results(value: object) -> None:
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("Calculation produced a non-finite result. Check input scale and horizon.")
    if isinstance(value, Mapping):
        for item in value.values():
            validate_finite_results(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            validate_finite_results(item)


def _number(value: object, name: str, minimum: float | None = None) -> float:
    """Validate and convert a scalar input to a finite float."""
    if isinstance(value, bool) or value is None:
        raise ValueError(f"{name} must be a finite number.")
    if not isinstance(value, (int, float, str)):
        raise ValueError(f"{name} must be a finite number.")
    try:
        numeric = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"{name} must be a finite number.") from exc
    if not math.isfinite(numeric):
        raise ValueError(f"{name} must be finite. Check input scale and horizon.")
    if minimum is not None and numeric < minimum:
        raise ValueError(f"Invalid {name}; minimum is {minimum}.")
    return numeric


def _get(
    assumptions: Mapping[str, Any],
    name: str,
    default: float | int | None = None,
    minimum: float | None = None,
) -> float:
    return _number(assumptions.get(name, default), name, minimum)


def _years(
    assumptions: Mapping[str, Any],
    name: str,
    default: int | None = None,
    minimum: int = 0,
) -> int:
    value = _get(assumptions, name, default, float(minimum))
    # Guard against accidentally entering months as years.
    if not value.is_integer() or value > 150:
        raise ValueError(f"{name} must be a whole number of years, at most 150.")
    return int(value)


def _rate_pct(value: object, name: str) -> float:
    rate = _number(value, name)
    if rate <= -100:
        raise ValueError(f"{name} must be greater than -100%.")
    return rate


def escalate_amount(amount: float, annual_rate_pct: float, years: float) -> float:
    """Compound a base-price amount over a specified number of years."""
    base = _number(amount, "amount", 0.0)
    rate = _rate_pct(annual_rate_pct, "annual_rate_pct") / 100.0
    duration = _number(years, "years", 0.0)
    return _number(base * (1.0 + rate) ** duration, "escalated amount", 0.0)


def _timed_inputs(
    flows: Sequence[float],
    times: Sequence[float] | None = None,
) -> tuple[list[float], list[float]]:
    values = [_number(v, "cash flow") for v in flows]
    dates = (
        [float(i) for i in range(len(values))]
        if times is None
        else [_number(t, "cash-flow time", 0.0) for t in times]
    )
    if len(dates) != len(values) or any(b <= a for a, b in itertools.pairwise(dates)):
        raise ValueError("Cash-flow times must be strictly increasing and match flows.")
    return values, dates


def npv(rate: float, flows: Sequence[float], times: Sequence[float] | None = None) -> float:
    """Discount net cash flows to `t = 0`; `rate` is decimal (0.06 = 6%)."""
    discount = _number(rate, "discount rate")
    if discount <= -1.0:
        raise ValueError("Discount rate must be greater than -100%.")
    values, dates = _timed_inputs(flows, times)
    try:
        discounted = math.fsum(
            cf / (1.0 + discount) ** t for cf, t in zip(values, dates, strict=True) if cf != 0.0
        )
    except ArithmeticError as exc:
        raise ValueError("NPV exceeds numerical range for this discount rate and horizon.") from exc
    return _number(discounted, "discounted cash-flow total")


def irr(
    flows: Sequence[float],
    lo: float = -0.99,
    hi: float = 1.0,
    iters: int = 200,
    times: Sequence[float] | None = None,
) -> float | None:
    """Annualised IRR via bisection; returns None for unsupported or ambiguous roots."""
    values, dates = _timed_inputs(flows, times)
    lo_val = _number(lo, "IRR lower bound")
    hi_val = _number(hi, "IRR upper bound")
    if (
        not -1.0 < lo_val < hi_val
        or not isinstance(iters, int)
        or isinstance(iters, bool)
        or iters < 1
    ):
        raise ValueError("Invalid IRR search interval or iteration count.")

    pairs = [(cf, t) for cf, t in zip(values, dates, strict=True) if cf != 0.0]
    if sum((a[0] < 0) != (b[0] < 0) for a, b in itertools.pairwise(pairs)) != 1:
        return None

    def objective(rate: float) -> float:
        # Scale NPV by a positive factor to avoid overflow near -100%.
        anchor = pairs[-1][1] if rate < 0 else pairs[0][1]
        return math.fsum(cf * (1.0 + rate) ** (anchor - t) for cf, t in pairs)

    f_lo, f_hi = objective(lo_val), objective(hi_val)
    if f_lo == 0.0:
        return lo_val
    if f_hi == 0.0:
        return hi_val
    if (f_lo < 0.0) == (f_hi < 0.0):
        return None
    for _ in range(iters):
        mid = (lo_val + hi_val) / 2.0
        f_mid = objective(mid)
        if f_mid == 0.0 or hi_val - lo_val < 1e-12:
            return mid
        if (f_lo < 0.0) != (f_mid < 0.0):
            hi_val = mid
        else:
            lo_val, f_lo = mid, f_mid
    return None


def payback_year(flows: Sequence[float], times: Sequence[float] | None = None) -> float | None:
    """First undiscounted recovery of invested cash with linear interpolation."""
    values, dates = _timed_inputs(flows, times)
    cum = 0.0
    for i, cf in enumerate(values):
        previous = cum
        cum += cf
        if previous < 0.0 <= cum and cf > 0.0 and i > 0:
            t0, t1 = dates[i - 1], dates[i]
            return round(t0 + (-previous / cf) * (t1 - t0), 2)
    return None


def calculate_capex_exposure(
    approved_capex_m_eur: float | None,
    actual_capex_m_eur: float,
    remaining_capex_m_eur: float,
    incremental_capex_m_eur: float,
) -> dict[str, Any]:
    """Assess project CAPEX before and after a conditional risk scenario."""
    inputs: dict[str, float] = {
        "actual_capex_m_eur": _number(actual_capex_m_eur, "actual_capex_m_eur", 0.0),
        "remaining_capex_m_eur": _number(remaining_capex_m_eur, "remaining_capex_m_eur", 0.0),
        "incremental_capex_m_eur": _number(incremental_capex_m_eur, "incremental_capex_m_eur"),
    }
    approved: float | None = None
    if approved_capex_m_eur is not None:
        approved = _number(approved_capex_m_eur, "approved_capex_m_eur")
        if approved <= 0.0:
            raise ValueError("Approved CAPEX must be positive when supplied.")

    actual = inputs["actual_capex_m_eur"]
    remaining = inputs["remaining_capex_m_eur"]
    incremental = inputs["incremental_capex_m_eur"]

    baseline = actual + remaining
    future = remaining + incremental
    if future < 0.0:
        raise ValueError("Scenario remaining CAPEX cannot be negative.")
    scenario = actual + future

    existing_variance = None if approved is None else baseline - approved
    scenario_variance = None if approved is None else scenario - approved

    return {
        "engine_version": VALUATION_MODEL_VERSION,
        "approved_capex_m_eur": approved,
        "actual_capex_m_eur": actual,
        "remaining_capex_m_eur": remaining,
        "baseline_forecast_capex_m_eur": baseline,
        "incremental_capex_m_eur": incremental,
        "scenario_forecast_capex_m_eur": scenario,
        "future_capex_m_eur": future,
        "existing_budget_variance_m_eur": existing_variance,
        "scenario_budget_variance_m_eur": scenario_variance,
        "scenario_budget_variance_pct": (
            None
            if approved is None or scenario_variance is None
            else scenario_variance / approved * 100.0
        ),
        "risk_impact_pct_of_budget": None if approved is None else incremental / approved * 100.0,
    }


def project_operating_amounts(
    baseline_m_eur_per_year: float,
    incremental_m_eur_per_year: float,
    lifetime_years: int,
    escalation_pct: float = 0.0,
    first_operating_time_years: float = 0.0,
    price_basis: str = "first_operating_year",
) -> dict[str, Any]:
    """Project annual revenue or OPEX over the operating lifetime."""
    baseline = _number(baseline_m_eur_per_year, "baseline annual amount", 0.0)
    change = _number(incremental_m_eur_per_year, "incremental annual amount")
    scenario = _number(baseline + change, "scenario annual amount", 0.0)
    life = _years({"life": lifetime_years}, "life", minimum=1)
    rate = _rate_pct(escalation_pct, "escalation_pct")
    start = _number(first_operating_time_years, "first operating time", 0.0)
    if price_basis not in ("first_operating_year", "valuation_date"):
        raise ValueError("Operating price basis must be first_operating_year or valuation_date.")
    offset = start if price_basis == "valuation_date" else 0.0
    amounts = [escalate_amount(scenario, rate, offset + y) for y in range(life)]
    return {
        "baseline_annual_m_eur": baseline,
        "incremental_annual_m_eur": change,
        "scenario_annual_m_eur": scenario,
        "annual_projection_m_eur": amounts,
        "total_nominal_m_eur": math.fsum(amounts),
        "escalation_pct": rate,
        "price_basis": price_basis,
    }


def _capital_schedule(assumptions: Mapping[str, Any]) -> dict[str, Any]:
    mode = str(assumptions.get("valuation_perspective", "full_project"))
    if mode == "full_project":
        actual = 0.0
        remaining = _get(assumptions, "capex_m_eur", minimum=0.0)
        build = _years(assumptions, "construction_years", 1, minimum=1)
    elif mode == "forward_looking":
        actual = _get(assumptions, "actual_capex_m_eur", minimum=0.0)
        remaining = _get(assumptions, "remaining_capex_m_eur", minimum=0.0)
        build = _years(assumptions, "remaining_construction_years", minimum=0)
    else:
        raise ValueError("Unknown valuation_perspective.")

    incremental = _get(assumptions, "incremental_capex_m_eur", 0.0)
    months = _get(assumptions, "delay_months", 0.0, 0.0)
    if months > 1200.0:
        raise ValueError("delay_months exceeds the prototype's supported horizon.")
    monthly = _get(assumptions, "delay_cost_m_eur_per_month", 0.0 if months == 0.0 else None, 0.0)
    capitalised = _get(assumptions, "capitalised_delay_cost_fraction", 1.0, 0.0)
    if capitalised > 1.0:
        raise ValueError("capitalised_delay_cost_fraction must be between 0 and 1.")

    approved_raw = assumptions.get("approved_capex_m_eur")
    approved = None if approved_raw is None else _number(approved_raw, "approved_capex_m_eur", 0.0)
    exposure = calculate_capex_exposure(approved, actual, remaining, incremental)
    planned = float(exposure["future_capex_m_eur"])

    escalation = _rate_pct(assumptions.get("capex_escalation_pct", 0.0), "capex_escalation_pct")
    basis = str(assumptions.get("capex_price_basis", "nominal"))
    if basis not in ("nominal", "valuation_date"):
        raise ValueError("capex_price_basis must be nominal or valuation_date.")
    if basis == "nominal" and escalation != 0.0:
        raise ValueError(
            "Set capex_price_basis to valuation_date only if CAPEX excludes future escalation."
        )

    deferred = _get(assumptions, "deferred_capex_fraction", 0.0, 0.0)
    if deferred > 1.0:
        raise ValueError("deferred_capex_fraction must be between 0 and 1.")

    years_delayed = months / 12.0
    payments: list[tuple[float, float]] = []
    for t in range(max(1, build)):
        amount = planned / max(1, build)
        for fraction, date in ((1.0 - deferred, float(t)), (deferred, t + years_delayed)):
            if fraction:
                payments.append((date, escalate_amount(amount * fraction, escalation, date)))

    delay_payments: list[tuple[float, float]] = []
    elapsed = 0.0
    while elapsed < months:
        duration = min(1.0, months - elapsed)
        elapsed += duration
        date = build + elapsed / 12.0
        delay_payments.append((date, duration * monthly))

    capex_payments = payments + [(t, c * capitalised) for t, c in delay_payments]
    expensed_delay = [(t, c * (1.0 - capitalised)) for t, c in delay_payments]
    future_nominal = math.fsum(c for _, c in capex_payments)

    return {
        "mode": mode,
        "build": build,
        "months": months,
        "capex_payments": capex_payments,
        "expensed_delay": expensed_delay,
        "actual": actual,
        "future_nominal": future_nominal,
        "total_nominal": actual + future_nominal,
        "delay_cost_total": math.fsum(c for _, c in delay_payments),
        "capex_exposure_before_escalation_and_delay": exposure,
        "price_basis": basis,
    }


def cash_flow_schedule(assumptions: Mapping[str, Any]) -> dict[str, Any]:
    """Build exact fractional-year cash-flow schedule from scenario assumptions."""
    capital = _capital_schedule(assumptions)
    life = _years(assumptions, "lifetime_years", 25, minimum=1)
    start = max(1, int(capital["build"])) + float(capital["months"]) / 12.0
    basis = str(assumptions.get("operating_price_basis", "first_operating_year"))

    revenue = project_operating_amounts(
        _get(assumptions, "annual_revenue_m_eur", minimum=0.0),
        _get(assumptions, "incremental_revenue_m_eur_per_year", 0.0),
        life,
        float(assumptions.get("revenue_escalation_pct", 0.0)),
        start,
        basis,
    )
    opex = project_operating_amounts(
        _get(assumptions, "opex_m_eur_per_year", minimum=0.0),
        _get(assumptions, "incremental_opex_m_eur_per_year", 0.0),
        life,
        float(assumptions.get("opex_escalation_pct", 0.0)),
        start,
        basis,
    )

    events: dict[float, float] = {0.0: 0.0}

    def add(t: float, cf: float) -> None:
        key = round(t, 12)
        events[key] = events.get(key, 0.0) + cf

    for t, cost in capital["capex_payments"] + capital["expensed_delay"]:
        add(float(t), -float(cost))
    for y, (rev, cost) in enumerate(
        zip(revenue["annual_projection_m_eur"], opex["annual_projection_m_eur"], strict=True)
    ):
        add(start + y, float(rev) - float(cost))

    times = sorted(events)
    flows = [events[t] for t in times]
    return {
        "times_years": times,
        "flows_m_eur": flows,
        "capital": capital,
        "revenue": revenue,
        "opex": opex,
    }


def _annual_reporting(schedule: Mapping[str, Any]) -> list[float]:
    buckets = [0.0] * (math.ceil(schedule["times_years"][-1]) + 1)
    for t, cf in zip(schedule["times_years"], schedule["flows_m_eur"], strict=True):
        buckets[math.ceil(t)] += float(cf)
    return buckets


def cash_flows(assumptions: Mapping[str, Any]) -> list[float]:
    """Annual reporting totals (presentation buckets, not exact valuation timing)."""
    return _annual_reporting(cash_flow_schedule(assumptions))


def _baseline(assumptions: Mapping[str, Any]) -> dict[str, Any]:
    scenario_only = (
        "delay_months",
        "delay_cost_m_eur_per_month",
        "incremental_capex_m_eur",
        "incremental_opex_m_eur_per_year",
        "incremental_revenue_m_eur_per_year",
        "deferred_capex_fraction",
    )
    return {k: v for k, v in assumptions.items() if k not in scenario_only}


def _discount(assumptions: Mapping[str, Any]) -> float:
    return _rate_pct(assumptions.get("discount_rate_pct", 7.0), "discount_rate_pct") / 100.0


def _metrics(schedule: Mapping[str, Any], rate: float) -> dict[str, Any]:
    flows: list[float] = schedule["flows_m_eur"]
    times: list[float] = schedule["times_years"]
    computed_irr = irr(flows, times=times)
    return {
        "npv_m_eur": npv(rate, flows, times),
        "irr_pct": None if computed_irr is None else computed_irr * 100.0,
        "payback_years": payback_year(flows, times),
    }


def _display_metrics(metrics: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "npv_m_eur": round(float(metrics["npv_m_eur"]), 1),
        "irr_pct": None if metrics["irr_pct"] is None else round(float(metrics["irr_pct"]), 2),
        "payback_years": metrics["payback_years"],
    }


def sensitivity_defaults(
    assumptions: Mapping[str, Any],
    deltas: Sequence[float] = (-0.2, -0.1, 0.1, 0.2),
    *,
    include_zero: bool = False,
) -> list[tuple[str, str, Sequence[float]]]:
    """The finance-v4 one-at-a-time parameters and default perturbations."""
    capex_key = (
        "remaining_capex_m_eur"
        if assumptions.get("valuation_perspective") == "forward_looking"
        else "capex_m_eur"
    )
    defaults: list[tuple[str, str, Sequence[float]]] = [
        (var, "relative_pct", deltas)
        for var in (
            capex_key,
            "annual_revenue_m_eur",
            "opex_m_eur_per_year",
            "delay_months",
            "delay_cost_m_eur_per_month",
        )
        if assumptions.get(var) or (include_zero and var in assumptions)
    ]
    for var in (
        "discount_rate_pct",
        "capex_escalation_pct",
        "opex_escalation_pct",
        "revenue_escalation_pct",
    ):
        if (
            var == "capex_escalation_pct"
            and assumptions.get("capex_price_basis") != "valuation_date"
        ):
            continue
        defaults.append((var, "percentage_points", (-1.0, 1.0)))
    return defaults


def _schedule_npv(schedule: Mapping[str, Any], rate: float) -> float:
    return npv(rate, schedule["flows_m_eur"], schedule["times_years"])


def sensitivity_npv(assumptions: Mapping[str, Any]) -> float:
    """Revalue a scenario without recalculating returns or its own sensitivity sweep."""
    return _schedule_npv(cash_flow_schedule(assumptions), _discount(assumptions))


def sensitivity_valuation(assumptions: Mapping[str, Any]) -> tuple[float, float, float]:
    """Unrounded scenario NPV, loss against its on-schedule case, and nominal extra cash."""
    scenario = cash_flow_schedule(assumptions)
    baseline = cash_flow_schedule(_baseline(assumptions))
    rate = _discount(assumptions)
    scenario_npv = _schedule_npv(scenario, rate)
    capital, base_capital = scenario["capital"], baseline["capital"]
    expenditure = (
        float(capital["future_nominal"])
        - float(base_capital["future_nominal"])
        + math.fsum(cost for _, cost in capital["expensed_delay"])
    )
    return scenario_npv, _schedule_npv(baseline, rate) - scenario_npv, expenditure


def sensitivity(
    assumptions: Mapping[str, Any],
    deltas: Sequence[float] = (-0.2, -0.1, 0.1, 0.2),
) -> list[dict[str, Any]]:
    """Legacy one-at-a-time response. Wave 2 exposes rejected points separately."""
    rows: list[dict[str, Any]] = []
    for var, mode, changes in sensitivity_defaults(assumptions, deltas):
        current = _get(assumptions, var, 7.0 if var == "discount_rate_pct" else 0.0)
        for change in changes:
            if mode == "relative_pct":
                adjusted = current * (1.0 + change)
                label = {"change_pct": round(change * 100.0, 8)}
            else:
                adjusted = current + change
                label = {"change_pct_points": change}
            modified = {**assumptions, var: adjusted}
            try:
                value = sensitivity_npv(modified)
            except (ValueError, OverflowError):
                continue
            rows.append({"variable": var, **label, "npv_m_eur": round(value, 1)})
    return rows


def evaluate_scenario_assumptions(assumptions: Mapping[str, Any]) -> dict[str, Any]:
    """Evaluate baseline vs risk scenario with budget variance, timing, and sensitivity."""
    result, _ = _evaluate_with_unrounded_delta(assumptions)
    return result


def _evaluate_with_unrounded_delta(
    assumptions: Mapping[str, Any],
) -> tuple[dict[str, Any], float]:
    rate = _discount(assumptions)
    schedule = cash_flow_schedule(assumptions)
    base = cash_flow_schedule(_baseline(assumptions))
    actual_metrics = _metrics(schedule, rate)
    base_metrics = _metrics(base, rate)
    delta = _number(
        float(actual_metrics["npv_m_eur"]) - float(base_metrics["npv_m_eur"]),
        "scenario NPV change",
    )
    capital = schedule["capital"]
    base_capital = base["capital"]

    approved = capital["capex_exposure_before_escalation_and_delay"]["approved_capex_m_eur"]
    baseline_total = float(base_capital["total_nominal"])
    scenario_total = float(capital["total_nominal"])

    budget_report = {
        "approved_capex_m_eur": approved,
        "baseline_total_capex_m_eur": baseline_total,
        "scenario_total_capex_m_eur": scenario_total,
        "incremental_risk_capex_m_eur": scenario_total - baseline_total,
        "baseline_budget_variance_m_eur": (
            None if approved is None else baseline_total - float(approved)
        ),
        "scenario_budget_variance_m_eur": (
            None if approved is None else scenario_total - float(approved)
        ),
        "scenario_budget_variance_pct": (
            None
            if approved is None
            else (scenario_total - float(approved)) / float(approved) * 100.0
        ),
        "capitalised_delay_m_eur": (
            float(capital["delay_cost_total"])
            - math.fsum(float(c) for _, c in capital["expensed_delay"])
        ),
        "comparison_basis": (
            "Nominal outturn; approved budget must use a comparable scope and price basis."
        ),
    }

    result = {
        "engine_version": VALUATION_MODEL_VERSION,
        "inputs_hash": hashlib.sha256(
            json.dumps(dict(assumptions), sort_keys=True, default=str).encode("utf-8")
        ).hexdigest(),
        **_display_metrics(actual_metrics),
        "total_capex_m_eur": round(scenario_total, 1),
        "baseline": _display_metrics(base_metrics),
        "delta_vs_baseline": {"npv_m_eur": round(delta, 1)},
        "cash_flows_m_eur": [round(f, 2) for f in _annual_reporting(schedule)],
        "cash_flow_schedule": {
            "times_years": schedule["times_years"],
            "flows_m_eur": schedule["flows_m_eur"],
        },
        "valuation_perspective": capital["mode"],
        "budget_exposure": budget_report,
        "baseline_cash_flows_m_eur": [round(f, 2) for f in _annual_reporting(base)],
        "capex_breakdown": {
            "actual_capex_m_eur": capital["actual"],
            "baseline_future_nominal_capex_m_eur": base_capital["future_nominal"],
            "scenario_future_nominal_capex_m_eur": capital["future_nominal"],
            "incremental_nominal_capex_m_eur": (
                float(capital["future_nominal"]) - float(base_capital["future_nominal"])
            ),
            "delay_expenditure_m_eur": capital["delay_cost_total"],
            "expensed_delay_m_eur": math.fsum(float(c) for _, c in capital["expensed_delay"]),
        },
        "operating_projection": {"revenue": schedule["revenue"], "opex": schedule["opex"]},
        "assumptions": {
            "discount_rate_pct": rate * 100.0,
            "discount_rate_source": (
                "provided" if "discount_rate_pct" in assumptions else "illustrative legacy default"
            ),
            "capex_price_basis": capital["price_basis"],
            "operating_price_basis": schedule["revenue"]["price_basis"],
            "timing": "fractional-year valuation; annual reporting totals",
            "delay_costs_capitalised_fraction": assumptions.get(
                "capitalised_delay_cost_fraction", 1.0
            ),
            "capex_escalation_pct": assumptions.get("capex_escalation_pct", 0.0),
            "opex_escalation_pct": assumptions.get("opex_escalation_pct", 0.0),
            "revenue_escalation_pct": assumptions.get("revenue_escalation_pct", 0.0),
        },
        "sensitivity": sensitivity(assumptions),
        "exclusions": list(EXCLUSIONS),
    }
    validate_finite_results(result)
    return result, delta
