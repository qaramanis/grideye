"""Power plants of the grid model (WRI Global Power Plant Database, CC BY 4.0, data to 2021).

Port of the reference project's `reference/plants.py` and of `_plants()` in `risk/simulate.py`
(TASKS.md T5.7). Each plant attaches to the nearest substation of the model in its own country,
when one is within `PLANT_MAX_KM`.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, cast

from engine.grid.network import DATA_DIR, km, network

PLANTS_FILE = DATA_DIR / "power_plants.json"
PLANTS_SOURCE = (
    "WRI Global Power Plant Database v1.3.0 (CC BY 4.0, data to 2021), capacities calibrated to "
    "the 2026 fleet (fleet-calibration-v1)"
)
PLANT_MAX_KM = 60.0

FLEET_CALIBRATION_VERSION = "fleet-calibration-v1"
#: Plants whose WRI entry is out of date, with the capacity in service in 2026 (MW). WRI gives
#: one entry for a whole site: "DOEL 4" holds Doel 1-4 (2,910 MW) and "TIHANGE 3" holds Tihange
#: 2 and 3. Doel 1, 2, 3 and Tihange 1, 2 are closed (2022-2025); Doel 4 and Tihange 3 run under
#: the lifetime extension to 2035. The names stay, so that specs that name them still validate.
CAPACITY_OVERRIDES_MW: dict[str, tuple[float, str]] = {
    "DOEL 4": (1038.0, "Doel 4 only; Doel 1-3 closed 2022-2025 (Engie Electrabel, FANC)"),
    "TIHANGE 3": (1038.0, "Tihange 3 only; Tihange 2 closed 2023 (Engie Electrabel, FANC)"),
    "TIHANGE 1N": (0.0, "Tihange 1 closed on 30 September 2025 (Engie Electrabel)"),
}
#: Installed capacity by country and fuel in 2026 (MW), from powerplantmatching (PyPSA; merged
#: ENTSO-E, OPSD, MaStR, GEM and JRC lists), mapped to the WRI fuels. Each WRI plant of that
#: country and fuel is scaled so that the total matches; the positions stay those of WRI. Zero
#: means the fuel has left the system (German nuclear exit on 15 April 2023, Belgian coal 2016).
FLEET_2026_MW: dict[str, dict[str, float]] = {
    "BE": {
        "Nuclear": 2076.0,
        "Coal": 0.0,
        "Gas": 6431.0,
        "Oil": 160.0,
        "Hydro": 1380.0,
        "Wind": 4476.0,
        "Solar": 944.0,
        "Biomass": 113.0,
    },
    "DE": {
        "Nuclear": 0.0,
        "Coal": 38384.0,
        "Gas": 37121.0,
        "Oil": 6881.0,
        "Hydro": 4565.0,
        "Wind": 91937.0,
        "Solar": 72016.0,
        "Biomass": 8300.0,
    },
    "NL": {
        "Nuclear": 515.0,
        "Coal": 4706.0,
        "Gas": 15562.0,
        "Oil": 107.0,
        "Wind": 12148.0,
        "Solar": 7365.0,
        "Biomass": 877.0,
    },
    "FR": {
        "Nuclear": 65690.0,
        "Coal": 2362.0,
        "Gas": 9186.0,
        "Oil": 1742.0,
        "Hydro": 15568.0,
        "Wind": 27017.0,
        "Solar": 12961.0,
        "Biomass": 481.0,
    },
}
FLEET_SOURCE = (
    "powerplantmatching (PyPSA, 2026 build; MIT code, data under the licences of its sources): "
    "installed capacity by country and fuel. Belgian hydro includes Coo-Trois-Ponts pumped storage."
)


@dataclass(frozen=True, slots=True)
class Plant:
    id: str
    name: str
    fuel: str
    mw: float
    bus: int
    country: str
    #: The position of the plant in the plant list (WRI), for the map (`flow-field-v1`).
    lat: float = 0.0
    lon: float = 0.0


@lru_cache(maxsize=1)
def attached_plants() -> tuple[Plant, ...]:
    """The plants that have a substation of the synchronous model within `PLANT_MAX_KM`."""
    net = network()
    data = cast(dict[str, Any], json.loads(PLANTS_FILE.read_text(encoding="utf-8")))
    by_cc: dict[str, list[int]] = {}
    for b in net.bus_ids:
        by_cc.setdefault(net.buses[b]["country"] or "", []).append(b)
    out: list[Plant] = []
    for p in data["plants"]:
        best, best_d = None, PLANT_MAX_KM
        for b in by_cc.get(p["country"], []):
            bus = net.buses[b]
            d = km(float(p["lat"]), float(p["lon"]), bus["lat"], bus["lon"])
            if d < best_d:
                best, best_d = b, d
        if best is not None:
            out.append(
                Plant(
                    id=str(p["id"]),
                    name=str(p["name"]),
                    fuel=str(p["fuel"]),
                    mw=float(p["capacity_mw"]),
                    bus=best,
                    country=str(p["country"]),
                    lat=float(p["lat"]),
                    lon=float(p["lon"]),
                )
            )
    return _calibrate(out)


def _calibrate(plants: list[Plant]) -> tuple[Plant, ...]:
    """`fleet-calibration-v1`: named overrides first, then each (country, fuel) of
    `FLEET_2026_MW` scaled to its 2026 total over the plants that have no override."""
    fixed = {p.id for p in plants if p.name in CAPACITY_OVERRIDES_MW}
    mw = {p.id: CAPACITY_OVERRIDES_MW[p.name][0] if p.id in fixed else p.mw for p in plants}
    for cc, fuels in FLEET_2026_MW.items():
        for fuel, total in fuels.items():
            group = [p for p in plants if p.country == cc and p.fuel == fuel]
            free = [p for p in group if p.id not in fixed]
            have = sum(p.mw for p in free)
            target = total - sum(mw[p.id] for p in group if p.id in fixed)
            if not free or have <= 0:
                continue
            scale = max(0.0, target) / have
            for p in free:
                mw[p.id] = p.mw * scale
    return tuple(
        Plant(
            id=p.id,
            name=p.name,
            fuel=p.fuel,
            mw=round(mw[p.id], 1),
            bus=p.bus,
            country=p.country,
            lat=p.lat,
            lon=p.lon,
        )
        for p in plants
    )


def plant_names() -> frozenset[str]:
    return frozenset(p.name for p in attached_plants())
