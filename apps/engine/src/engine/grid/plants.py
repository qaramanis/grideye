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
PLANTS_SOURCE = "WRI Global Power Plant Database v1.3.0 (CC BY 4.0, data to 2021)"
PLANT_MAX_KM = 60.0


@dataclass(frozen=True, slots=True)
class Plant:
    id: str
    name: str
    fuel: str
    mw: float
    bus: int
    country: str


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
                )
            )
    return tuple(out)


def plant_names() -> frozenset[str]:
    return frozenset(p.name for p in attached_plants())
