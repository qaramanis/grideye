"""Observed-hour base case and least-cost redispatch on the 220-380 kV grid (``redispatch-v2``).

Why: ``dcflow-gridkit`` runs one stylised average hour in which every country is balanced on its own. That base
case is not physical (some 70-140 lines over their rating before anything happens), so "new overloads" and their
cost depend on artefacts. This engine follows what TSOs do: start from the market result of a real hour, then
redispatch plants at least cost so that no line exceeds its rating, and measure an event as the *extra* redispatch,
curtailment, CO2 and unserved energy it causes.

1. **Observed hours** (``snapshots``): up to six hours of the last week from the stored Energy-Charts / ENTSO-E series
   (load and generation by fuel for BE, DE, NL, FR, and physical flows on every border): the peak-load, low-load,
   windiest, sunniest, latest and median hour. Without stored data, one stylised hour (labelled) is used.
2. **Market state per hour** (``build_case``): each observed country's output by fuel is spread over its plants from
   powerplantmatching (``fleet-ppm-v1``, the PyPSA-Eur plant list, with retirements) pro rata to capacity; its load by
   ``load-allocation-v1``; flows to countries outside the model (GB, NO, SE, IT, ES ...) and over ALEGrO (HVDC) are
   injected at the border substation. Each country's balance is set to its observed physical exchange with the other
   modelled countries, so cross-border flows start from reality. Countries without stored data (CH, AT, CZ, PL, DK, LU)
   run their plants at typical availability and export what their observed borders show.
3. **Redispatch** (``solve``): a linear DC optimal power flow (the same formulation as PyPSA's linear OPF), solved with
   HiGHS: plants move up or down from the market state, renewables can be curtailed, load shed only as a last resort,
   and every line stays within its rating. Each country's net position is kept (cross-border countertrade at a stated
   price otherwise). The objective is the TSO's redispatch cost plus a deviation premium that stops the model from
   re-optimising the market.
4. **Event** (``run``): the disruption is applied to every hour, the market first covers any lost generation or new load
   in the merit order of the country, and redispatch is solved again. Results are scenario minus base, per hour, then
   P10 / P50 / P90 over the hours, times the duration.

All results are model outputs for screening (``data_origin = "model"``), never Elia measurements.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..infra import load_allocation
from ..infra.network import BASE_MVA, _km, network, station_buses
from . import dynamics

log = logging.getLogger(__name__)

VERSION = "redispatch-v2"
FLEET = Path(__file__).resolve().parents[1] / "infra" / "data" / "fleet.json"

OBSERVED = ("BE", "DE", "NL", "FR")
#: Core area at full detail: line limits are enforced on every line with an end in these countries (Elia, 50Hertz and
#: their direct AC neighbours NL and LU). Lines inside the neighbour ring (FR, AT, CH, CZ, PL, DK) carry the loop flows
#: but are not limited: the GridKit extract lacks parallel circuits there (Paris needs far more import than its mapped
#: 220 kV lines carry), so limiting them would shed load that is really served.
CORE = ("BE", "NL", "LU", "DE")
#: PyPSA-Eur's s_max_pu: lines kept below 70% of their thermal rating as a proxy for N-1 security. Shown as a margin.
N1_SHARE = 0.7
#: Marginal cost assumptions (EUR/MWh, fuel + CO2 at about 75 EUR/t), the same round figures as the PyPSA zonal model.
MARGINAL_COST = {"nuclear": 12.0, "coal": 95.0, "gas": 85.0, "oil": 160.0, "biomass": 60.0, "hydro": 5.0, "other": 40.0,
                 "wind_onshore": 0.0, "wind_offshore": 0.0, "solar": 0.0, "storage": 0.0}
EMISSIONS_T_PER_MWH = {"coal": 0.95, "gas": 0.37, "oil": 0.75}
RENEWABLE = ("wind_onshore", "wind_offshore", "solar")
#: Share of installed capacity that can be called up in redispatch (availability). Nuclear, hydro, biomass, other and
#: storage are not called up (must-run, energy-limited or not dispatchable at short notice); renewables cannot go up.
UP_AVAILABILITY = {"coal": 0.85, "gas": 0.90, "oil": 0.90}
#: Typical output share where no live series is stored (countries outside BE, DE, NL, FR).
TYPICAL_OUTPUT = {"nuclear": 0.85, "coal": 0.45, "gas": 0.40, "oil": 0.05, "hydro": 0.35, "wind_onshore": 0.25, "wind_offshore": 0.40, "solar": 0.10,
                  "biomass": 0.60, "other": 0.50, "storage": 0.0}
#: Deviation premium (EUR/MWh) on every MW moved, so redispatch never re-optimises the market (no plant pair gains by
#: swapping: the cheapest up-move, coal at 95 + 40, costs more than the dearest down-move saves, oil at 160 - 40).
PREMIUM = 40.0
#: Price paid for curtailed renewable output (EUR/MWh): compensation at an average market value (assumption).
CURTAIL_EUR_MWH = 60.0
#: Cross-border countertrade (EUR/MWh): a stated assumption, above any domestic up-move.
COUNTERTRADE_EUR_MWH = 150.0
#: Value of lost load: Belgium's official figure (Commission Decision (EU) 2022/639); elsewhere a planning value, stated.
VOLL = {"BE": 16033.0}
VOLL_DEFAULT = 10000.0
#: Seasonal rating: overhead lines carry more in cold air. Typical ratings x 1.10 from November to March (assumption,
#: the usual winter/summer split of static seasonal ratings); x 1.00 otherwise.
WINTER_RATING = 1.10
BINDING_SHARE = 0.99
#: HVDC links inside the model are controllable: the optimiser may move their flow from the market value at this
#: premium per MW (EUR/MWh), within their rating (``LINK_DEFAULT_MW`` where the map gives none).
HVDC_PREMIUM = 5.0
LINK_DEFAULT_MW = 1000.0
#: A substation's net load may use at most this share of the rating of its 220-380 kV lines (``load-cap-v1``).
CONNECTION_SHARE = 0.7
#: Approximate country positions used to attach flows to countries outside the model (their nearest border substation).
OUTSIDE = {"GB": (52.8, -1.5), "NO": (60.5, 8.5), "SE": (60.0, 15.0), "IT": (42.8, 12.5), "ES": (40.2, -3.7), "SI": (46.1, 14.8),
           "HU": (47.2, 19.4), "SK": (48.7, 19.7), "LT": (55.3, 23.9)}
#: HVDC links between modelled countries: flows enter at the converter, not through the AC grid. (country pair) -> converter (lat, lon) per side.
HVDC = {frozenset(("BE", "DE")): {"BE": (50.75, 5.68), "DE": (50.87, 6.45), "name": "ALEGrO"}}
#: Subsea and HVDC cables to countries outside the model, at their landing substations (public project pages; rated MW).
#: A border's observed flow is shared between its cables in proportion to their ratings.
CABLES = {
    "Nemo Link": {"cc": "BE", "nb": "GB", "lat": 51.263, "lon": 3.211, "mw": 1000.0},
    "BritNed": {"cc": "NL", "nb": "GB", "lat": 51.957, "lon": 4.030, "mw": 1000.0},
    "NorNed": {"cc": "NL", "nb": "NO", "lat": 53.436, "lon": 6.835, "mw": 700.0},
    "NordLink": {"cc": "DE", "nb": "NO", "lat": 53.920, "lon": 9.370, "mw": 1400.0},
    "Baltic Cable": {"cc": "DE", "nb": "SE", "lat": 53.895, "lon": 10.800, "mw": 600.0},
    "IFA": {"cc": "FR", "nb": "GB", "lat": 50.930, "lon": 1.780, "mw": 2000.0},
    "IFA2": {"cc": "FR", "nb": "GB", "lat": 49.140, "lon": -0.230, "mw": 1000.0},
    "ElecLink": {"cc": "FR", "nb": "GB", "lat": 50.930, "lon": 1.780, "mw": 1000.0},
}
#: Names people use for the cables (lower case) -> key of ``CABLES`` or "ALEGrO".
CABLE_ALIASES = {"nemo": "Nemo Link", "nemo link": "Nemo Link", "britned": "BritNed", "norned": "NorNed", "nordlink": "NordLink",
                 "baltic cable": "Baltic Cable", "ifa": "IFA", "ifa2": "IFA2", "eleclink": "ElecLink", "alegro": "ALEGrO"}
#: Sub-transmission backfeed (``backfeed-v1``): when a 220-380 kV substation is lost, the 150/70 kV grid underneath can pick
#: up part of its load from the nearest live 220-380 kV substations of the same country within this distance, up to their
#: spare connection capacity (``load-cap-v1``). The model has no 150/70 kV lines, so this is an assumption; results give the
#: load lost with and without it.
BACKFEED_KM = 30.0
#: Quasi-steady frequency deviation after a sudden loss of infeed in Continental Europe: FCR is fully activated at 200 mHz for
#: the 3,000 MW reference incident (Commission Regulation (EU) 2017/1485, SOGL Annex V), i.e. 15,000 MW/Hz. Load
#: self-regulation is ignored (conservative), and the nadir (first seconds) is not modelled.
FCR_MW_PER_HZ = 3000.0 / 0.2
#: N-1 proxy: a line loaded above this share of its rating in the N state may not survive the loss of a parallel line.
N1_SHARE_PCT = 70.0

ASSUMPTIONS = [
    "Base case = observed hours of the last week (Energy-Charts / ENTSO-E load, generation by fuel and physical border flows for BE, DE, NL, FR), not a stylised average hour.",
    "Each country's observed output by fuel is spread over its plants (powerplantmatching, the PyPSA-Eur plant list with retirements) pro rata to capacity; rooftop solar missing from that list follows load.",
    "Each country's net exchange with the other modelled countries is fixed at its observed physical value; flows with countries outside the model enter at the border substation; ALEGrO enters at its converters.",
    "CH, AT, CZ, PL, DK and LU have no stored series: their plants run at typical availability and they export what the observed borders show.",
    f"Redispatch: least cost with marginal costs per fuel (coal {MARGINAL_COST['coal']:g}, gas {MARGINAL_COST['gas']:g}, oil {MARGINAL_COST['oil']:g}, nuclear {MARGINAL_COST['nuclear']:g} EUR/MWh), "
    f"a {PREMIUM:g} EUR/MWh premium per MW moved, curtailed renewables paid {CURTAIL_EUR_MWH:g} EUR/MWh, countertrade {COUNTERTRADE_EUR_MWH:g} EUR/MWh.",
    "Only coal, gas and oil plants can be called up (85-90% of capacity); nuclear, hydro, biomass and storage keep their market output unless they must go down.",
    f"Line ratings: typical thermal rating per voltage level (PyPSA line types), x {WINTER_RATING:g} from November to March. N-0 only: no contingency (N-1) constraints.",
    f"Unserved energy at the value of lost load: Belgium {VOLL['BE']:,.0f} EUR/MWh (Commission Decision (EU) 2022/639), elsewhere {VOLL_DEFAULT:,.0f} EUR/MWh (planning value).",
]
LIMITATIONS = [
    "Grid: GridKit extract of the ENTSO-E map (2022, 220-380 kV); Elia's 150 kV grid and newer lines are missing. Phase-shifters and HVDC set-points other than ALEGrO's are not optimised.",
    "Lossless DC power flow: no voltage, reactive power, stability or frequency dynamics.",
    "No unit commitment: plants move continuously between zero and their available capacity.",
    "Missing borders between countries without stored data (for example CH-IT, AT-CZ) are not represented.",
    "Screening model output, not an Elia operational study. GRIDEYE does not replace operational grid-control systems.",
]


# --------------------------------------------------------------------------- data


@lru_cache(maxsize=1)
def fleet() -> dict:
    return json.loads(FLEET.read_text())


@dataclass
class Snapshot:
    t: str
    origin: str  # "observed" or "stylised"
    load: dict[str, float] = field(default_factory=dict)  # observed countries, MW
    gen: dict[str, dict[str, float]] = field(default_factory=dict)  # country -> fuel group -> MW
    flows: dict[str, dict[str, float]] = field(default_factory=dict)  # country -> neighbour -> MW imported into country
    label: str = ""


def _group(g: str) -> str | None:
    if g in MARGINAL_COST:
        return g
    if g in ("storage_discharge", "storage_charge"):
        return g
    if g == "geothermal":
        return "other"
    if g == "wind":
        return "wind_onshore"
    return None


def snapshots(db: Session | None, n: int = 6, days: int = 7, now: datetime | None = None) -> list[Snapshot]:
    """Up to ``n`` observed hours of the last ``days`` days (all four observed loads present), else one stylised hour."""
    if db is not None:
        try:
            obs = _observed(db, days, now)
        except Exception as e:  # noqa: BLE001 - a missing table or a bad series must not stop a scenario
            log.warning("observed hours unavailable: %s", type(e).__name__)
            obs = []
        if obs:
            return _pick(obs, n)
    return [Snapshot(t=(now or datetime.now(UTC)).strftime("%Y-%m-%dT%H:00Z"), origin="stylised", label="stylised average hour (no stored live data)")]


def _observed(db: Session, days: int, now: datetime | None) -> list[Snapshot]:
    from ..core.models import MarketObservation, MarketSeries

    end = now or datetime.now(UTC)
    start = end - timedelta(days=days)
    series = db.execute(select(MarketSeries.key, MarketSeries.country, MarketSeries.category, MarketSeries.group)
                        .where(MarketSeries.country.in_(OBSERVED), MarketSeries.category.in_(("load", "generation", "storage", "flow")))).all()
    meta = {k: (cc, cat, grp) for k, cc, cat, grp in series}
    if not meta:
        return []
    rows = db.execute(select(MarketObservation.series_key, MarketObservation.observed_at, MarketObservation.value)
                      .where(MarketObservation.series_key.in_(list(meta)), MarketObservation.observed_at >= start, MarketObservation.observed_at <= end)).all()
    by_t: dict[datetime, Snapshot] = {}
    for key, at, v in rows:
        if at.minute != 0 or v is None:
            continue
        cc, cat, grp = meta[key]
        s = by_t.setdefault(at, Snapshot(t=at.astimezone(UTC).strftime("%Y-%m-%dT%H:00Z"), origin="observed"))
        if cat == "load":
            s.load[cc] = float(v)
        elif cat == "flow":
            s.flows.setdefault(cc, {})[grp] = s.flows.get(cc, {}).get(grp, 0.0) + float(v)
        else:
            g = _group(grp)
            if g is None:
                continue
            if g == "storage_charge":
                g, v = "storage", -abs(float(v))
            elif g == "storage_discharge":
                g = "storage"
            s.gen.setdefault(cc, {})[g] = s.gen.get(cc, {}).get(g, 0.0) + float(v)
    return [s for _, s in sorted(by_t.items()) if all(s.load.get(c, 0) > 0 and s.gen.get(c) for c in OBSERVED)]


def _pick(obs: list[Snapshot], n: int) -> list[Snapshot]:
    def tot(s: Snapshot, groups: tuple[str, ...]) -> float:
        return sum(s.gen.get(c, {}).get(g, 0.0) for c in OBSERVED for g in groups)

    load = np.array([sum(s.load.values()) for s in obs])
    picks = [("peak load", int(load.argmax())), ("lowest load", int(load.argmin())),
             ("most wind", int(np.argmax([tot(s, ("wind_onshore", "wind_offshore")) for s in obs]))),
             ("most solar", int(np.argmax([tot(s, ("solar",)) for s in obs]))), ("latest hour", len(obs) - 1),
             ("median load", int(np.argsort(load)[len(load) // 2]))]
    out, seen = [], set()
    for label, i in picks:
        if i in seen:
            continue
        seen.add(i)
        obs[i].label = label
        out.append(obs[i])
    return sorted(out[:n], key=lambda s: s.t)


# --------------------------------------------------------------------------- market state


@dataclass
class Case:
    snap: Snapshot
    load: np.ndarray  # MW per bus (index = network position)
    ext: np.ndarray  # MW injected per bus from outside the AC model (borders, HVDC)
    g_bus: np.ndarray  # network position of each generator row
    g_group: np.ndarray
    g_cc: np.ndarray
    g_cap: np.ndarray
    g_p0: np.ndarray
    diagnostics: dict
    cables: dict = field(default_factory=dict)  # cable name -> [(network position, MW injected), ...]

    @property
    def inj(self) -> np.ndarray:
        out = self.ext - self.load
        np.add.at(out, self.g_bus, self.g_p0)
        return out


def _bus_near(cc: str, lat: float, lon: float) -> int | None:
    net = network()
    best, bd = None, 1e9
    for b in net.bus_ids:
        bb = net.buses[b]
        if (bb.get("country") or "") != cc:
            continue
        d = _km(lat, lon, bb["lat"], bb["lon"])
        if d < bd:
            best, bd = b, d
    return best


def _modelled_countries() -> set[str]:
    net = network()
    return {c for c in net.country if c}


def build_case(snap: Snapshot, point_loads: list[dict] | None = None) -> Case:
    net = network()
    n = len(net.bus_ids)
    fl = fleet()
    rows = [g for g in fl["generators"] if g["bus"] in net.idx]
    g_bus = np.array([net.idx[g["bus"]] for g in rows])
    g_group = np.array([g["group"] for g in rows])
    g_cc = np.array([g["country"] or "" for g in rows])
    g_cap = np.array([float(g["mw"]) for g in rows])
    g_p0 = np.zeros(len(rows))
    load = np.zeros(n)
    ext = np.zeros(n)
    modelled = _modelled_countries()
    diag: dict = {"countries": {}, "unplaced_output_mw": {}}

    def spread_by_load(cc: str, mw: float) -> None:
        bus_mw, _ = load_allocation.allocate({cc: mw})
        for b, v in bus_mw.items():
            ext[net.idx[b]] += v  # placed as an injection (rooftop solar etc. follows load)

    stylised = snap.origin != "observed"
    observed = [] if stylised else [c for c in OBSERVED if c in modelled]
    # Observed countries: output by fuel pro rata to capacity.
    for cc in observed:
        for grp, mw in snap.gen.get(cc, {}).items():
            if mw <= 0 or grp not in MARGINAL_COST:
                continue
            m = (g_cc == cc) & (g_group == grp)
            cap = g_cap[m].sum()
            if cap <= 0:
                spread_by_load(cc, mw)
                diag["unplaced_output_mw"][f"{cc} {grp}"] = round(mw)
                continue
            placed = min(mw, cap) if grp in RENEWABLE else mw
            g_p0[m] = g_cap[m] / cap * placed
            if mw > placed:  # e.g. rooftop solar missing from the plant list: it sits where people live
                spread_by_load(cc, mw - placed)
                diag["unplaced_output_mw"][f"{cc} {grp}"] = round(mw - placed)
    # Other modelled countries: typical availability.
    for cc in sorted(modelled - set(observed)):
        m = g_cc == cc
        g_p0[m] = g_cap[m] * np.array([TYPICAL_OUTPUT.get(g, 0.3) for g in g_group[m]])

    # Flows: outside countries and HVDC enter at the border substation; AC flows between modelled countries set the balance.
    ac_import: dict[str, float] = {}
    cables: dict[str, list] = {}
    for cc in observed:
        for nb, mw in snap.flows.get(cc, {}).items():
            pair = frozenset((cc, nb))
            if pair in HVDC:
                b = _bus_near(cc, *HVDC[pair][cc])
                if b is not None:
                    ext[net.idx[b]] += mw
                    cables.setdefault(HVDC[pair]["name"], []).append((net.idx[b], mw))
                continue
            here = [(name, c) for name, c in CABLES.items() if c["cc"] == cc and c["nb"] == nb]
            if here:
                tot = sum(c["mw"] for _, c in here)
                for name, c in here:
                    b = _bus_near(cc, c["lat"], c["lon"])
                    if b is not None:
                        share = mw * c["mw"] / tot
                        ext[net.idx[b]] += share
                        cables.setdefault(name, []).append((net.idx[b], share))
                continue
            if nb in modelled:
                ac_import[cc] = ac_import.get(cc, 0.0) + mw
                if nb not in observed:  # an unobserved neighbour exports what this border shows
                    ac_import[nb] = ac_import.get(nb, 0.0) - mw
                continue
            pos = OUTSIDE.get(nb)
            b = _bus_near(cc, *pos) if pos else None
            if b is not None:
                ext[net.idx[b]] += mw
    # Load per country = generation + outside injections + AC imports (so the balance matches the observed exchange).
    for cc in sorted(modelled):
        m = g_cc == cc
        gen = float(g_p0[m].sum())
        cc_idx = np.where(net.country == cc)[0]
        outside = float(ext[cc_idx].sum())
        target = gen + outside + ac_import.get(cc, 0.0)
        obs_load = snap.load.get(cc) if not stylised else None
        floor = 0.2 * max(gen, 1.0)
        if target < floor:
            diag.setdefault("notes", []).append(f"{cc}: balance gave {target:,.0f} MW of load; set to {floor:,.0f} MW")
            target = floor
        bus_mw, _ = load_allocation.allocate({cc: target}, point_loads)
        for b, v in bus_mw.items():
            load[net.idx[b]] += v
        diag["countries"][cc] = {"generation_mw": round(gen), "outside_injection_mw": round(outside), "ac_import_mw": round(ac_import.get(cc, 0.0)),
                                 "model_load_mw": round(target), "observed_load_mw": round(obs_load) if obs_load else None,
                                 "load_gap_pct": round(100 * (target - obs_load) / obs_load, 1) if obs_load else None,
                                 "source": "observed" if cc in observed else "typical availability"}
    load = _cap_to_connection(load, ext, g_bus, g_p0, diag)
    # Global balance: any inconsistency between the two sides of a border goes to all loads pro rata.
    gap = float(g_p0.sum() + ext.sum() - load.sum())
    if load.sum() > 0:
        load *= 1 + gap / load.sum()
    diag["balance_gap_mw"] = round(gap)
    return Case(snap, load, ext, g_bus, g_group, g_cc, g_cap, g_p0, diag, cables)


def tso(country: str, lat: float, lon: float) -> str:
    """Operator area of a bus: Elia (BE), 50Hertz (north-east Germany and Hamburg, approximated by a box), other.
    The box is an approximation of the 50Hertz control area (Berlin, Brandenburg, Mecklenburg-Vorpommern, Saxony,
    Saxony-Anhalt, Thuringia, Hamburg), stated with every result."""
    if country == "BE":
        return "Elia"
    if country == "DE" and ((lon >= 10.6 and lat >= 50.25) or (9.7 <= lon < 10.6 and 53.35 <= lat <= 53.75)):
        return "50Hertz"
    return "other"


@lru_cache(maxsize=1)
def _bus_tso() -> np.ndarray:
    net = network()
    return np.array([tso(net.buses[b].get("country") or "", net.buses[b]["lat"], net.buses[b]["lon"]) for b in net.bus_ids])


@lru_cache(maxsize=1)
def _links() -> list[tuple[int, int, float, str]]:
    """Controllable HVDC links with both converters on the modelled AC grid: (from pos, to pos, MW, name)."""
    from ..infra.network import dataset

    net = network()
    out = []
    for lk in dataset().get("links", []):
        if lk.get("uc") or lk.get("b0") not in net.idx or lk.get("b1") not in net.idx:
            continue
        out.append((net.idx[lk["b0"]], net.idx[lk["b1"]], float(lk.get("mw") or LINK_DEFAULT_MW), lk.get("name") or f"HVDC {lk['id']}"))
    return out


@lru_cache(maxsize=1)
def _connection() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per bus: total rating of its 220-380 kV lines (MW, at the whole substation), its station key, and coordinates."""
    net = network()
    n = len(net.bus_ids)
    cap = np.zeros(n)
    for k in range(net.m):
        if np.isfinite(net.rating[k]):
            cap[net.f[k]] += net.rating[k]
            cap[net.t[k]] += net.rating[k]
    st = np.array([net.buses[b].get("station") or -b for b in net.bus_ids])
    by_st: dict[int, float] = {}
    for i, s in enumerate(st):
        by_st[int(s)] = by_st.get(int(s), 0.0) + cap[i]
    station_cap = np.array([by_st[int(s)] for s in st])
    xy = np.array([[net.buses[b]["lat"], net.buses[b]["lon"]] for b in net.bus_ids])
    return station_cap, st, xy


def _cap_to_connection(load: np.ndarray, ext: np.ndarray, g_bus: np.ndarray, g_p0: np.ndarray, diag: dict) -> np.ndarray:
    """``load-allocation`` places each town on its nearest 220-380 kV substation, which can put 5 GW behind a single
    220 kV line (Paris). In reality the 63-150 kV grid underneath shares it out between several substations. So a
    substation's net load is capped at ``CONNECTION_SHARE`` of the rating of its lines, and the excess moves to the
    nearest substations of the same country that still have room (``load-cap-v1``)."""
    net = network()
    station_cap, st, xy = _connection()
    gen = np.zeros(len(load))
    np.add.at(gen, g_bus, g_p0)
    load = load.copy()
    moved = 0.0
    for cc in sorted({c for c in net.country if c}):
        idx = np.where(net.country == cc)[0]
        if len(idx) < 2:
            continue
        for _ in range(4):
            # Net load per station, compared with its connection capacity.
            keys = st[idx]
            net_load: dict[int, float] = {}
            for i in idx:
                net_load[int(st[i])] = net_load.get(int(st[i]), 0.0) + load[i] - gen[i] - ext[i]
            excess = {s: v - CONNECTION_SHARE * station_cap[idx[np.where(keys == s)[0][0]]] for s, v in net_load.items()}
            over = {s: e for s, e in excess.items() if e > 1.0}
            if not over:
                break
            for s, e in sorted(over.items(), key=lambda kv: -kv[1]):
                members = idx[keys == s]
                take = min(e, float(load[members].sum()))
                if take <= 0:
                    continue
                load[members] -= take * load[members] / load[members].sum()
                room = {t: -v for t, v in excess.items() if v < -1.0 and t != s}
                if not room:
                    load[members] += take * load[members] / max(load[members].sum(), 1e-9)
                    continue
                here = xy[members[0]]
                cand = sorted(room, key=lambda t: float(((xy[idx[keys == t][0]] - here) ** 2).sum()))[:6]
                tot_room = sum(room[t] for t in cand)
                for t in cand:
                    share = take * room[t] / tot_room
                    tm = idx[keys == t]
                    w = load[tm] if load[tm].sum() > 0 else np.ones(len(tm))
                    load[tm] += share * w / w.sum()
                    excess[t] = excess.get(t, 0.0) + share
                excess[s] -= take
                moved += take
    diag["load_moved_mw"] = round(moved)
    return load


# --------------------------------------------------------------------------- optimisation


@dataclass
class Event:
    """A disruption expressed on the market state: open branches, rating factors, generator changes, extra load."""
    open_branches: set[int] = field(default_factory=set)
    rating_factor: dict[int, float] = field(default_factory=dict)
    lost_buses: set[int] = field(default_factory=set)
    cap_loss: dict[int, float] = field(default_factory=dict)  # generator row -> MW of capacity lost
    output_factor: dict[str, dict[str, float]] = field(default_factory=dict)  # country -> group -> factor on output
    extra_load: dict[int, float] = field(default_factory=dict)  # network position -> MW
    demand_factor: float = 1.0
    shared_loss_mw: float = 0.0  # generation lost at once, replaced by reserves across the synchronous area
    shared_loss_cc: str | None = None
    ext_loss: dict[int, float] = field(default_factory=dict)  # network position -> MW of infeed from outside lost (cable trips)
    backfeed: bool = True
    notes: list[str] = field(default_factory=list)


def _islands(open_branches: set[int]) -> np.ndarray:
    net = network()
    n = len(net.bus_ids)
    parent = list(range(n))

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for k in range(net.m):
        if k in open_branches:
            continue
        ra, rb = find(int(net.f[k])), find(int(net.t[k]))
        if ra != rb:
            parent[ra] = rb
    roots = np.array([find(i) for i in range(n)])
    return roots != np.bincount(roots).argmax()


def _merit_shift(case: Case, p: np.ndarray, cap: np.ndarray, cc: str, mw: float) -> float:
    """Market response in country ``cc``: cover ``mw`` (>0 more, <0 less) with dispatchable plants in merit order.
    Returns the MW it could not cover."""
    m = np.where((case.g_cc == cc) & np.isin(case.g_group, list(UP_AVAILABILITY)))[0]
    if mw > 0:
        for i in sorted(m, key=lambda i: MARGINAL_COST[case.g_group[i]]):
            room = max(0.0, cap[i] * UP_AVAILABILITY[case.g_group[i]] - p[i])
            d = min(room, mw)
            p[i] += d
            mw -= d
            if mw <= 1e-6:
                return 0.0
        return mw
    mw = -mw
    for i in sorted(m, key=lambda i: -MARGINAL_COST[case.g_group[i]]):
        d = min(p[i], mw)
        p[i] -= d
        mw -= d
        if mw <= 1e-6:
            return 0.0
    return -mw


def solve(case: Case, ev: Event | None = None, month: int | None = None) -> dict:
    """Market response to the event, then least-cost redispatch with line limits. Returns per-hour results."""
    import highspy

    ev = ev or Event()
    net = network()
    n = len(net.bus_ids)
    t0 = time.perf_counter()
    p = case.g_p0.copy()
    cap = case.g_cap.copy()
    load = case.load * ev.demand_factor
    for b, mw in ev.extra_load.items():
        load[b] += mw
    # Generator changes.
    for i, lost in ev.cap_loss.items():
        share = min(1.0, lost / cap[i]) if cap[i] > 0 else 1.0
        p[i] *= 1 - share
        cap[i] = max(0.0, cap[i] - lost)
    for cc, f in ev.output_factor.items():
        for grp, fac in f.items():
            m = (case.g_cc == cc) & (case.g_group == grp)
            p[m] = np.minimum(p[m] * fac, cap[m])
    island = _islands(ev.open_branches)
    lost_bus = island.copy()
    for b in ev.lost_buses:
        lost_bus[net.idx[b]] = True
    g_live = ~lost_bus[case.g_bus]
    unserved_island = float((load * lost_bus).sum())
    lost_gen_island = float(p[~g_live].sum())
    p[~g_live] = 0.0
    cap[~g_live] = 0.0
    ext = case.ext * ~lost_bus
    for b, mw in ev.ext_loss.items():
        ext[b] -= mw
    # Sudden loss of infeed (MW), for the frequency estimate: generation and imports lost minus load lost at the same moment.
    infeed_loss = float(case.g_p0.sum() - p.sum()) + float(sum(ev.ext_loss.values())) + float((case.ext * lost_bus).sum())
    unserved_no_backfeed = unserved_island
    backfed = 0.0
    if ev.backfeed and unserved_island > 0:
        load, backfed = _backfeed(case, load, lost_bus, p)
        unserved_island = float((load * lost_bus).sum())
    infeed_loss -= unserved_island
    # Market response: each country covers its own change in balance in merit order.
    base_inj = case.inj
    shortfall: dict[str, float] = {}
    for cc in sorted({c for c in case.g_cc if c}):
        idx = np.where(net.country == cc)[0]
        need = float((base_inj[idx]).sum() - (ext[idx] - load[idx] * ~lost_bus[idx]).sum() - p[case.g_cc == cc].sum())
        if cc == ev.shared_loss_cc:
            need -= ev.shared_loss_mw  # the trip itself is replaced across the area below
        if abs(need) > 1e-6:
            left = _merit_shift(case, p, cap, cc, need)
            if abs(left) > 1e-6:
                shortfall[cc] = left
    if ev.shared_loss_mw > 0:  # frequency reserves across the synchronous area, pro rata to dispatchable capacity
        conv = np.isin(case.g_group, list(UP_AVAILABILITY)) & g_live
        room = np.maximum(0.0, cap * np.array([UP_AVAILABILITY.get(g, 0.0) for g in case.g_group]) - p) * conv
        if room.sum() > 0:
            add = np.minimum(room, ev.shared_loss_mw * room / room.sum())
            p += add
    p_market = p.copy()
    load_live = load * ~lost_bus
    inj0 = ext - load_live
    np.add.at(inj0, case.g_bus, p)
    imbalance = float(inj0.sum())
    if abs(imbalance) > 1e-3:  # residual (shortfall nobody could cover in the market): the LP must find it, by countertrade or shedding
        shortfall["_system"] = imbalance

    # ---- LP: variables [theta (live buses minus slack) | up (G) | dn (G) | shed (live buses) | ctp (C) | ctn (C)]
    live = np.where(~lost_bus)[0]
    pos = -np.ones(n, dtype=int)
    pos[live] = np.arange(len(live))
    slack = live[0]
    th_cols = {int(b): j for j, b in enumerate(b for b in live if b != slack)}
    nth = len(th_cols)
    G = len(p)
    up_hi = np.where(g_live, np.maximum(0.0, cap * np.array([UP_AVAILABILITY.get(g, 0.0) for g in case.g_group]) - p), 0.0)
    dn_hi = np.where(g_live & (case.g_group != "storage"), p, 0.0)
    countries = sorted({c for c in net.country[live] if c})
    C = len(countries)
    cidx = {c: j for j, c in enumerate(countries)}
    nl = len(live)
    o_up, o_dn, o_sh, o_cp, o_cn = nth, nth + G, nth + 2 * G, nth + 2 * G + nl, nth + 2 * G + nl + C
    links = [lk for lk in _links() if not lost_bus[lk[0]] and not lost_bus[lk[1]]]
    L = len(links)
    o_lp, o_ln = o_cn + C, o_cn + C + L
    ncol = o_ln + L
    mc = np.array([MARGINAL_COST[g] for g in case.g_group])
    res = np.isin(case.g_group, RENEWABLE)
    cost = np.zeros(ncol)
    cost[o_up:o_up + G] = mc + PREMIUM
    cost[o_dn:o_dn + G] = np.where(res, CURTAIL_EUR_MWH, -mc + PREMIUM)
    cost[o_sh:o_sh + nl] = [VOLL.get(net.country[b], VOLL_DEFAULT) for b in live]
    cost[o_cp:o_cp + C] = COUNTERTRADE_EUR_MWH
    cost[o_cn:o_cn + C] = COUNTERTRADE_EUR_MWH
    lo = np.zeros(ncol)
    hi = np.full(ncol, np.inf)
    lo[:nth], hi[:nth] = -np.inf, np.inf
    hi[o_up:o_up + G] = up_hi
    hi[o_dn:o_dn + G] = dn_hi
    hi[o_sh:o_sh + nl] = np.maximum(0.0, load_live[live])
    cost[o_lp:o_lp + L] = HVDC_PREMIUM
    cost[o_ln:o_ln + L] = HVDC_PREMIUM
    for j, (a, b, mw, _) in enumerate(links):
        p0 = _link_base(case.snap, net.country[a], net.country[b])
        hi[o_lp + j] = max(0.0, mw - p0)  # more flow a -> b
        hi[o_ln + j] = max(0.0, mw + p0)  # less flow a -> b

    rows_i: list[int] = []
    cols_j: list[int] = []
    vals: list[float] = []
    r = 0
    rlo: list[float] = []
    rhi: list[float] = []
    # Bus balance: inj0 + up - dn + shed = sum of flows out; flow_k = BASE * (theta_f - theta_t) / x_k.
    live_k = [k for k in range(net.m) if k not in ev.open_branches and not lost_bus[net.f[k]] and not lost_bus[net.t[k]]]
    bsus = BASE_MVA / net.x
    for k in live_k:
        a, b = int(net.f[k]), int(net.t[k])
        for bus_row, sign in ((a, 1.0), (b, -1.0)):
            for th_bus, s2 in ((a, 1.0), (b, -1.0)):
                if th_bus == slack:
                    continue
                rows_i.append(int(pos[bus_row]))
                cols_j.append(th_cols[th_bus])
                vals.append(-sign * s2 * bsus[k])
    for i in range(G):
        if g_live[i]:
            rr = int(pos[case.g_bus[i]])
            rows_i += [rr, rr]
            cols_j += [o_up + i, o_dn + i]
            vals += [1.0, -1.0]
    for j in range(nl):
        rows_i.append(j)
        cols_j.append(o_sh + j)
        vals.append(1.0)
    for j, (a, b, _mw, _) in enumerate(links):
        rows_i += [int(pos[a]), int(pos[b]), int(pos[a]), int(pos[b])]
        cols_j += [o_lp + j, o_lp + j, o_ln + j, o_ln + j]
        vals += [-1.0, 1.0, 1.0, -1.0]
    rlo += list(-inj0[live])
    rhi += list(-inj0[live])
    r = nl
    # Line limits.
    month = month or datetime.now(UTC).month
    season = WINTER_RATING if month in (11, 12, 1, 2, 3) else 1.0
    lim_rows: list[int] = []
    for k in live_k:
        if not np.isfinite(net.rating[k]) or not (net.country[net.f[k]] in CORE or net.country[net.t[k]] in CORE):
            continue
        rating = net.rating[k] * season * ev.rating_factor.get(k, 1.0)
        a, b = int(net.f[k]), int(net.t[k])
        for th_bus, s2 in ((a, 1.0), (b, -1.0)):
            if th_bus == slack:
                continue
            rows_i.append(r)
            cols_j.append(th_cols[th_bus])
            vals.append(s2 * bsus[k])
        rlo.append(-rating)
        rhi.append(rating)
        lim_rows.append(k)
        r += 1
    # Country net positions kept (up - dn + shed = countertrade in - out), and countertrade nets to zero.
    for i in range(G):
        c = case.g_cc[i]
        if g_live[i] and c in cidx:
            rows_i += [r + cidx[c], r + cidx[c]]
            cols_j += [o_up + i, o_dn + i]
            vals += [1.0, -1.0]
    for j, b in enumerate(live):
        c = net.country[b]
        if c in cidx:
            rows_i.append(r + cidx[c])
            cols_j.append(o_sh + j)
            vals.append(1.0)
    for j, (a, b, _mw, _) in enumerate(links):  # a cross-border link moves energy between the two countries' balances
        ca, cb = net.country[a], net.country[b]
        if ca != cb and ca in cidx and cb in cidx:
            rows_i += [r + cidx[ca], r + cidx[cb], r + cidx[ca], r + cidx[cb]]
            cols_j += [o_lp + j, o_lp + j, o_ln + j, o_ln + j]
            vals += [-1.0, 1.0, 1.0, -1.0]
    for c, j in cidx.items():
        rows_i += [r + j, r + j]
        cols_j += [o_cp + j, o_cn + j]
        vals += [-1.0, 1.0]
        rlo.append(0.0)
        rhi.append(0.0)
    r += C
    for j in range(C):  # countertrade nets to the system imbalance
        rows_i += [r, r]
        cols_j += [o_cp + j, o_cn + j]
        vals += [1.0, -1.0]
    rlo.append(-imbalance)
    rhi.append(-imbalance)
    r += 1

    # HiGHS rejects duplicate (row, column) entries: sum them (a bus's own angle appears once per connected line).
    key = np.array(cols_j, dtype=np.int64) * (r + 1) + np.array(rows_i, dtype=np.int64)
    uk, inv = np.unique(key, return_inverse=True)
    vv = np.zeros(len(uk))
    np.add.at(vv, inv, np.array(vals))
    ci, ri = (uk // (r + 1)).astype(np.int64), (uk % (r + 1)).astype(np.int64)
    nz = vv != 0
    ci, ri, vv = ci[nz], ri[nz], vv[nz]
    start = np.searchsorted(ci, np.arange(ncol + 1))
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("presolve", "off")  # presolve costs ~4 s on this sparse DC-OPF and saves nothing (0.2 s without it)
    lp = highspy.HighsLp()
    lp.num_col_, lp.num_row_ = ncol, r
    lp.col_cost_, lp.col_lower_, lp.col_upper_ = cost, lo, hi
    lp.row_lower_, lp.row_upper_ = np.array(rlo), np.array(rhi)
    lp.a_matrix_.format_ = highspy.MatrixFormat.kColwise
    lp.a_matrix_.start_, lp.a_matrix_.index_, lp.a_matrix_.value_ = start, ri, vv
    ps = h.passModel(lp)
    if ps == highspy.HighsStatus.kError:
        raise RuntimeError("Redispatch model was rejected by HiGHS (bad input).")
    t_lp = time.perf_counter()
    h.run()
    log.debug('lp %.2fs build %.2fs', time.perf_counter() - t_lp, t_lp - t0)
    lp_seconds = time.perf_counter() - t_lp
    status = h.modelStatusToString(h.getModelStatus())
    if status != "Optimal":
        raise RuntimeError(f"Redispatch did not solve: {status}")
    x = np.array(h.getSolution().col_value)
    theta = np.zeros(n)
    for bus, j in th_cols.items():
        theta[bus] = x[j]
    flows = np.zeros(net.m)
    for k in live_k:
        flows[k] = bsus[k] * (theta[net.f[k]] - theta[net.t[k]])
    up, dn, shed = x[o_up:o_up + G], x[o_dn:o_dn + G], x[o_sh:o_sh + nl]
    ct = x[o_cp:o_cp + C] + x[o_cn:o_cn + C]
    link_change = {links[j][3]: round(float(x[o_lp + j] - x[o_ln + j]), 1) for j in range(L) if abs(x[o_lp + j] - x[o_ln + j]) > 0.5}
    g_tso = _bus_tso()[case.g_bus]
    lim_set = set(lim_rows)
    rating_now = np.array([net.rating[k] * season * ev.rating_factor.get(k, 1.0) if np.isfinite(net.rating[k]) and k in lim_set else np.nan for k in range(net.m)])
    binding = {int(k) for k in lim_rows if abs(flows[k]) >= BINDING_SHARE * rating_now[k]}
    # Market-state flows (before redispatch) for validation and "would overload without redispatch".
    pre = _flows_from(inj0, ev.open_branches, lost_bus)

    def by_cc(v: np.ndarray, mask: np.ndarray) -> dict[str, float]:
        out: dict[str, float] = {}
        for c in countries:
            s = float((v * mask * (case.g_cc == c)).sum())
            if abs(s) > 0.5:
                out[c] = s
        return out

    conv = ~res
    ef = np.array([EMISSIONS_T_PER_MWH.get(g, 0.0) for g in case.g_group])
    shed_cc: dict[str, float] = {}
    for j, b in enumerate(live):
        if shed[j] > 1e-6:
            shed_cc[net.country[b] or "?"] = shed_cc.get(net.country[b] or "?", 0.0) + float(shed[j])
    island_cc: dict[str, float] = {}
    for b in np.where(lost_bus)[0]:
        if load[b] > 0:
            island_cc[net.country[b] or "?"] = island_cc.get(net.country[b] or "?", 0.0) + float(load[b])
    redispatch_eur = float((up * mc).sum() - (dn * mc * conv).sum() + (dn * res).sum() * CURTAIL_EUR_MWH + ct.sum() / 2 * COUNTERTRADE_EUR_MWH)
    final_p = p + up - dn
    return {
        "t": case.snap.t, "label": case.snap.label, "origin": case.snap.origin, "status": status, "seconds": round(time.perf_counter() - t0, 2), "lp_seconds": round(lp_seconds, 2),
        "flows": flows, "pre_flows": pre, "rating": rating_now, "binding": binding,
        "redispatch_up_mw": float(up.sum()), "redispatch_down_mw": float((dn * conv).sum()), "curtailment_mw": float((dn * res).sum()),
        "countertrade_mw": float(ct.sum() / 2), "shed_mw": float(shed.sum()), "island_unserved_mw": unserved_island, "island_lost_generation_mw": lost_gen_island,
        "redispatch_eur_h": redispatch_eur, "unserved_eur_h": float(sum(v * VOLL.get(c, VOLL_DEFAULT) for c, v in {**island_cc}.items()) + (shed * cost[o_sh:o_sh + nl]).sum()),
        "co2_t_h": float((final_p * ef).sum()), "market_cost_eur_h": float((p_market * mc).sum()),
        "island_unserved_no_backfeed_mw": unserved_no_backfeed, "backfed_mw": backfed, "infeed_loss_mw": infeed_loss,
        "n1_lines": {int(k) for k in lim_rows if abs(flows[k]) > N1_SHARE_PCT / 100 * rating_now[k]},
        "redispatch_up_by_country_mw": by_cc(up, np.ones(G)), "redispatch_down_by_country_mw": by_cc(dn, conv), "curtailment_by_country_mw": by_cc(dn, res),
        "redispatch_eur_by_country_h": {c: float(((up * mc - dn * mc * conv + dn * res * CURTAIL_EUR_MWH) * (case.g_cc == c)).sum()) for c in countries},
        "redispatch_eur_by_tso_h": {t: float(((up * mc - dn * mc * conv + dn * res * CURTAIL_EUR_MWH) * (g_tso == t)).sum()) for t in ("Elia", "50Hertz", "other")},
        "redispatch_up_by_tso_mw": {t: float((up * (g_tso == t)).sum()) for t in ("Elia", "50Hertz", "other")},
        "hvdc_change_mw": link_change,
        "shed_by_country_mw": shed_cc, "island_unserved_by_country_mw": island_cc, "market_shortfall_mw": shortfall,
        # Arrays for the time-simulation export: per generator row and per bus.
        "p_market": p_market, "up": up, "dn": dn, "cap_after": cap, "load_after": load_live, "ext_after": ext,
        "shed_bus": _scatter(live, shed, n), "lost_bus": lost_bus,
    }


def _scatter(idx: np.ndarray, vals: np.ndarray, n: int) -> np.ndarray:
    out = np.zeros(n)
    out[idx] = vals
    return out


def _backfeed(case: Case, load: np.ndarray, lost_bus: np.ndarray, p: np.ndarray) -> tuple[np.ndarray, float]:
    """``backfeed-v1``: move load of lost substations to live 220-380 kV substations of the same country within
    ``BACKFEED_KM``, up to their spare connection capacity (``CONNECTION_SHARE`` of their line ratings minus net load)."""
    net = network()
    station_cap, st, xy = _connection()
    gen = np.zeros(len(load))
    np.add.at(gen, case.g_bus, p)
    load = load.copy()
    net_load = load - gen - case.ext
    st_net: dict[int, float] = {}
    for i in np.where(~lost_bus)[0]:
        st_net[int(st[i])] = st_net.get(int(st[i]), 0.0) + float(net_load[i])
    room = np.array([max(0.0, CONNECTION_SHARE * station_cap[i] - st_net.get(int(st[i]), 0.0)) for i in range(len(load))])
    moved = 0.0
    for b in np.where(lost_bus & (load > 0))[0]:
        cc = net.country[b]
        bb = net.buses[net.bus_ids[b]]
        cand = [int(j) for j in np.where(~lost_bus & (net.country == cc) & (room > 1.0))[0]
                if _km(bb["lat"], bb["lon"], net.buses[net.bus_ids[j]]["lat"], net.buses[net.bus_ids[j]]["lon"]) <= BACKFEED_KM]
        # One room per station (buses of one station share it).
        seen: dict[int, int] = {}
        for j in cand:
            seen.setdefault(int(st[j]), j)
        cand = list(seen.values())
        tot = float(room[cand].sum()) if cand else 0.0
        take = min(float(load[b]), tot)
        if take <= 0:
            continue
        for j in cand:
            add = take * room[j] / tot
            load[j] += add
            room[st == st[j]] -= add
        load[b] -= take
        moved += take
    return load, moved


def _link_base(snap: Snapshot, ca: str, cb: str) -> float:
    """Market flow on an HVDC link from country ``ca`` to ``cb`` (MW): the observed flow into ``cb`` from ``ca`` where the
    pair is a known link (ALEGrO), else 0."""
    if frozenset((ca, cb)) in HVDC and cb in snap.flows:
        return float(snap.flows[cb].get(ca, 0.0))
    return 0.0


def _flows_from(inj: np.ndarray, open_branches: set[int], lost_bus: np.ndarray) -> np.ndarray:
    """DC load flow of the market state (no redispatch)."""
    net = network()
    n = len(net.bus_ids)
    keep = np.array([k not in open_branches and not lost_bus[net.f[k]] and not lost_bus[net.t[k]] for k in range(net.m)])
    if keep.all():
        return net.ptdf @ (inj / BASE_MVA) * BASE_MVA
    live = np.where(~lost_bus)[0]
    p = inj.copy() / BASE_MVA
    p[lost_bus] = 0.0
    B = np.zeros((n, n))
    f, t, x = net.f[keep], net.t[keep], net.x[keep]
    bs = 1.0 / x
    np.add.at(B, (f, f), bs)
    np.add.at(B, (t, t), bs)
    np.add.at(B, (f, t), -bs)
    np.add.at(B, (t, f), -bs)
    sl = live[0]
    sol = live[live != sl]
    theta = np.zeros(n)
    theta[sol] = np.linalg.solve(B[np.ix_(sol, sol)], p[sol])
    out = np.zeros(net.m)
    out[keep] = (theta[f] - theta[t]) / x * BASE_MVA
    return out


# --------------------------------------------------------------------------- events


def _units_at(case: Case, buses: set[int]) -> list[int]:
    net = network()
    pos = {net.idx[b] for b in buses if b in net.idx}
    return [i for i in range(len(case.g_bus)) if int(case.g_bus[i]) in pos]


WRI_GROUP = {"Nuclear": "nuclear", "Coal": "coal", "Gas": "gas", "Oil": "oil", "Hydro": "hydro", "Wind": "wind_onshore", "Solar": "solar",
             "Biomass": "biomass", "Waste": "other", "Cogeneration": "gas", "Storage": "storage", "Other": "other"}


def to_event(params: dict, case: Case) -> Event:
    """Translate the Scenario lab's parameters (the same as ``risk.simulate.run``) into an ``Event``."""
    from . import simulate

    net = network()
    ev = Event()
    kind = params.get("disruption")
    if params.get("backfeed") is False:
        ev.backfeed = False
    if kind == "interconnector_outage":
        _cable_trip(params, case, ev)
        params = params | {"disruption": "none"}
    elif kind == "plant_outage" and not any(p.name == str(params.get("plant_name") or "") for p in simulate._plants()):
        _fleet_unit_out(str(params.get("plant_name") or ""), case, ev)
        params = params | {"disruption": "none"}
    opened, lost_plants, lost_buses, derate = simulate.disruption_targets(params)
    ev.open_branches |= opened
    ev.rating_factor.update(derate)
    if lost_buses:
        ev.lost_buses |= set(lost_buses)
    for name in lost_plants:
        pl = next((p for p in simulate._plants() if p.name == name), None)
        if pl is None:
            continue
        grp = WRI_GROUP.get(pl.fuel, "other")
        rows = [i for i in _units_at(case, station_buses(pl.bus)) if case.g_group[i] == grp]
        if not rows:  # the plant list may attach it to a neighbouring substation: nearest row of that fuel in the country
            cand = [i for i in range(len(case.g_bus)) if case.g_cc[i] == pl.country and case.g_group[i] == grp]
            b0 = net.buses[pl.bus]
            cand.sort(key=lambda i: _km(b0["lat"], b0["lon"], net.buses[net.bus_ids[case.g_bus[i]]]["lat"], net.buses[net.bus_ids[case.g_bus[i]]]["lon"]))
            rows = cand[:1]
        left = pl.mw
        for i in rows:
            take = min(left, case.g_cap[i] - ev.cap_loss.get(i, 0.0))
            if take > 0:
                ev.cap_loss[i] = ev.cap_loss.get(i, 0.0) + take
                left -= take
        if left > 1:
            ev.notes.append(f"{name}: {left:,.0f} MW of its {pl.mw:,.0f} MW not found in the plant list at that site; the rest is out.")
    if params.get("disruption") == "generation_trip":
        cc = str(params.get("country") or "BE").upper()
        ev.shared_loss_mw = float(params.get("mw") or 0)
        ev.shared_loss_cc = cc
        res = [g for g in RENEWABLE if g != "wind_offshore"]
        tot = sum(case.g_p0[(case.g_cc == cc) & (case.g_group == g)].sum() for g in res)
        if tot > 0:
            f = max(0.0, 1 - ev.shared_loss_mw / tot)
            ev.output_factor.setdefault(cc, {}).update({g: f for g in res})
        else:
            ev.notes.append(f"No inverter-based output in {cc} this hour to trip; the loss is applied as lost generation.")
    for el in params.get("extra_loads") or []:
        b = int(el["bus_id"])
        if b in net.idx and float(el["mw"]) > 0:
            ev.extra_load[net.idx[b]] = ev.extra_load.get(net.idx[b], 0.0) + float(el["mw"])
    cond = params.get("conditions", "normal")
    ev.demand_factor = float(params.get("demand_factor") or {"high_demand": 1.15, "low_demand": 0.8}.get(cond, 1.0))
    factors = {"wind_onshore": params.get("wind_factor"), "wind_offshore": params.get("wind_factor"), "solar": params.get("solar_factor")}
    for g, f in factors.items():
        if f is not None:
            for cc in {c for c in case.g_cc if c}:
                ev.output_factor.setdefault(cc, {})[g] = float(f) * ev.output_factor.get(cc, {}).get(g, 1.0)
    return ev


def _fold(t: str) -> str:
    import unicodedata

    return "".join(c for c in unicodedata.normalize("NFKD", t.lower()) if not unicodedata.combining(c)).strip()


def _fleet_unit_out(name: str, case: Case, ev: Event) -> None:
    """A plant from the powerplantmatching list (``fleet.json`` units) is unavailable: its capacity leaves the rows of its fuel at its substation."""
    net = network()
    key = _fold(name)
    units = [u for u in fleet().get("units", []) if _fold(u["name"]) == key] or [u for u in fleet().get("units", []) if key and key in _fold(u["name"])]
    if not units:
        raise ValueError("Unknown plant: not in the plant list (powerplantmatching units of 100 MW or more).")
    for u in units:
        if u["bus"] not in net.idx:
            continue
        rows = [i for i in _units_at(case, station_buses(u["bus"])) if case.g_group[i] == u["group"]]
        left = float(u["mw"])
        for i in rows:
            take = min(left, case.g_cap[i] - ev.cap_loss.get(i, 0.0))
            if take > 0:
                ev.cap_loss[i] = ev.cap_loss.get(i, 0.0) + take
                left -= take
        if left > 1:
            ev.notes.append(f"{u['name']}: {left:,.0f} MW of its {u['mw']:,.0f} MW not found at its substation in the model.")


def _cable_trip(params: dict, case: Case, ev: Event) -> None:
    """An interconnector cable trips: the flow it carried in the hour is lost at its landing substation(s). Where no flow was
    measured (stylised hour), ``flow_mw`` or else the cable at full import is used (worst case) and a note says so."""
    raw = str(params.get("interconnector") or params.get("name") or "")
    name = CABLE_ALIASES.get(_fold(raw)) or next((n for n in list(CABLES) + ["ALEGrO"] if _fold(n) == _fold(raw)), None)
    if name is None:
        raise ValueError(f"Unknown interconnector. Known: {', '.join(list(CABLES) + ['ALEGrO'])}.")
    rows = [(b, mw) for b, mw in case.cables.get(name, []) if abs(mw) > 1.0]
    if rows and params.get("flow_mw") is None:
        for b, mw in rows:
            ev.ext_loss[b] = ev.ext_loss.get(b, 0.0) + mw
        ev.notes.append(f"{name} trips while carrying the measured flow of the hour ({', '.join(f'{mw:+,.0f} MW' for _, mw in rows)}, + = import).")
        return
    net = network()
    if name == "ALEGrO":
        mw = float(params.get("flow_mw") or 1000.0)
        be = _bus_near("BE", *HVDC[frozenset(("BE", "DE"))]["BE"])
        de = _bus_near("DE", *HVDC[frozenset(("BE", "DE"))]["DE"])
        if be is not None and de is not None:
            ev.ext_loss[net.idx[be]] = mw
            ev.ext_loss[net.idx[de]] = -mw
    else:
        c = CABLES[name]
        mw = float(params.get("flow_mw") or c["mw"])
        b = _bus_near(c["cc"], c["lat"], c["lon"])
        if b is not None:
            ev.ext_loss[net.idx[b]] = mw
    src = "the flow you gave" if params.get("flow_mw") is not None else "full import at its rating (worst case; no measured flow in this hour)"
    ev.notes.append(f"{name} trips carrying {mw:,.0f} MW: {src}.")


# --------------------------------------------------------------------------- run


def _pct(vals: list[float]) -> dict:
    a = np.array(vals, dtype=float)
    return {"p10": round(float(np.percentile(a, 10)), 1), "p50": round(float(np.percentile(a, 50)), 1), "p90": round(float(np.percentile(a, 90)), 1)}


def run(params: dict, db: Session | None = None, top: int = 15, n_hours: int = 6) -> dict:
    """Base and scenario redispatch on every observed hour. Energy and cost = P50 per hour x duration."""
    net = network()
    hours = max(1.0, min(float(params.get("duration_hours", 24)), 24 * 365))
    point_loads = load_allocation.data_centre_loads(load_allocation.data_centre_rows(db)) if db is not None else []
    snaps = snapshots(db, n=n_hours)
    per_hour = []
    lines_seen: dict[int, dict] = {}
    notes: list[str] = []
    for s in snaps:
        case = _case(s, point_loads)
        month = int(s.t[5:7]) if len(s.t) >= 7 else None
        base = _solve_cached(s, case, month)
        ev = to_event(params, case)
        notes += [x for x in ev.notes if x not in notes]
        scen = solve(case, ev, month)
        new_binding = scen["binding"] - base["binding"] - ev.open_branches
        for k in new_binding:
            d = lines_seen.setdefault(k, {"hours": 0, "max_loading": 0.0, "max_flow": 0.0, "base_loading": 0.0})
            d["hours"] += 1
            load_pre = abs(scen["pre_flows"][k]) / scen["rating"][k] * 100 if np.isfinite(scen["rating"][k]) else 0.0
            d["max_loading"] = max(d["max_loading"], load_pre)
            d["max_flow"] = max(d["max_flow"], abs(scen["flows"][k]))
            d["base_loading"] = max(d["base_loading"], abs(base["flows"][k]) / base["rating"][k] * 100)
        per_hour.append({
            "t": s.t, "label": s.label, "origin": s.origin,
            "redispatch_mw": scen["redispatch_up_mw"] - base["redispatch_up_mw"],
            "redispatch_eur_h": scen["redispatch_eur_h"] - base["redispatch_eur_h"],
            "curtailment_mw": scen["curtailment_mw"] - base["curtailment_mw"],
            "co2_t_h": scen["co2_t_h"] - base["co2_t_h"],
            "unserved_mw": scen["shed_mw"] + scen["island_unserved_mw"] - base["shed_mw"],
            "countertrade_mw": scen["countertrade_mw"] - base["countertrade_mw"],
            "market_cost_eur_h": scen["market_cost_eur_h"] - base["market_cost_eur_h"],
            "redispatch_eur_by_country_h": {c: round(scen["redispatch_eur_by_country_h"].get(c, 0.0) - base["redispatch_eur_by_country_h"].get(c, 0.0))
                                            for c in set(scen["redispatch_eur_by_country_h"]) | set(base["redispatch_eur_by_country_h"])
                                            if abs(scen["redispatch_eur_by_country_h"].get(c, 0.0) - base["redispatch_eur_by_country_h"].get(c, 0.0)) >= 1},
            "unserved_by_country_mw": {c: round(v, 1) for c, v in {**scen["island_unserved_by_country_mw"], **{k: scen["shed_by_country_mw"].get(k, 0.0) + scen["island_unserved_by_country_mw"].get(k, 0.0)
                                                                                                          for k in scen["shed_by_country_mw"]}}.items() if v > 0.05},
            "redispatch_eur_by_tso_h": {t: scen["redispatch_eur_by_tso_h"][t] - base["redispatch_eur_by_tso_h"][t] for t in scen["redispatch_eur_by_tso_h"]},
            "hvdc_change_mw": scen["hvdc_change_mw"],
            "base_redispatch_mw": base["redispatch_up_mw"], "base_binding_lines": len(base["binding"]), "scenario_binding_lines": len(scen["binding"]),
            "new_binding_lines": len(new_binding), "seconds": base["seconds"] + scen["seconds"],
            "unserved_no_backfeed_mw": scen["shed_mw"] + scen["island_unserved_no_backfeed_mw"] - base["shed_mw"],
            "backfed_mw": scen["backfed_mw"], "infeed_loss_mw": scen["infeed_loss_mw"],
            "n1_lines_base": len(base["n1_lines"]), "n1_lines_scenario": len(scen["n1_lines"] - ev.open_branches),
            "n1_new_lines": len(scen["n1_lines"] - base["n1_lines"] - ev.open_branches),
            "ek_mws": dynamics.kinetic_energy_mws(case.g_group, case.g_p0), "model_load_mw": float(case.load.sum()),
        })

    def med(key: str) -> float:
        return float(np.median([h[key] for h in per_hour]))

    by_cc: dict[str, list[float]] = {}
    for h in per_hour:
        for c, v in h["redispatch_eur_by_country_h"].items():
            by_cc.setdefault(c, []).append(v)
    unserved_cc: dict[str, list[float]] = {}
    for h in per_hour:
        for c, v in h["unserved_by_country_mw"].items():
            unserved_cc.setdefault(c, []).append(v)
    k_hours = len(per_hour)
    lines = sorted(lines_seen.items(), key=lambda kv: (-kv[1]["hours"], -kv[1]["max_loading"]))[:top]
    out_lines = []
    for k, d in lines:
        info = net.branch_info(int(k))
        a, b = net.buses[info["from_bus"]], net.buses[info["to_bus"]]
        out_lines.append(info | {"coords": [[a["lon"], a["lat"]], [b["lon"], b["lat"]]], "hours_at_limit": d["hours"], "of_hours": k_hours,
                                 "loading_without_redispatch_pct": round(d["max_loading"], 1), "base_loading_pct": round(d["base_loading"], 1)})
    totals = {
        "redispatch_mwh": round(max(0.0, med("redispatch_mw")) * hours, 1),
        "redispatch_cost_eur": round(med("redispatch_eur_h") * hours),
        "curtailment_mwh": round(max(0.0, med("curtailment_mw")) * hours, 1),
        "co2_t": round(med("co2_t_h") * hours, 1),
        "unserved_mwh": round(max(0.0, med("unserved_mw")) * hours, 1),
        "countertrade_mwh": round(max(0.0, med("countertrade_mw")) * hours, 1),
        "market_cost_change_eur": round(med("market_cost_eur_h") * hours),
        "redispatch_cost_by_country_eur": {c: round(float(np.median(v + [0.0] * (k_hours - len(v)))) * hours) for c, v in by_cc.items()},
        "redispatch_cost_by_tso_eur": {t: round(float(np.median([h["redispatch_eur_by_tso_h"][t] for h in per_hour])) * hours) for t in ("Elia", "50Hertz", "other")},
        "unserved_by_country_mwh": {c: round(float(np.median(v + [0.0] * (k_hours - len(v)))) * hours, 1) for c, v in unserved_cc.items()},
    }
    spread = {k: _pct([h[k] for h in per_hour]) for k in ("redispatch_mw", "redispatch_eur_h", "curtailment_mw", "co2_t_h", "unserved_mw")}
    loss = med("infeed_loss_mw")
    ref = min(per_hour, key=lambda h: abs(h["infeed_loss_mw"] - loss))  # the hour whose loss is the median one
    timeline = dynamics.simulate(loss, ref["ek_mws"], ref["model_load_mw"]) if abs(loss) >= 1 else None
    physics = {
        "unserved_mw": {"with_backfeed": round(max(0.0, med("unserved_mw")), 1), "without_backfeed": round(max(0.0, med("unserved_no_backfeed_mw")), 1),
                        "backfed_mw": round(med("backfed_mw"), 1),
                        "definition": "Load cut off in the median hour (MW). 'Without backfeed' = every customer behind the lost substation loses supply; "
                                      f"'with backfeed' = the 150/70 kV grid picks up what nearby substations within {BACKFEED_KM:g} km can carry (backfeed-v1, an assumption: the 150/70 kV grid is not modelled)."},
        "frequency": {"infeed_loss_mw": round(loss, 1), "quasi_steady_deviation_mhz": round(-loss / FCR_MW_PER_HZ * 1000, 1),
                      "quasi_steady_hz": round(50.0 - loss / FCR_MW_PER_HZ, 3), "within_reference_incident": abs(loss) <= 3000.0,
                      "definition": ("Quasi-steady frequency after the sudden loss (MW of generation and imports lost minus load lost), with Continental Europe's "
                                     "FCR of 3,000 MW at 200 mHz (15,000 MW/Hz, SOGL); load self-regulation ignored. The nadir in the first seconds is lower and is not modelled. "
                                     "A loss within the 3,000 MW reference incident is covered by FCR without load shedding.")},
        "frequency_timeline": ({k: v for k, v in timeline.items() if k != "series"} | {"hour": ref["t"], "series_every_s": 1, "series": timeline["series"]})
        if timeline else None,
        "n1_margin": {"lines_above_pct": N1_SHARE_PCT, "base_lines": int(med("n1_lines_base")), "scenario_lines": int(med("n1_lines_scenario")),
                      "new_lines": int(med("n1_new_lines")),
                      "definition": f"Lines in BE, NL, LU and DE loaded above {N1_SHARE_PCT:g}% of their rating after redispatch (median hour): a proxy for lines that may not survive the next outage (N-1)."},
    }
    origin = "observed" if all(h["origin"] == "observed" for h in per_hour) else "stylised"
    return {
        "engine": VERSION, "data_origin": "model", "base_case": origin, "fleet": fleet()["version"], "duration_hours": hours, "hours": per_hour,
        "totals": totals, "per_hour_spread": spread, "new_binding_lines": out_lines, "physics": physics,
        "definition": ("Least-cost redispatch (linear DC optimal power flow, HiGHS) on observed hours: the scenario minus the base case of the same hour. "
                       "Energy and cost = the median hour x the duration; the spread over hours is P10-P50-P90 per hour."),
        "headline": _headline(totals, out_lines, hours, origin, physics),
        "assumptions": ASSUMPTIONS, "limitations": LIMITATIONS, "notes": notes,
        "tso_note": "Elia = plants in Belgium; 50Hertz = plants in north-east Germany and Hamburg (approximated by a box around the control area).",
    }


_CASES: dict[str, Case] = {}
_BASES: dict[str, dict] = {}


def _case(s: Snapshot, point_loads: list[dict]) -> Case:
    key = f"{s.origin}:{s.t}:{len(point_loads)}:{sum(p.get('mw', 0) for p in point_loads):.0f}"
    if key not in _CASES:
        if len(_CASES) > 24:
            _CASES.clear()
        _CASES[key] = build_case(s, point_loads)
    return _CASES[key]


def _solve_cached(s: Snapshot, case: Case, month: int | None) -> dict:
    key = f"{s.origin}:{s.t}:{id(case)}"
    if key not in _BASES:
        if len(_BASES) > 24:
            _BASES.clear()
        _BASES[key] = solve(case, None, month)
    return _BASES[key]


def _eur(v: float) -> str:
    return f"EUR {v / 1e6:,.2f}m" if abs(v) >= 1e5 else f"EUR {v:,.0f}"


def _headline(t: dict, lines: list[dict], hours: float, origin: str, physics: dict | None = None) -> str:
    parts = []
    u = (physics or {}).get("unserved_mw") or {}
    if u.get("without_backfeed", 0) >= 1 and u.get("without_backfeed", 0) - u.get("with_backfeed", 0) >= 1:
        parts.append(f"{u['with_backfeed']:,.0f} to {u['without_backfeed']:,.0f} MW of load cut off (the lower figure if the 150/70 kV grid picks up the rest)")
    elif t["unserved_mwh"] > 0:
        parts.append(f"{t['unserved_mwh']:,.0f} MWh of load not served")
    f = (physics or {}).get("frequency") or {}
    if abs(f.get("infeed_loss_mw", 0)) >= 50:
        parts.append(f"{f['infeed_loss_mw']:,.0f} MW lost at once, frequency about {f['quasi_steady_hz']:.3f} Hz after FCR "
                     + ("(within the 3,000 MW reference incident)" if f["within_reference_incident"] else "(beyond the 3,000 MW reference incident)"))
    if t["redispatch_mwh"] >= 1:
        parts.append(f"{t['redispatch_mwh']:,.0f} MWh of redispatch (about {_eur(t['redispatch_cost_eur'])})")
    else:
        parts.append("no extra redispatch needed")
    if t["curtailment_mwh"] >= 1:
        parts.append(f"{t['curtailment_mwh']:,.0f} MWh of wind and solar curtailed")
    if abs(t["co2_t"]) >= 1:
        parts.append(f"CO2 {t['co2_t']:+,.0f} t")
    if lines:
        parts.append(f"{len(lines)} more line{'s' if len(lines) != 1 else ''} at their limit")
    when = "observed hours of the last week" if origin == "observed" else "a stylised hour"
    return f"Over {hours:g} h ({when}): " + "; ".join(parts) + "."


# --------------------------------------------------------------------------- validation


def validate(db: Session | None, n_hours: int = 6) -> dict:
    """How close the base case is to what was measured: border flows (model market state vs observed physical flows)
    and how much redispatch the model needs to keep every line within its rating."""
    net = network()
    snaps = snapshots(db, n=n_hours)
    point_loads = load_allocation.data_centre_loads(load_allocation.data_centre_rows(db)) if db is not None else []
    hours, errs = [], {}
    for s in snaps:
        case = _case(s, point_loads)
        base = _solve_cached(s, case, int(s.t[5:7]))
        pre = base["pre_flows"]
        rating = base["rating"]
        lines = np.where(net.is_line & np.isfinite(rating))[0]
        over_pre = int((np.abs(pre[lines]) > rating[lines]).sum())
        border = {}
        if s.origin == "observed":
            for cc in OBSERVED:
                for nb, obs in s.flows.get(cc, {}).items():
                    if frozenset((cc, nb)) in HVDC or nb not in _modelled_countries():
                        continue
                    model = _border_flow(pre, cc, nb)
                    border[f"{nb}->{cc}"] = {"observed_mw": round(obs), "model_mw": round(model)}
                    errs.setdefault(f"{nb}->{cc}", []).append((obs, model))
        hours.append({"t": s.t, "label": s.label, "origin": s.origin, "lines_over_rating_before_redispatch": over_pre,
                      "lines_over_rating_after_redispatch": int((np.abs(base["flows"][lines]) > rating[lines] * 1.0001).sum()),
                      "redispatch_mw": round(base["redispatch_up_mw"]), "curtailment_mw": round(base["curtailment_mw"]), "shed_mw": round(base["shed_mw"]),
                      "redispatch_by_country_mw": {c: round(v) for c, v in base["redispatch_up_by_country_mw"].items()},
                      "countries": case.diagnostics["countries"], "balance_gap_mw": case.diagnostics["balance_gap_mw"], "border_flows": border,
                      "seconds": base["seconds"]})
    borders = {}
    for key, pairs in errs.items():
        o = np.array([p[0] for p in pairs])
        m = np.array([p[1] for p in pairs])
        sig = np.abs(o) >= 100
        borders[key] = {"hours": len(pairs), "mae_mw": round(float(np.abs(o - m).mean())), "observed_mean_abs_mw": round(float(np.abs(o).mean())),
                        "sign_agreement_pct": round(100 * float((np.sign(o[sig]) == np.sign(m[sig])).mean()), 0) if sig.any() else None}
    sign = [b["sign_agreement_pct"] for b in borders.values() if b["sign_agreement_pct"] is not None]
    return {
        "engine": VERSION, "data_origin": "model", "fleet": fleet()["version"], "hours": hours, "borders": borders,
        "summary": {
            "hours": len(hours), "base_case": hours[0]["origin"] if hours else None,
            "lines_over_rating_after_redispatch_max": max((h["lines_over_rating_after_redispatch"] for h in hours), default=None),
            "lines_over_rating_before_redispatch_median": float(np.median([h["lines_over_rating_before_redispatch"] for h in hours])) if hours else None,
            "border_sign_agreement_pct": round(float(np.mean(sign)), 0) if sign else None,
            "de_redispatch_mw_median": float(np.median([h["redispatch_by_country_mw"].get("DE", 0) for h in hours])) if hours else None,
        },
        "targets": {"lines_over_rating_after_redispatch": 0, "border_sign_agreement_pct": ">= 80",
                    "de_redispatch_reference_mw": "about 3,400 MW average (30.3 TWh in 2025, Bundesnetzagentur; all German congestion management)"},
        "definition": "Base-case checks: model flows on each border before redispatch vs observed physical flows (Energy-Charts / ENTSO-E), lines over their rating before and after redispatch, and the redispatch the model needs.",
    }


#: Typical ramp rates (% of rated power per minute) and minimum stable output (% of rating) by fuel: planning values
#: (Agora Energiewende "Flexibility in thermal power plants" 2017; IEA). For a time simulation, not for dispatch here.
RAMP_PCT_PER_MIN = {"nuclear": 2.0, "coal": 3.0, "gas": 8.0, "oil": 10.0, "hydro": 50.0, "biomass": 3.0, "other": 5.0,
                    "wind_onshore": 100.0, "wind_offshore": 100.0, "solar": 100.0, "storage": 100.0}
MIN_STABLE_PCT = {"nuclear": 50.0, "coal": 35.0, "gas": 40.0, "oil": 30.0, "hydro": 10.0, "biomass": 40.0, "other": 30.0,
                  "wind_onshore": 0.0, "wind_offshore": 0.0, "solar": 0.0, "storage": 0.0}
EXPORT_CONTRACT = "grid-timeline-input-v1"


def _r(a: np.ndarray, nd: int = 1) -> list[float]:
    return [round(float(v), nd) for v in a]


def export(params: dict, db: Session | None = None, n_hours: int = 6) -> dict:
    """Everything a time simulation needs for one scenario (``grid-timeline-input-v1``): the network, the generator rows
    with their dynamic parameters, the disruption resolved to network elements, and per observed hour the base and the
    scenario state (market response, redispatch, load shed, flows). Arrays are indexed like ``network.buses`` /
    ``network.lines`` / ``generators`` (position in the list, not the id)."""
    net = network()
    point_loads = load_allocation.data_centre_loads(load_allocation.data_centre_rows(db)) if db is not None else []
    snaps = snapshots(db, n=n_hours)
    tso = _bus_tso()
    hours = []
    gens = None
    ev_out = None
    for s in snaps:
        case = _case(s, point_loads)
        month = int(s.t[5:7]) if len(s.t) >= 7 else None
        base = _solve_cached(s, case, month)
        ev = to_event(params, case)
        scen = solve(case, ev, month)
        if gens is None:
            gens = [{"bus_index": int(case.g_bus[i]), "country": str(case.g_cc[i]), "group": str(case.g_group[i]), "capacity_mw": round(float(case.g_cap[i]), 1),
                     "marginal_cost_eur_mwh": MARGINAL_COST[case.g_group[i]], "inertia_h_s": dynamics.INERTIA_H_S.get(case.g_group[i], 0.0),
                     "ramp_pct_per_min": RAMP_PCT_PER_MIN.get(case.g_group[i], 5.0), "min_stable_pct": MIN_STABLE_PCT.get(case.g_group[i], 0.0),
                     "up_availability": UP_AVAILABILITY.get(case.g_group[i], 0.0)} for i in range(len(case.g_bus))]
            ev_out = {"open_branch_indices": sorted(int(k) for k in ev.open_branches), "lost_bus_indices": sorted(int(net.idx[b]) for b in ev.lost_buses if b in net.idx),
                      "capacity_lost_mw": {int(i): round(v, 1) for i, v in ev.cap_loss.items()}, "import_lost_mw": {int(b): round(v, 1) for b, v in ev.ext_loss.items()},
                      "extra_load_mw": {int(b): round(v, 1) for b, v in ev.extra_load.items()}, "rating_factor": {int(k): v for k, v in ev.rating_factor.items()},
                      "demand_factor": ev.demand_factor, "output_factor": ev.output_factor, "shared_loss_mw": ev.shared_loss_mw, "notes": ev.notes}
        hours.append({
            "t": s.t, "label": s.label, "origin": s.origin,
            "base": {"load_mw": _r(case.load), "import_mw": _r(case.ext), "p_mw": _r(case.g_p0), "redispatch_up_mw": _r(base["up"]), "redispatch_down_mw": _r(base["dn"]),
                     "flow_mw": _r(base["flows"]), "kinetic_energy_mws": round(dynamics.kinetic_energy_mws(case.g_group, case.g_p0))},
            "scenario": {"load_mw": _r(scen["load_after"]), "import_mw": _r(scen["ext_after"]), "p_market_mw": _r(scen["p_market"]), "capacity_mw": _r(scen["cap_after"]),
                         "redispatch_up_mw": _r(scen["up"]), "redispatch_down_mw": _r(scen["dn"]), "shed_mw": _r(scen["shed_bus"]),
                         "bus_lost": [bool(v) for v in scen["lost_bus"]], "flow_before_redispatch_mw": _r(scen["pre_flows"]), "flow_mw": _r(scen["flows"]),
                         "infeed_loss_mw": round(scen["infeed_loss_mw"], 1), "backfed_mw": round(scen["backfed_mw"], 1),
                         "unserved_mw": round(scen["shed_mw"] + scen["island_unserved_mw"], 1), "redispatch_eur_h": round(scen["redispatch_eur_h"])},
        })
    season = {m: (WINTER_RATING if m in (11, 12, 1, 2, 3) else 1.0) for m in range(1, 13)}
    return {
        "contract": EXPORT_CONTRACT, "engine": VERSION, "data_origin": "model", "params": params, "base_mva": BASE_MVA, "f0_hz": dynamics.F0,
        "network": {
            "source": "PyPSA-Eur OSM prebuilt network (grid-osm-v1, ODbL)",
            "buses": [{"id": int(b), "name": net.buses[b]["name"], "country": net.buses[b].get("country"), "tso": str(tso[i]), "kv": net.buses[b].get("kv"),
                       "lat": net.buses[b]["lat"], "lon": net.buses[b]["lon"]} for i, b in enumerate(net.bus_ids)],
            "branches": [net.branch_info(k) | {"from_index": int(net.f[k]), "to_index": int(net.t[k]), "x_pu": round(float(net.x[k]), 6),
                                               "limited": bool(np.isfinite(net.rating[k]) and (net.country[net.f[k]] in CORE or net.country[net.t[k]] in CORE))}
                         for k in range(net.m)],
            "hvdc_links": [{"from_index": int(a), "to_index": int(b), "mw": mw, "name": name} for a, b, mw, name in _links()],
            "rating_season_factor_by_month": season,
        },
        "generators": gens or [], "event": ev_out, "hours": hours,
        "reserves": {"fcr_mw": dynamics.FCR_MW, "fcr_full_at_hz": dynamics.FCR_FULL_HZ, "fcr_full_within_s": 30, "afrr_full_activation_s": dynamics.AFRR_FAT_S,
                     "mfrr_full_activation_s": dynamics.MFRR_FAT_S, "load_self_regulation_per_hz": dynamics.LOAD_SELF_REG_PER_HZ,
                     "continental_europe_load_mw": dynamics.CE_LOAD_MW, "ufls_starts_hz": dynamics.UFLS_HZ,
                     "sources": "SOGL (EU) 2017/1485 Annex V and Art. 153-158; NC ER (EU) 2017/2196; PICASSO/MARI FAT 5 / 12.5 min"},
        "units": {"power": "MW", "flow": "MW, positive from from_index to to_index", "x_pu": f"per unit on {BASE_MVA:g} MVA", "inertia_h_s": "s on rated MVA",
                  "kinetic_energy_mws": "MWs (H x MVA online)", "ramp": "% of rated power per minute"},
        "assumptions": ASSUMPTIONS + dynamics.ASSUMPTIONS, "limitations": LIMITATIONS,
    }


def live_validation() -> dict | None:
    """The last ``validate`` run on measured hours (GitHub Actions, ``grid_validation_live.json``), or None."""
    f = Path(__file__).resolve().parents[1] / "infra" / "data" / "grid_validation_live.json"
    return json.loads(f.read_text()) if f.exists() else None


def _border_flow(flows: np.ndarray, cc: str, nb: str) -> float:
    """Model flow from ``nb`` into ``cc`` on the AC tie lines between them (MW, positive = import into cc)."""
    net = network()
    tot = 0.0
    for k in range(net.m):
        a, b = net.country[net.f[k]], net.country[net.t[k]]
        if a == nb and b == cc:
            tot += flows[k]
        elif a == cc and b == nb:
            tot -= flows[k]
    return tot
