"""Build ``app/infra/data/fleet.json`` (``fleet-ppm-v1``) from the powerplantmatching plant list.

powerplantmatching is the plant database PyPSA-Eur uses. It merges ENTSO-E, OPSD, MaStR, GEM, JRC and other
sources and carries commissioning and retirement years, so plants closed since 2021 (German nuclear, Belgian
Doel 3 / Tihange 2) drop out, which the WRI 2021 list used by ``dcflow-gridkit`` cannot do.

Each plant is attached to the nearest 220-380 kV substation of the GridKit model in its own country (60 km for
onshore plants, 250 km for offshore wind, which lands at a coastal substation), and capacity is summed per
substation and Energy-Charts fuel group. Units of 100 MW and more keep their name, so a plant outage can be found.

Usage (from apps/api):
    curl -L -o /tmp/powerplants.csv https://raw.githubusercontent.com/PyPSA/powerplantmatching/master/powerplants.csv
    python scripts/build_fleet.py /tmp/powerplants.csv
"""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.infra.network import network  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "app" / "infra" / "data" / "fleet.json"
AS_OF_YEAR = 2026
COUNTRIES = {"Belgium": "BE", "Germany": "DE", "Netherlands": "NL", "France": "FR", "Luxembourg": "LU", "Switzerland": "CH", "Austria": "AT",
             "Czechia": "CZ", "Czech Republic": "CZ", "Poland": "PL", "Denmark": "DK"}
#: Closures that powerplantmatching does not carry yet (checked by hand, public announcements by the operator).
RETIRED = {("BE", "Doel 1"): "2025-02", ("BE", "Doel 2"): "2025-11", ("BE", "Tihange 1"): "2025-09"}


def group(fuel: str, tech: str) -> str | None:
    tech = (tech or "").lower()
    if fuel == "Nuclear":
        return "nuclear"
    if fuel in ("Hard Coal", "Lignite"):
        return "coal"
    if fuel == "Natural Gas":
        return "gas"
    if fuel == "Oil":
        return "oil"
    if fuel == "Hydro":
        return "storage" if "pumped" in tech else "hydro"
    if fuel == "Battery":
        return "storage"
    if fuel in ("Solid Biomass", "Biogas"):
        return "biomass"
    if fuel == "Wind":
        return "wind_offshore" if "offshore" in tech else "wind_onshore"
    if fuel == "Solar":
        return "solar"
    if fuel in ("Waste", "Geothermal", "Other"):
        return "other"
    return None  # heat, hydrogen and mechanical storage: not electricity generation in this model


def main(csv: str) -> None:
    net = network()
    d = pd.read_csv(csv, low_memory=False)
    d["cc"] = d["Country"].map(COUNTRIES)
    d = d[d["cc"].notna() & d["lat"].notna() & d["lon"].notna()]
    d = d[(d["DateOut"].isna() | (d["DateOut"] > AS_OF_YEAR)) & (d["DateIn"].isna() | (d["DateIn"] <= AS_OF_YEAR))]
    d["group"] = [group(f, t) for f, t in zip(d["Fueltype"], d["Technology"].fillna(""), strict=True)]
    d = d[d["group"].notna() & (d["Capacity"] > 0)]
    d = d[[(cc, n) not in RETIRED for cc, n in zip(d["cc"], d["Name"].astype(str), strict=True)]]

    bus_rows: dict[tuple[int, str], float] = {}
    units: list[dict] = []
    unplaced: dict[str, float] = {}
    for cc, sub in d.groupby("cc"):
        ids = np.array([b for b in net.bus_ids if (net.buses[b].get("country") or "") == cc])
        if not len(ids):
            continue
        blat = np.radians([net.buses[b]["lat"] for b in ids])
        blon = np.radians([net.buses[b]["lon"] for b in ids])
        plat, plon = np.radians(sub["lat"].to_numpy(float)), np.radians(sub["lon"].to_numpy(float))
        for s in range(0, len(sub), 5000):  # haversine in chunks (MaStR has ~260k German rows)
            la, lo = plat[s:s + 5000, None], plon[s:s + 5000, None]
            a = np.sin((blat - la) / 2) ** 2 + np.cos(la) * np.cos(blat) * np.sin((blon - lo) / 2) ** 2
            dist = 12742 * np.arcsin(np.sqrt(a))
            best = dist.argmin(axis=1)
            dmin = dist[np.arange(len(best)), best]
            for (_, r), b, km in zip(sub.iloc[s:s + 5000].iterrows(), ids[best], dmin, strict=True):
                limit = 250.0 if r["group"] == "wind_offshore" else 60.0
                if km > limit:
                    unplaced[r["group"]] = unplaced.get(r["group"], 0.0) + float(r["Capacity"])
                    continue
                key = (int(b), r["group"])
                bus_rows[key] = bus_rows.get(key, 0.0) + float(r["Capacity"])
                if r["Capacity"] >= 100 and r["group"] in ("nuclear", "coal", "gas", "oil", "hydro", "storage", "biomass", "wind_offshore"):
                    units.append({"name": str(r["Name"]), "country": cc, "group": r["group"], "mw": round(float(r["Capacity"]), 1), "bus": int(b),
                                  "lat": round(float(r["lat"]), 4), "lon": round(float(r["lon"]), 4)})
    gens = [{"bus": b, "country": net.buses[b].get("country"), "group": g, "mw": round(mw, 1)} for (b, g), mw in sorted(bus_rows.items())]
    totals: dict[str, dict[str, float]] = {}
    for g in gens:
        totals.setdefault(g["country"], {}).setdefault(g["group"], 0.0)
        totals[g["country"]][g["group"]] += g["mw"]
    out = {"version": "fleet-ppm-v1", "built": datetime.now(UTC).strftime("%Y-%m-%d"), "as_of_year": AS_OF_YEAR,
           "source": "powerplantmatching (PyPSA), https://github.com/PyPSA/powerplantmatching: merged ENTSO-E, OPSD, MaStR, GEM, JRC and other plant lists",
           "license": "powerplantmatching code GPL-3.0; the merged source datasets keep their own licences (see the powerplantmatching documentation)",
           "manual_retirements": {f"{cc} {n}": when for (cc, n), when in RETIRED.items()},
           "unplaced_mw": {k: round(v) for k, v in unplaced.items()},
           "totals_mw": {cc: {g: round(v) for g, v in sorted(t.items())} for cc, t in sorted(totals.items())},
           "generators": gens, "units": sorted(units, key=lambda u: (u["country"], -u["mw"]))}
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(gens)} bus/fuel rows, {len(units)} named units -> {OUT} ({OUT.stat().st_size / 1e3:.0f} kB)")
    print(json.dumps(out["totals_mw"], indent=0)[:3000])


if __name__ == "__main__":
    main(sys.argv[1])
