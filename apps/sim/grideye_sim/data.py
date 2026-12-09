"""Inputs: hourly load and renewable output (Energy-Charts, live), and the thermal fleet (WRI plants, calibrated).

Calibration of the 2021 WRI fleet against this week's observed output: a fuel that produced (almost) nothing
in a zone is treated as retired there (e.g. German nuclear since 2023). Nuclear runs whenever it is available,
so its capacity is this week's peak + 5%. Other thermal fuels get 85% of the WRI figure (availability), but
not below 60% of it and never below the observed peak + 25% (WRI omits units under 50 MW and newer plants),
so a low-wind scenario can call on plants a windy week did not need. Each real plant keeps its share.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pandas as pd

from .config import WRI_FUEL, ZONES

BASE_URL = "https://api.energy-charts.info"
PLANTS_FILE = Path(__file__).resolve().parents[2] / "api" / "app" / "reference" / "power_plants.json"
FLEET_FILE = Path(__file__).resolve().parents[2] / "api" / "app" / "infra" / "data" / "fleet.json"
#: powerplantmatching fuel groups -> the WRI-style names the model uses.
PPM_FUEL = {"nuclear": "Nuclear", "coal": "Coal", "gas": "Gas", "oil": "Oil", "biomass": "Biomass", "hydro": "Hydro"}
#: Energy-Charts neighbour names in ``cbpf`` -> zone.
CBPF_NAMES = {"belgium": "BE", "germany": "DE", "netherlands": "NL", "france": "FR", "great britain": "GB", "united kingdom": "GB"}


def classify(upstream: str) -> str | None:
    n = upstream.lower()
    if n == "load":
        return "load"
    if "cross border" in n or "consumption" in n or "residual" in n or "share" in n:
        return None
    if "battery" in n or "pumped" in n:
        return None  # storage is not modelled in v1
    for needle, group in (("nuclear", "nuclear"), ("lignite", "coal"), ("hard coal", "coal"), ("coal-derived", "gas"), ("gas", "gas"), ("oil", "oil"),
                          ("wind offshore", "wind_offshore"), ("wind onshore", "wind_onshore"), ("solar", "solar"), ("hydro", "hydro"),
                          ("biomass", "biomass"), ("geothermal", "other"), ("waste", "other")):
        if needle in n:
            return group
    return "other"


def hourly_frame(payload: dict) -> pd.DataFrame:
    """Energy-Charts public_power payload -> hourly mean MW by group (UTC index). Nulls stay gaps."""
    secs = payload.get("unix_seconds") or []
    cols: dict[str, pd.Series] = {}
    idx = pd.to_datetime(secs, unit="s", utc=True)
    for pt in payload.get("production_types") or []:
        g = classify(pt.get("name", ""))
        if g is None:
            continue
        s = pd.Series(pd.to_numeric(pd.Series(pt.get("data") or [], dtype="float64"), errors="coerce").values, index=idx[: len(pt.get("data") or [])])
        cols[g] = cols[g].add(s, fill_value=0) if g in cols else s
    if not cols:
        return pd.DataFrame()
    return pd.DataFrame(cols).resample("1h").mean()


def hourly_price(payload: dict) -> pd.Series:
    idx = pd.to_datetime(payload.get("unix_seconds") or [], unit="s", utc=True)
    return pd.Series(payload.get("price") or [], index=idx, dtype="float64").resample("1h").mean()


def _get(client: httpx.Client, path: str, params: dict) -> dict:
    for attempt in range(4):
        r = client.get(f"{BASE_URL}{path}", params=params)
        if r.status_code == 429 and attempt < 3:
            time.sleep(5 * (attempt + 1))
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError("unreachable")


@dataclass
class Inputs:
    start: datetime
    end: datetime
    series: dict[str, pd.DataFrame]  # zone -> hourly MW by group (incl. load)
    prices: dict[str, pd.Series]  # zone -> observed day-ahead EUR/MWh
    plants: list[dict]  # plants in modelled zones (powerplantmatching units, WRI as fallback)
    notes: list[str] = field(default_factory=list)
    flows: dict[str, pd.Series] = field(default_factory=dict)  # "A>B" -> hourly MW from A into B (Energy-Charts cbpf)
    ntc: dict[str, float] = field(default_factory=dict)  # "A>B" -> MW (ENTSO-E day-ahead NTC, max over the period)


def fetch(days: int = 7, now: datetime | None = None) -> Inputs:
    end = (now or datetime.now(UTC)).replace(minute=0, second=0, microsecond=0)
    start = end - timedelta(days=days)
    series, prices, notes = {}, {}, []
    flows: dict[str, pd.Series] = {}
    with httpx.Client(timeout=60, headers={"User-Agent": "GRIDEYE-sim/1.0"}) as c:
        for z, (_, code, bzn, _, _) in ZONES.items():
            if not code:
                continue
            try:
                series[z] = hourly_frame(_get(c, "/public_power", {"country": code, "start": start.isoformat(), "end": end.isoformat()}))
            except Exception as e:  # noqa: BLE001 - a zone without data is dropped and reported, the run continues
                notes.append(f"{z}: generation/load fetch failed ({type(e).__name__}); zone left out")
                continue
            try:
                prices[z] = hourly_price(_get(c, "/price", {"bzn": bzn, "start": start.isoformat(), "end": end.isoformat()}))
            except Exception as e:  # noqa: BLE001
                notes.append(f"{z}: price fetch failed ({type(e).__name__}); no calibration check for this zone")
            try:
                for k, v in hourly_flows(z, _get(c, "/cbpf", {"country": code, "start": start.isoformat(), "end": end.isoformat()})).items():
                    flows[k] = v
            except Exception as e:  # noqa: BLE001
                notes.append(f"{z}: cross-border flow fetch failed ({type(e).__name__}); its links keep their default capacity")
    ntc, ntc_notes = fetch_ntc(start, end)
    return Inputs(start, end, series, prices, load_plants(), notes + ntc_notes, flows, ntc)


def hourly_flows(zone: str, payload: dict) -> dict[str, pd.Series]:
    """Energy-Charts ``cbpf`` (GW, positive = import into ``zone``) -> {"NB>ZONE": hourly MW}."""
    idx = pd.to_datetime(payload.get("unix_seconds") or [], unit="s", utc=True)
    out = {}
    for entry in payload.get("countries") or []:
        nb = CBPF_NAMES.get(str(entry.get("name") or "").strip().lower())
        if not nb or nb == zone:
            continue
        s = pd.Series(pd.to_numeric(pd.Series(entry.get("data") or [], dtype="float64"), errors="coerce").values, index=idx[: len(entry.get("data") or [])]) * 1000
        out[f"{nb}>{zone}"] = s.resample("1h").mean()
    return out


#: ENTSO-E bidding zones for day-ahead NTC (document A61, contract A01).
ENTSOE_ZONES = {"BE": "10YBE----------2", "NL": "10YNL----------L", "FR": "10YFR-RTE------C", "DE": "10Y1001A1001A82H", "GB": "10YGB----------A"}


def fetch_ntc(start: datetime, end: datetime) -> tuple[dict[str, float], list[str]]:
    """Day-ahead NTC per border direction from the ENTSO-E Transparency Platform (A61), the largest value in the period.
    Needs ENTSOE_API_TOKEN; without it nothing is fetched and the observed flows are used instead."""
    import os
    import xml.etree.ElementTree as ET

    token = os.environ.get("ENTSOE_API_TOKEN") or os.environ.get("ENTSOE_API_KEY")
    if not token:
        return {}, ["ENTSO-E NTC: no ENTSOE_API_TOKEN, so link capacities come from observed flows"]
    from .config import LINKS

    out, notes = {}, []
    fmt = "%Y%m%d%H00"
    with httpx.Client(timeout=60, headers={"User-Agent": "GRIDEYE-sim/2.0"}) as c:
        for _key, a, b, _cap, _kind, _ in LINKS:
            for x, y in ((a, b), (b, a)):
                if x not in ENTSOE_ZONES or y not in ENTSOE_ZONES:
                    continue
                try:
                    r = c.get("https://web-api.tp.entsoe.eu/api", params={"securityToken": token, "documentType": "A61", "contract_MarketAgreement.Type": "A01",
                                                                           "in_Domain": ENTSOE_ZONES[y], "out_Domain": ENTSOE_ZONES[x],
                                                                           "periodStart": start.strftime(fmt), "periodEnd": end.strftime(fmt)})
                    if r.status_code != 200:
                        continue
                    vals = [float(el.text) for el in ET.fromstring(r.content).iter() if el.tag.endswith("quantity") and el.text]
                    if vals:
                        out[f"{x}>{y}"] = max(vals)
                except Exception as e:  # noqa: BLE001 - one border without NTC falls back to observed flows
                    notes.append(f"ENTSO-E NTC {x}>{y}: {type(e).__name__}")
                time.sleep(0.3)
    notes.append(f"ENTSO-E NTC: {len(out)} border directions")
    return out, notes


def link_capacities(inp: Inputs) -> dict[str, dict]:
    """Capacity per link and direction (MW): ENTSO-E NTC, else the largest observed physical flow (at least half the
    rounded public figure, since a calm week under-uses a border), else the rounded public figure."""
    from .config import LINKS

    caps = {}
    for key, a, b, cap, _kind, _ in LINKS:
        row = {}
        for x, y, name in ((a, b, "forward"), (b, a, "reverse")):
            if f"{x}>{y}" in inp.ntc:
                row[name], row[f"{name}_source"] = inp.ntc[f"{x}>{y}"], "ENTSO-E day-ahead NTC (A61), largest value in the period"
                continue
            f1 = inp.flows.get(f"{x}>{y}")  # x exports into y, seen from y
            f2 = inp.flows.get(f"{y}>{x}")  # seen from x: negative = export from x
            peaks = [float(s.max()) for s in [f1] if s is not None and s.notna().any()] + [float(-s.min()) for s in [f2] if s is not None and s.notna().any()]
            if peaks and max(peaks) > 0:
                row[name], row[f"{name}_source"] = max(max(peaks), 0.5 * cap), "largest physical flow observed in the period (Energy-Charts), at least half the public figure"
            else:
                row[name], row[f"{name}_source"] = cap, "rounded public figure"
        caps[key] = row
    return caps


def load_plants(path: Path = PLANTS_FILE, fleet: Path = FLEET_FILE) -> list[dict]:
    """Plants of 100 MW and more from powerplantmatching (``fleet-ppm-v1``, with retirements); WRI 2021 if that file is missing."""
    if fleet.exists():
        units = json.loads(fleet.read_text()).get("units", [])
        out = [{"id": f"ppm-{i}", "name": u["name"], "country": u["country"], "fuel": PPM_FUEL[u["group"]], "capacity_mw": u["mw"], "lat": u["lat"], "lon": u["lon"]}
               for i, u in enumerate(units) if u["country"] in ZONES and u["group"] in PPM_FUEL]
        if out:
            return out
    data = json.loads(path.read_text())
    return [p for p in data["plants"] if p["country"] in ZONES and p["fuel"] in WRI_FUEL]


def calibrate_fleet(plants: list[dict], observed: pd.DataFrame | None, zone: str) -> tuple[list[dict], dict]:
    """Scale a zone's WRI plants per fuel to what this week's data shows. Returns plants (with p_nom) and a report."""
    out, report = [], {}
    by_fuel: dict[str, list[dict]] = {}
    for p in plants:
        if p["country"] == zone:
            by_fuel.setdefault(WRI_FUEL[p["fuel"]], []).append(p)
    for fuel, ps in by_fuel.items():
        wri = sum(p["capacity_mw"] for p in ps)
        if observed is None or observed.empty or fuel not in ("nuclear", "coal", "gas", "oil"):
            factor, why = 1.0, "WRI capacity (no observed series used)"
        else:
            peak = float(observed[fuel].max()) if fuel in observed and observed[fuel].notna().any() else 0.0
            if peak < 0.02 * wri:
                factor, why = 0.0, f"no output this week (peak {peak:.0f} MW): treated as retired/unavailable"
            else:
                if fuel == "nuclear":  # runs whenever available, so this week's peak is the available fleet
                    cap, rule = 1.05 * peak, "nuclear runs when available: observed peak + 5%"
                else:
                    cap, rule = max(1.25 * peak, min(0.85 * wri, max(1.25 * peak, 0.6 * wri))), "85% of WRI, at least 60% of WRI and at least the observed peak + 25%"
                factor, why = cap / wri, f"observed peak {peak:.0f} MW, WRI lists {wri:.0f} MW; model {cap:.0f} MW ({rule})"
        report[fuel] = {"wri_mw": round(wri), "model_mw": round(wri * factor), "reason": why}
        out += [{**p, "fuel_model": fuel, "p_nom": p["capacity_mw"] * factor} for p in ps if factor > 0]
    return out, report
