"""Baseline against risk case on the 220-380 kV grid model (`dcflow-gridkit-v2`).

Port of the reference project's `risk/simulate.py` (`dcflow-gridkit-v1`, TASKS.md T5.7). Two DC
load flows: one without and one with the disruption. It answers in about a second.

Changes against the reference (this is why the version is v2):
* The engine is stateless. The caller sends the live total load of a country in the request,
  if it has one. The reference read it from its database.
* No data-centre point loads: GRIDEYE has no data-centre layer yet.
* `demand_factor` and `availability_factors` let a stress case set its own demand and wind or
  solar output. In the reference, only the zonal market model used these factors.

Base case (the assumptions that each result shows):
* Generation: each reference plant (WRI, data to 2021) is at the nearest substation of the model
  in its country, within 60 km. It runs at a typical availability for its fuel, changed by the
  conditions.
* Demand: the load of each country balances its generation, so the base case has no cross-border
  schedules. Where the request gives a live total load, the generation of that country is scaled
  to it. `load-allocation-v1` divides the load over the substations.
* Network: all lines in service, with a typical rating for each voltage level.

Disruptions: a line out of service, a line with a reduced rating, a whole substation out of
service (each branch at it opens; its plants and its load are lost), a plant out (the other
plants of its country replace its output pro rata), or a trip of distributed generation in one
country (plants across the synchronous area replace it pro rata, as frequency reserves do).
Islanded buses are reported with the load that they carried. Results are model output for
screening, never Elia measurements.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict

from engine.grid import load_allocation
from engine.grid.network import (
    BASE_MVA,
    LIMITATIONS,
    LINE_TYPE_SOURCE,
    RATING_MVA,
    X_OHM_KM,
    BoolArray,
    BranchRef,
    FloatArray,
    dataset,
    network,
    station_buses,
)
from engine.grid.plants import PLANT_MAX_KM, PLANTS_SOURCE, Plant, attached_plants
from engine.models import ILLUSTRATIVE_SCREENING_DEFAULT, SOURCE_REQUEST, Assumption

DCFLOW_VERSION = "dcflow-gridkit-v2"

Conditions = Literal["normal", "low_wind", "high_wind", "high_solar", "high_demand", "low_demand"]
Disruption = Literal[
    "none", "line_outage", "line_derate", "substation_outage", "plant_outage", "generation_trip"
]

#: Typical share of the installed capacity that produces in an average hour (assumption).
AVAILABILITY: dict[str, float] = {
    "Nuclear": 0.85,
    "Coal": 0.45,
    "Gas": 0.40,
    "Oil": 0.05,
    "Hydro": 0.35,
    "Wind": 0.30,
    "Solar": 0.10,
    "Biomass": 0.60,
    "Waste": 0.60,
    "Cogeneration": 0.50,
    "Storage": 0.0,
    "Wave and Tidal": 0.20,
    "Other": 0.30,
}
DEFAULT_AVAILABILITY = 0.3
CONDITION_AVAILABILITY: dict[Conditions, dict[str, float]] = {
    "normal": {},
    "low_wind": {"Wind": 0.05},
    "high_wind": {"Wind": 0.70},
    "high_solar": {"Solar": 0.55},
    "high_demand": {},
    "low_demand": {},
}
CONDITION_DEMAND: dict[Conditions, float] = {
    "normal": 1.0,
    "low_wind": 1.0,
    "high_wind": 1.0,
    "high_solar": 1.0,
    "high_demand": 1.15,
    "low_demand": 0.8,
}
OVERLOAD_PCT = 100.0
#: Value of lost load, only where an official value exists (TASKS.md D4). Belgium: the VoLL of
#: the draft Royal Decree that Commission Decision (EU) 2022/639 assessed.
VOLL_EUR_MWH: dict[str, tuple[float, str, str]] = {
    "BE": (
        16033.0,
        "Belgian VoLL, Commission Decision (EU) 2022/639",
        "https://eur-lex.europa.eu/eli/dec/2022/639/oj",
    ),
}
#: Continental Europe sizes its frequency containment reserve for a 3,000 MW reference incident.
FCR_REFERENCE_MW = 3000.0
FCR_SOURCE = "ENTSO-E Continental Europe: reference incident for the frequency containment reserve"

FLOW_LIMITATIONS = [
    *LIMITATIONS,
    "The base case is a stylised average hour, not the actual dispatch of today. Some baseline "
    "overloads are artefacts: compare the baseline with the risk case, not absolute values.",
    "The plant list stops in 2021. It does not show later closures, for example the Belgian "
    "nuclear units that closed in 2022-2025.",
    "Steady state only: frequency dynamics, inertia, voltage and oscillations are not modelled.",
]
METHOD = (
    "Two DC load flows on the GridKit model: the baseline without the disruption and the risk "
    "case with it. Loading = |flow| / typical thermal rating. Model output for screening: real "
    "ratings, topology changes and remedial actions of the control room are not modelled."
)
VOLL_NOTE = (
    "Unserved energy x the official value of lost load (EUR/MWh) of its country, where one is "
    "published. A cost for society, not a forecast of the costs of Elia."
)


@dataclass(frozen=True)
class FlowCase:
    """Inputs of one baseline-against-risk run."""

    disruption: Disruption = "none"
    duration_hours: float = 24.0
    conditions: Conditions = "normal"
    line_id: int | None = None
    bus_id: int | None = None
    plant_name: str | None = None
    capacity_reduction_pct: float = 50.0
    country: str | None = None
    mw: float | None = None
    #: New loads of the risk case: (bus ID, MW).
    extra_loads: tuple[tuple[int, float], ...] = ()
    #: More plants out of service in the risk case (winter stress).
    lost_plant_names: tuple[str, ...] = ()
    #: When set, it replaces the demand factor of the conditions.
    demand_factor: float | None = None
    #: Fuel -> multiplier of its availability (after the conditions), with a maximum of 100 %.
    availability_factors: Mapping[str, float] = field(default_factory=dict)
    #: Country -> live total load in MW, when the caller has one.
    live_load_mw: Mapping[str, float] = field(default_factory=dict)


class LineFlow(BranchRef):
    """One line with its flow in the baseline and in the risk case."""

    coords: list[list[float]]
    base_mw: float
    risk_mw: float
    delta_mw: float
    base_loading_pct: float
    risk_loading_pct: float
    out_of_service: bool


class OpenBranch(BranchRef):
    coords: list[list[float]]


class DeratedLine(BranchRef):
    remaining_rating_pct: float


class LostSubstation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bus_id: int
    name: str
    kv: int
    lat: float
    lon: float


class CountryBalance(BaseModel):
    """Demand and generation of one country in the risk case."""

    model_config = ConfigDict(extra="forbid")

    country: str
    demand_mw: float
    load_source: Literal["live_total_from_request", "balanced_to_modelled_generation"]
    plants_running: int
    plants_lost: int


class GenerationTrip(BaseModel):
    model_config = ConfigDict(extra="forbid")

    country: str
    mw: float
    fcr_reference_mw: float
    exceeds_reference_incident: bool
    reason: str


class LostLoadValue(BaseModel):
    """Unserved energy of one country at its official value of lost load."""

    model_config = ConfigDict(extra="forbid")

    country: str
    unserved_mwh: float
    voll_eur_mwh: float
    eur: float
    source: str
    url: str


class LoadFlowResult(BaseModel):
    """Result of `dcflow-gridkit-v2`: the baseline against the risk case."""

    model_config = ConfigDict(extra="forbid")

    model_version: str = DCFLOW_VERSION
    duration_hours: float
    conditions: Conditions
    open_branches: list[OpenBranch]
    lost_plants: list[str]
    lost_substations: list[LostSubstation]
    derated_lines: list[DeratedLine]
    generation_trip: GenerationTrip | None
    baseline_overloaded_lines: int
    risk_overloaded_lines: int
    countries: list[CountryBalance]
    islanded_substations: int
    unserved_mw: float
    unserved_mwh: float
    value_of_lost_load: list[LostLoadValue]
    value_of_lost_load_note: str = VOLL_NOTE
    new_overloads: list[LineFlow]
    largest_flow_changes: list[LineFlow]
    flow_change_by_country_mw: dict[str, int]
    headline: str
    method: str = METHOD
    limitations: list[str]


def _modifiers(case: FlowCase) -> tuple[dict[str, float], float]:
    """Availability of each fuel and the demand factor of one case."""
    avail = AVAILABILITY | CONDITION_AVAILABILITY[case.conditions]
    for fuel, factor in case.availability_factors.items():
        avail[fuel] = min(1.0, avail.get(fuel, DEFAULT_AVAILABILITY) * factor)
    demand = (
        case.demand_factor if case.demand_factor is not None else CONDITION_DEMAND[case.conditions]
    )
    return avail, demand


def _injections(
    case: FlowCase, lost_plants: set[str], lost_buses: set[int]
) -> tuple[FloatArray, list[CountryBalance]]:
    """Net injection of each bus (MW) and a summary for each country. The other plants of a
    country replace its lost plants."""
    net = network()
    avail_by_fuel, demand_factor = _modifiers(case)
    n = len(net.bus_ids)
    gen: FloatArray = np.zeros(n)
    load: FloatArray = np.zeros(n)
    summary: list[CountryBalance] = []
    by_cc: dict[str, list[Plant]] = {}
    for p in attached_plants():
        by_cc.setdefault(p.country, []).append(p)
    for cc, plants in by_cc.items():
        avail = [p.mw * avail_by_fuel.get(p.fuel, DEFAULT_AVAILABILITY) for p in plants]
        live = case.live_load_mw.get(cc)
        target = (live if live is not None and live > 0 else sum(avail)) * demand_factor
        running = [
            (p, a)
            for p, a in zip(plants, avail, strict=True)
            if p.name not in lost_plants and p.bus not in lost_buses
        ]
        run_total = sum(a for _, a in running)
        if run_total <= 0:
            continue
        scale = target / run_total
        for p, a in running:
            gen[net.idx[p.bus]] += a * scale
        for b, mw in load_allocation.allocate(cc, target).items():
            load[net.idx[b]] += mw
        summary.append(
            CountryBalance(
                country=cc,
                demand_mw=round(target),
                load_source=(
                    "live_total_from_request"
                    if live is not None and live > 0
                    else "balanced_to_modelled_generation"
                ),
                plants_running=len(running),
                plants_lost=len(plants) - len(running),
            )
        )
    return gen - load, summary


def _solve(inj: FloatArray, open_branches: set[int]) -> tuple[FloatArray, BoolArray]:
    """DC load flow with some branches open. It returns the flow of each branch (MW) and the
    mask of the islanded buses. The main island is balanced at its slack."""
    net = network()
    n = len(net.bus_ids)
    keep: BoolArray = np.ones(net.m, dtype=np.bool_)
    if open_branches:
        keep[sorted(open_branches)] = False
    f, t, x = net.f[keep], net.t[keep], net.x[keep]

    parent = list(range(n))

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b in zip(f.tolist(), t.tolist(), strict=True):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    roots = np.array([find(i) for i in range(n)], dtype=np.intp)
    main = int(np.bincount(roots).argmax())
    islanded: BoolArray = roots != main

    p: FloatArray = inj / BASE_MVA
    p[islanded] = 0.0
    p[~islanded] -= p[~islanded].mean()  # losses and rounding go to the slack
    b_mat = net.susceptance(keep)
    solve_idx = np.flatnonzero(~islanded)[1:]  # the first live bus is the slack
    theta: FloatArray = np.zeros(n)
    theta[solve_idx] = np.linalg.solve(b_mat[np.ix_(solve_idx, solve_idx)], p[solve_idx])
    flows: FloatArray = np.zeros(net.m)
    flows[keep] = (theta[f] - theta[t]) / x * BASE_MVA
    return flows, islanded


def _targets(case: FlowCase) -> tuple[set[int], set[str], set[int], dict[int, float]]:
    """A disruption as: open branch positions, lost plant names, lost bus IDs, and the remaining
    rating share of each derated branch position."""
    net = network()
    names = {p.name for p in attached_plants()}
    opened: set[int] = set()
    lost_plants: set[str] = set()
    lost_buses: set[int] = set()
    derate: dict[int, float] = {}
    if case.disruption in ("line_outage", "line_derate"):
        k = net.line_pos.get(case.line_id if case.line_id is not None else -1)
        if k is None:
            msg = "Unknown line, or the line is not part of the modelled synchronous network."
            raise ValueError(msg)
        if case.disruption == "line_outage":
            opened.add(k)
        else:
            share = min(1.0, 1.0 - case.capacity_reduction_pct / 100.0)
            if share <= 0:
                msg = "A capacity reduction of 100 % is a line outage. Use line_outage."
                raise ValueError(msg)
            derate[k] = share
    elif case.disruption == "substation_outage":
        if case.bus_id is None or case.bus_id not in net.idx:
            msg = "Unknown substation, or it is not part of the modelled synchronous network."
            raise ValueError(msg)
        site = {b for b in station_buses(case.bus_id) if b in net.idx}
        lost_buses |= site
        opened |= {k for k, br in enumerate(net.branches) if br.b0 in site or br.b1 in site}
    elif case.disruption == "plant_outage":
        if case.plant_name not in names:
            msg = "Unknown plant, or it is not attached to the modelled network."
            raise ValueError(msg)
        lost_plants.add(case.plant_name)
    lost_plants |= {name for name in case.lost_plant_names if name in names}
    return opened, lost_plants, lost_buses, derate


GENERATION_TRIP_NEEDS = (
    "A generation trip needs a modelled country (BE, DE, NL, FR, ...) and a MW > 0."
)


def check_targets(case: FlowCase) -> None:
    """`ValueError` when the case names an asset that the grid model does not have.

    `run` makes the same checks. This function is for a caller that must refuse a draft before
    a person sees it (POST /v1/scenario/check). An unknown name in `lost_plant_names` is also an
    error here: `run` ignores it, and the result would then not agree with the draft.
    """
    _targets(case)
    names = {p.name for p in attached_plants()}
    unknown = [name for name in case.lost_plant_names if name not in names]
    if unknown:
        msg = f"Unknown plant, or it is not attached to the modelled network: {unknown[0]}"
        raise ValueError(msg)
    if case.disruption == "generation_trip":
        cc = (case.country or "BE").upper()
        if cc not in network().country or (case.mw or 0.0) <= 0:
            raise ValueError(GENERATION_TRIP_NEEDS)


def run(case: FlowCase, top: int = 15) -> LoadFlowResult:
    """Baseline and risk-case flows for one disruption."""
    net = network()
    hours = max(1.0, min(case.duration_hours, 24.0 * 365))
    opened, lost_plants, lost_buses, derate = _targets(case)
    plants = attached_plants()

    inj0, _ = _injections(case, set(), set())
    f0, _ = _solve(inj0, set())
    inj1, summary = _injections(case, lost_plants, lost_buses)

    trip: GenerationTrip | None = None
    if case.disruption == "generation_trip":
        cc = (case.country or "BE").upper()
        mw = case.mw or 0.0
        cc_idx = np.array([i for i, c in enumerate(net.country) if c == cc], dtype=np.intp)
        if not len(cc_idx) or mw <= 0:
            raise ValueError(GENERATION_TRIP_NEEDS)
        inj1[cc_idx] -= mw / len(cc_idx)  # distributed units: equal parts over the substations
        running = [p for p in plants if p.name not in lost_plants]
        weights = np.array([p.mw for p in running])
        # Reserves across the synchronous area replace the lost output pro rata.
        np.add.at(
            inj1,
            np.array([net.idx[p.bus] for p in running], dtype=np.intp),
            mw * weights / weights.sum(),
        )
        trip = GenerationTrip(
            country=cc,
            mw=mw,
            fcr_reference_mw=FCR_REFERENCE_MW,
            exceeds_reference_incident=mw > FCR_REFERENCE_MW,
            reason=(
                f"{mw:,.0f} MW lost at once against the {FCR_REFERENCE_MW:,.0f} MW reference "
                "incident that the frequency containment reserve of Continental Europe is sized for"
            ),
        )
    # New large loads: taken at their substation, supplied pro rata by the running plants of
    # their country.
    for bus_id, mw in case.extra_loads:
        if bus_id not in net.idx or mw <= 0:
            continue
        inj1[net.idx[bus_id]] -= mw
        cc = net.buses[bus_id]["country"] or ""
        alive = [p for p in plants if p.name not in lost_plants and p.bus not in lost_buses]
        suppliers = [p for p in alive if p.country == cc] or [
            p for p in plants if p.name not in lost_plants
        ]
        w = np.array([p.mw for p in suppliers])
        np.add.at(
            inj1, np.array([net.idx[p.bus] for p in suppliers], dtype=np.intp), mw * w / w.sum()
        )
    f1, island = _solve(inj1, opened)

    rating0 = net.rating
    rating1 = rating0.copy()
    for k, share in derate.items():
        rating1[k] = rating0[k] * share
    lines = np.flatnonzero(net.is_line)
    load0 = np.abs(f0) / rating0 * 100
    load1 = np.abs(f1) / rating1 * 100

    unserved = float(-np.minimum(inj1, 0)[island].sum()) if island.any() else 0.0
    lost_by_cc: dict[str, float] = {}
    for i in np.flatnonzero(island).tolist():
        cc = net.country[i]
        lost_by_cc[cc] = lost_by_cc.get(cc, 0.0) + max(0.0, -float(inj1[i]))
    value_at_risk = [
        LostLoadValue(
            country=cc,
            unserved_mwh=round(mw * hours, 1),
            voll_eur_mwh=VOLL_EUR_MWH[cc][0],
            eur=round(mw * hours * VOLL_EUR_MWH[cc][0]),
            source=VOLL_EUR_MWH[cc][1],
            url=VOLL_EUR_MWH[cc][2],
        )
        for cc, mw in lost_by_cc.items()
        if cc in VOLL_EUR_MWH and mw > 0
    ]
    delta = np.abs(f1) - np.abs(f0)
    order = lines[np.argsort(-np.abs(delta[lines]))][:top].tolist()

    def row(k: int) -> LineFlow:
        return LineFlow(
            **net.branch_ref(k).model_dump(),
            coords=net.branch_coords(k),
            base_mw=round(float(f0[k]), 1),
            risk_mw=round(float(f1[k]), 1),
            delta_mw=round(float(delta[k]), 1),
            base_loading_pct=round(float(load0[k]), 1),
            risk_loading_pct=round(float(load1[k]), 1),
            out_of_service=k in opened,
        )

    over0 = {k for k in lines.tolist() if load0[k] > OVERLOAD_PCT}
    over1 = {k for k in lines.tolist() if k not in opened and load1[k] > OVERLOAD_PCT}
    new_over = sorted(over1 - over0, key=lambda k: -float(load1[k]))
    by_cc_delta: dict[str, float] = {}
    for k in lines.tolist():
        for cc in net.branch_ref(k).countries:
            by_cc_delta[cc] = by_cc_delta.get(cc, 0.0) + abs(float(delta[k]))

    largest = [row(k) for k in order]
    headline = _headline(
        len(new_over),
        unserved,
        hours,
        [r for r, k in zip(largest[:1], order[:1], strict=True) if abs(float(delta[k])) >= 1.0],
        [row(k) for k in derate],
    )
    if trip is not None:
        scale = "above" if trip.exceeds_reference_incident else "within"
        headline = f"{trip.reason}: {scale} the reserve sizing. {headline}"
    return LoadFlowResult(
        duration_hours=hours,
        conditions=case.conditions,
        open_branches=[
            OpenBranch(**net.branch_ref(k).model_dump(), coords=net.branch_coords(k))
            for k in sorted(opened)
        ],
        lost_plants=sorted(lost_plants),
        lost_substations=[
            LostSubstation(
                bus_id=b,
                name=net.buses[b]["name"],
                kv=net.buses[b]["kv"],
                lat=net.buses[b]["lat"],
                lon=net.buses[b]["lon"],
            )
            for b in sorted(lost_buses)
        ],
        derated_lines=[
            DeratedLine(**net.branch_ref(k).model_dump(), remaining_rating_pct=round(share * 100))
            for k, share in derate.items()
        ],
        generation_trip=trip,
        baseline_overloaded_lines=len(over0),
        risk_overloaded_lines=len(over1),
        countries=summary,
        islanded_substations=int(island.sum()),
        unserved_mw=round(unserved, 1),
        unserved_mwh=round(unserved * hours, 1),
        value_of_lost_load=value_at_risk,
        new_overloads=[row(k) for k in new_over[:top]],
        largest_flow_changes=largest,
        flow_change_by_country_mw={
            cc: round(v) for cc, v in sorted(by_cc_delta.items(), key=lambda kv: -kv[1])
        },
        headline=headline,
        limitations=FLOW_LIMITATIONS,
    )


def _headline(
    new_over: int, unserved: float, hours: float, top: list[LineFlow], derated: list[LineFlow]
) -> str:
    parts = [
        f"{d.name} would run at {d.risk_loading_pct:.0f}% of its reduced rating "
        f"(was {d.base_loading_pct:.0f}% of the full rating)"
        for d in derated
    ]
    if unserved > 0:
        parts.append(
            f"{unserved:,.0f} MW of load is cut off from the modelled grid "
            f"({unserved * hours:,.0f} MWh over {hours:g} h)"
        )
    if new_over == 1:
        parts.append("1 line goes over its typical rating")
    elif new_over:
        parts.append(f"{new_over} lines go over their typical rating")
    else:
        parts.append("no modelled line goes over its typical rating")
    if top:
        t = top[0]
        parts.append(f"the largest change is {t.name} ({t.base_mw:+.0f} to {t.risk_mw:+.0f} MW)")
    text = "; ".join(parts)
    return text[:1].upper() + text[1:] + "."


def assumptions(case: FlowCase) -> list[Assumption]:
    """Each input value of a run, with its source."""
    avail, demand = _modifiers(case)
    changed = set(CONDITION_AVAILABILITY[case.conditions]) | set(case.availability_factors)
    grid = dataset()
    out = [
        Assumption(
            name="grid_topology",
            value=f"{grid['dataset']}, 220-380 kV",
            source=str(grid["attribution"]),
        ),
        Assumption(name="plant_list", value=PLANTS_SOURCE, source=PLANTS_SOURCE),
        Assumption(
            name="load_allocation",
            value=load_allocation.LOAD_ALLOCATION_VERSION,
            source=load_allocation.DEFINITION,
        ),
        Assumption(
            name="plant_max_distance_to_substation",
            value=PLANT_MAX_KM,
            unit="km",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="demand_factor",
            value=demand,
            unit="x the base load",
            source=(
                SOURCE_REQUEST
                if case.demand_factor is not None
                else f"conditions: {case.conditions}"
            ),
        ),
    ]
    for fuel, value in avail.items():
        out.append(
            Assumption(
                name=f"availability_{fuel.lower().replace(' ', '_')}",
                value=round(value, 4),
                unit="share of the installed capacity",
                source=(
                    f"conditions: {case.conditions}"
                    + (
                        ", changed by the scenario factor"
                        if fuel in case.availability_factors
                        else ""
                    )
                    if fuel in changed
                    else ILLUSTRATIVE_SCREENING_DEFAULT
                ),
            )
        )
    for kv in X_OHM_KM:
        out.append(
            Assumption(
                name=f"line_reactance_{kv}_kv",
                value=X_OHM_KM[kv],
                unit="ohm/km for each circuit",
                source=LINE_TYPE_SOURCE,
            )
        )
        out.append(
            Assumption(
                name=f"line_rating_{kv}_kv",
                value=RATING_MVA[kv],
                unit="MVA for each circuit",
                source=LINE_TYPE_SOURCE,
            )
        )
    for cc, mw in case.live_load_mw.items():
        if mw > 0:
            out.append(
                Assumption(
                    name=f"live_load_{cc.lower()}", value=mw, unit="MW", source=SOURCE_REQUEST
                )
            )
    for cc, (value, source, _url) in VOLL_EUR_MWH.items():
        out.append(
            Assumption(
                name=f"value_of_lost_load_{cc.lower()}", value=value, unit="EUR/MWh", source=source
            )
        )
    if case.disruption == "generation_trip":
        out.append(
            Assumption(
                name="fcr_reference_incident", value=FCR_REFERENCE_MW, unit="MW", source=FCR_SOURCE
            )
        )
    return out
