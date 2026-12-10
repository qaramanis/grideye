"""Run a scenario spec on the engines and make its result (`scenario-engine-v2`).

Port of the reference project's `scenarios/engine.py` (`scenario-engine-v1`, TASKS.md T5.7).

The source of each output:
1. the DC load flow on the grid model (`dcflow-gridkit-v3`) for the types that it can express;
2. a stated merit-order rule for the price change of a price shock (`merit-order-rule-v1`);
3. the delay finance model (`delay-cost-v1`) for a project delay;
4. if no engine gives an output, its value is null and a note says why.

The costs come from `elia-cost-v2`. Each output has its unit, its definition and the engine
that made it.

Changes against the reference (this is why the version is v2):
* No zonal market model yet (TASKS.md T5.6): no curtailment, no CO2, and no "confirmed" or
  "precomputed" result. The price change exists only for a price shock, from the stated rule.
* A winter stress and a solar surplus use their own demand, wind and solar factors in the load
  flow. In the reference, three drafts with different factors gave the same load-flow result.
* A project delay gets the cost of the delay from `delay-cost-v1` (illustrative defaults).
* The engine reads no database: the caller sends the event, the stored load and the projects.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from engine.delay import ProjectKind
from engine.finance import FINANCE_MODEL_VERSION, FinanceCompareRequest, compare_finance
from engine.grid import dcflow
from engine.grid.network import network
from engine.models import (
    ILLUSTRATIVE_SCREENING_DEFAULT,
    SOURCE_REQUEST,
    Assumption,
    EngineResponse,
)
from engine.scenario import actions, costs
from engine.scenario.context import EventContext, GridContext, TrackedProject
from engine.scenario.spec import (
    SPEC_VERSION,
    TYPE_LABELS,
    ScenarioSpec,
    ScenarioType,
    spec_hash,
)

SCENARIO_ENGINE_VERSION = "scenario-engine-v2"
PRICE_RULE = "merit-order-rule-v1"
#: Zones of the price rule.
ZONES = ("BE", "DE", "NL", "FR")
#: Merit-order rule for a price shock: a gas plant sets the price in the hours that matter.
GAS_EF_T_MWH = 0.37
BASE_CO2_EUR_T = 75.0
BASE_GAS_MARGINAL_EUR_MWH = 85.0
#: Gas marginal cost without its CO2 part.
GAS_FUEL_EUR_MWH = BASE_GAS_MARGINAL_EUR_MWH - BASE_CO2_EUR_T * GAS_EF_T_MWH
PRICE_RULE_NOTE = (
    "Rule of thumb: it assumes that a gas plant sets the price in each hour. The real effect is "
    "smaller when nuclear or renewable plants set the price."
)
PRICE_PERIOD_NOTE = (
    "A price change stays, so its cost for Elia is for one year (grid-loss purchases). "
    "Redispatch at the new price is left out until the yearly redispatch volume of Elia has a "
    "source."
)

DEFINITIONS: dict[str, tuple[str, str]] = {
    "elia_cost_eur": (
        "EUR",
        "Operating cost for Elia from elia-cost-v2: redispatch + unserved energy at the value of "
        "lost load + grid-loss purchases, over the scenario duration (one year for a price "
        "shock). One-off capex (reinforcement, new connections) is shown next to it and is never "
        "added to it. Each item has its formula and its source.",
    ),
    "overloaded_lines": (
        "lines",
        "Lines above 100 % of their typical thermal rating in the scenario that were not "
        "overloaded in the baseline (DC load flow).",
    ),
    "unserved_mwh": ("MWh", "Demand that the modelled grid cannot supply over the duration."),
    "price_change_eur_mwh": (
        "EUR/MWh",
        "Change of the average day-ahead price of a zone against the base case, from the stated "
        "merit-order rule. Model output, not a forecast.",
    ),
    "tariff_eur_mwh": (
        "EUR/MWh",
        "Effect on the Belgian transmission tariffs: annuity of the one-off capex (reinforcement "
        "and new connections) / Belgian offtake of one year (elia-cost-v2).",
    ),
}


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NumberOutput(_Model):
    value: float | None
    unit: str
    definition: str
    engine: str | None = Field(description="The engine that made the value. Null: no value.")


class EliaCostOutput(NumberOutput):
    breakdown: list[costs.CostItem]
    one_off_capex_eur: float | None
    period_hours: float


class OverloadedLine(_Model):
    id: int
    name: str
    kv: int | None
    loading_pct: float
    base_loading_pct: float
    coords: list[list[float]]


class OverloadedLinesOutput(_Model):
    value: list[OverloadedLine] | None
    unit: str
    definition: str
    engine: str | None


class PriceChangeOutput(_Model):
    value: dict[str, float] | None = Field(description="Zone -> change in EUR/MWh.")
    unit: str
    definition: str
    engine: str | None
    formula: str | None


class ScenarioOutputs(_Model):
    elia_cost_eur: EliaCostOutput
    overloaded_lines: OverloadedLinesOutput
    unserved_mwh: NumberOutput
    price_change_eur_mwh: PriceChangeOutput
    tariff_eur_mwh: NumberOutput


class SiteResult(_Model):
    """One new load with the substation of the model that it connects to."""

    name: str
    country: str
    mw: float
    drawn_mw: float
    substation: str
    kv: int
    lat: float
    lon: float


class DelayFinance(_Model):
    """Cost of a project delay from `delay-cost-v1`, with illustrative defaults for the project
    budget. These are not budgets of Elia Group."""

    model_version: str = FINANCE_MODEL_VERSION
    origin: str = ILLUSTRATIVE_SCREENING_DEFAULT
    project_key: str
    project_name: str | None
    project_kind: ProjectKind
    delay_months: float
    baseline_npv_m_eur: float
    unmitigated_npv_m_eur: float
    mitigated_npv_m_eur: float
    npv_loss_m_eur: float
    capex_overrun_m_eur: float
    delay_carrying_m_eur: float
    mitigation_benefit_cost_ratio: float | None


class ScenarioRunRequest(_Model):
    """Input of POST /v1/scenario/run."""

    spec: ScenarioSpec
    event: EventContext | None = Field(
        default=None, description="The event that started the scenario, if any."
    )
    grid: GridContext = Field(default_factory=GridContext)
    projects: list[TrackedProject] = Field(default_factory=list, max_length=100)


class ScenarioRunResponse(EngineResponse):
    """Response of POST /v1/scenario/run (`scenario-engine-v2`)."""

    model_version: str = SCENARIO_ENGINE_VERSION
    spec_version: str = SPEC_VERSION
    type: ScenarioType
    type_label: str
    title: str
    spec: ScenarioSpec
    spec_hash: str
    engines: list[str]
    headline: str
    outputs: ScenarioOutputs
    sites: list[SiteResult]
    load_flow: dcflow.LoadFlowResult | None
    delay_finance: DelayFinance | None
    actions: actions.ScenarioActions
    notes: list[str]


def _flow_case(
    spec: ScenarioSpec, grid: GridContext
) -> tuple[dcflow.FlowCase | None, list[SiteResult]]:
    """The load-flow case of the types that the load flow can express."""
    live = {cc.upper(): mw for cc, mw in grid.live_load_mw.items()}
    if spec.type == "outage":
        p = spec.params
        return (
            dcflow.FlowCase(
                disruption=p.disruption,
                duration_hours=spec.duration_hours,
                conditions=spec.conditions,
                line_id=p.line_id,
                bus_id=p.bus_id,
                plant_name=p.plant_name,
                capacity_reduction_pct=(
                    p.capacity_reduction_pct if p.capacity_reduction_pct is not None else 50.0
                ),
                country=p.country,
                mw=p.mw,
                interconnector=p.interconnector,
                live_load_mw=live,
            ),
            [],
        )
    if spec.type == "large_load":
        net = network()
        loads: list[tuple[int, float]] = []
        sites: list[SiteResult] = []
        for site in spec.params.sites:
            b = net.nearest_bus(site.lat, site.lon, min_kv=220)
            if b is None:
                continue
            drawn = site.mw * spec.params.load_factor
            loads.append((b, drawn))
            sites.append(
                SiteResult(
                    name=site.name,
                    country=site.country,
                    mw=site.mw,
                    drawn_mw=round(drawn, 1),
                    substation=net.buses[b]["name"],
                    kv=net.buses[b]["kv"],
                    lat=site.lat,
                    lon=site.lon,
                )
            )
        return (
            dcflow.FlowCase(
                duration_hours=spec.duration_hours,
                conditions=spec.conditions,
                extra_loads=tuple(loads),
                live_load_mw=live,
            ),
            sites,
        )
    if spec.type == "winter_stress":
        return (
            dcflow.FlowCase(
                duration_hours=spec.duration_hours,
                lost_plant_names=tuple(spec.params.plants_out),
                demand_factor=spec.params.demand_factor,
                availability_factors={"Wind": spec.params.wind_factor},
                live_load_mw=live,
                season="winter",
            ),
            [],
        )
    if spec.type == "solar_surplus":
        return (
            dcflow.FlowCase(
                duration_hours=spec.duration_hours,
                conditions="high_solar",
                demand_factor=spec.params.demand_factor,
                availability_factors={"Solar": spec.params.solar_factor},
                live_load_mw=live,
            ),
            [],
        )
    return None, []


def _price_rule(spec: ScenarioSpec) -> tuple[dict[str, float], str] | None:
    """Price change of each zone and its formula, for a price shock with a CO2 or gas value."""
    if spec.type != "price_policy":
        return None
    p = spec.params
    change = 0.0
    parts: list[str] = []
    if p.co2_eur_t is not None:
        change += (p.co2_eur_t - BASE_CO2_EUR_T) * GAS_EF_T_MWH
        parts.append(f"({p.co2_eur_t:g} - {BASE_CO2_EUR_T:g}) EUR/t x {GAS_EF_T_MWH} t/MWh")
    if p.gas_price_factor is not None:
        change += (p.gas_price_factor - 1) * GAS_FUEL_EUR_MWH
        parts.append(f"({p.gas_price_factor:g} - 1) x {GAS_FUEL_EUR_MWH:.1f} EUR/MWh gas fuel cost")
    if not parts:
        return None
    return {zone: round(change, 1) for zone in ZONES}, " + ".join(parts)


def _delay_finance(
    spec: ScenarioSpec, projects: list[TrackedProject]
) -> tuple[DelayFinance | None, list[Assumption]]:
    if spec.type != "project_delay":
        return None, []
    project = next((p for p in projects if p.key == spec.params.project_key), None)
    kind: ProjectKind = project.kind if project is not None else "onshore_line"
    months = spec.params.delay_years * 12
    result = compare_finance(FinanceCompareRequest(project_kind=kind, delay_months=months))
    delta = result.delta_unmitigated_vs_baseline
    finance = DelayFinance(
        project_key=spec.params.project_key,
        project_name=project.name if project is not None else None,
        project_kind=kind,
        delay_months=months,
        baseline_npv_m_eur=result.baseline.npv_m_eur,
        unmitigated_npv_m_eur=result.unmitigated.npv_m_eur,
        mitigated_npv_m_eur=result.mitigated.npv_m_eur,
        npv_loss_m_eur=delta.npv_loss_m_eur,
        capex_overrun_m_eur=delta.capex_overrun_m_eur,
        delay_carrying_m_eur=delta.delay_carrying_m_eur,
        mitigation_benefit_cost_ratio=result.mitigation_analysis.benefit_cost_ratio,
    )
    return finance, result.assumptions


def _headline(
    spec: ScenarioSpec,
    lines: list[OverloadedLine] | None,
    cost: costs.CostResult,
    price: dict[str, float] | None,
    unserved: float | None,
    finance: DelayFinance | None,
) -> str:
    parts: list[str] = []
    if lines is not None:
        parts.append(f"{len(lines)} line{'s' if len(lines) != 1 else ''} newly overloaded")
    if cost.elia_cost_eur is not None:
        period = "a year" if cost.period_hours == 8760 else f"{spec.duration_hours:g} h"
        if abs(cost.elia_cost_eur) >= 50_000:
            parts.append(f"about EUR {cost.elia_cost_eur / 1e6:,.1f}m for Elia over {period}")
        else:
            parts.append("no measurable operating cost for Elia")
    if cost.one_off_capex_eur:
        parts.append(f"EUR {cost.one_off_capex_eur / 1e6:,.0f}m one-off grid capex")
    if price is not None and "BE" in price:
        parts.append(f"Belgian price {price['BE']:+.1f} EUR/MWh")
    if unserved:
        parts.append(f"{unserved:,.0f} MWh unserved")
    if finance is not None:
        parts.append(
            f"NPV loss of about EUR {finance.npv_loss_m_eur:,.0f}m with illustrative project "
            "defaults"
        )
    if not parts:
        return f"{TYPE_LABELS[spec.type]}: no engine gives a result for these inputs."
    return f"{spec.title}: {', '.join(parts)}."


def run(req: ScenarioRunRequest) -> ScenarioRunResponse:
    """The result of one spec. `ValueError` when the spec names an asset that is not in the
    grid model."""
    spec = req.spec
    engines: list[str] = []
    notes: list[str] = []
    assumptions: list[Assumption] = []

    case, sites = _flow_case(spec, req.grid)
    flow = dcflow.run(case) if case is not None else None
    if case is not None:
        engines.append(dcflow.DCFLOW_VERSION)
        assumptions += dcflow.assumptions(case)
    if spec.type in ("winter_stress", "solar_surplus"):
        notes.append(
            "This scenario type sets its own demand, wind and solar factors. The 'conditions' "
            "field is not used."
        )

    rule = _price_rule(spec)
    price = rule[0] if rule else None
    if rule:
        engines.append(PRICE_RULE)
        notes += [PRICE_RULE_NOTE, PRICE_PERIOD_NOTE]
        assumptions += [
            Assumption(
                name="gas_emission_factor",
                value=GAS_EF_T_MWH,
                unit="t CO2/MWh electricity",
                source=ILLUSTRATIVE_SCREENING_DEFAULT,
            ),
            Assumption(
                name="base_co2_price",
                value=BASE_CO2_EUR_T,
                unit="EUR/t",
                source=ILLUSTRATIVE_SCREENING_DEFAULT,
            ),
            Assumption(
                name="base_gas_marginal_cost",
                value=BASE_GAS_MARGINAL_EUR_MWH,
                unit="EUR/MWh",
                source=ILLUSTRATIVE_SCREENING_DEFAULT,
            ),
        ]

    period = 8760.0 if spec.type == "price_policy" else spec.duration_hours
    cost = costs.compute(
        flow,
        period,
        connections=len(sites),
        price_change_be=price["BE"] if price else None,
        be_average_load_mw=req.grid.be_average_load_mw,
    )
    engines.append(costs.COST_VERSION)
    notes += cost.notes
    assumptions += costs.assumptions(cost, req.grid.be_average_load_mw)

    finance, finance_assumptions = _delay_finance(spec, req.projects)
    if finance is not None:
        engines.append(FINANCE_MODEL_VERSION)
        assumptions += finance_assumptions
        notes.append(
            "The cost of the delay uses illustrative defaults for the budget, the revenue and "
            "the discount rate of the project kind. They are not budgets of Elia Group. The "
            "grid model does not contain planned lines, so the delay gives no load-flow result."
        )
    assumptions.append(
        Assumption(name="duration", value=spec.duration_hours, unit="h", source=SOURCE_REQUEST)
    )

    lines = (
        [
            OverloadedLine(
                id=r.id,
                name=r.name,
                kv=r.kv,
                loading_pct=r.risk_loading_pct,
                base_loading_pct=r.base_loading_pct,
                coords=r.coords,
            )
            for r in flow.new_overloads
        ]
        if flow is not None
        else None
    )
    unserved = flow.unserved_mwh if flow is not None else None

    def out(key: str, value: float | None, engine: str) -> NumberOutput:
        unit, definition = DEFINITIONS[key]
        return NumberOutput(
            value=value,
            unit=unit,
            definition=definition,
            engine=engine if value is not None else None,
        )

    outputs = ScenarioOutputs(
        elia_cost_eur=EliaCostOutput(
            **out("elia_cost_eur", cost.elia_cost_eur, costs.COST_VERSION).model_dump(),
            breakdown=cost.breakdown,
            one_off_capex_eur=cost.one_off_capex_eur,
            period_hours=cost.period_hours,
        ),
        overloaded_lines=OverloadedLinesOutput(
            value=lines,
            unit=DEFINITIONS["overloaded_lines"][0],
            definition=DEFINITIONS["overloaded_lines"][1],
            engine=dcflow.DCFLOW_VERSION if lines is not None else None,
        ),
        unserved_mwh=out("unserved_mwh", unserved, dcflow.DCFLOW_VERSION),
        price_change_eur_mwh=PriceChangeOutput(
            value=price,
            unit=DEFINITIONS["price_change_eur_mwh"][0],
            definition=DEFINITIONS["price_change_eur_mwh"][1],
            engine=PRICE_RULE if price is not None else None,
            formula=rule[1] if rule else None,
        ),
        tariff_eur_mwh=out("tariff_eur_mwh", cost.tariff_eur_mwh, costs.COST_VERSION),
    )
    recommended = actions.recommend(
        spec,
        actions.ActionInputs(
            breakdown=cost.breakdown,
            overloads=[
                actions.OverloadName(name=r.name, kv=r.kv, loading_pct=r.loading_pct)
                for r in lines or []
            ],
            unserved_mwh=unserved or 0.0,
            trip=flow.generation_trip if flow is not None else None,
        ),
        req.event,
    )
    engines.append(actions.ACTIONS_VERSION)
    return ScenarioRunResponse(
        assumptions=assumptions,
        type=spec.type,
        type_label=TYPE_LABELS[spec.type],
        title=spec.title,
        spec=spec,
        spec_hash=spec_hash(spec),
        engines=list(dict.fromkeys(engines)),
        headline=_headline(spec, lines, cost, price, unserved, finance),
        outputs=outputs,
        sites=sites,
        load_flow=flow,
        delay_finance=finance,
        actions=recommended,
        notes=notes,
    )
