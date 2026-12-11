#!/usr/bin/env python3
"""Hydro, pumped-storage and battery capacity for the engine (`hydro-storage-v1`).

Writes `apps/engine/src/engine/grid/data/hydro_storage_2026.json` from two public sources:

1. ENTSO-E Transparency Platform (needs `ENTSOE_API_TOKEN`):
   - 14.1.A installed capacity per production type (A68) for 2026, for BE, DE, FR and NL:
     B10 hydro pumped storage, B11 hydro run-of-river, B12 hydro water reservoir, B25 energy
     storage (batteries);
   - 14.1.B installed capacity per production unit (A71) for 2026, for the bidding zones BE,
     DE-LU, FR and NL (units of 100 MW or more): the same four types.
   ENTSO-E gives MW only. It gives no stored energy (MWh) for a unit.
2. Fluvius open data, dataset `1_22-energieopslagsystemen-gekoppeld-op-distributienet`: the
   storage systems on the Fluvius distribution grid (Flanders), summed by voltage level and
   technology, with their energy (kWh) and power (kVA).

Usage (from the repository root):

    ENTSOE_API_TOKEN=... python3 data/scripts/download_hydro_storage_capacity.py

The script uses only the Python standard library. It sends no personal data.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps/engine/src/engine/grid/data/hydro_storage_2026.json"
USER_AGENT = "grideye-data-script/1.0 (hackathon prototype)"
ENTSOE_API = "https://web-api.tp.entsoe.eu/api"
FLUVIUS_API = (
    "https://opendata.fluvius.be/api/explore/v2.1/catalog/datasets/"
    "1_22-energieopslagsystemen-gekoppeld-op-distributienet/records"
)
#: The year 2026 in CET, as ENTSO-E publishes yearly values.
PERIOD = ("202512312300", "202612312300")
#: Country areas for A68 and bidding zones for A71 (DE has unit data only for DE-LU).
A68_AREAS = {
    "BE": "10YBE----------2",
    "DE": "10Y1001A1001A83F",
    "FR": "10YFR-RTE------C",
    "NL": "10YNL----------L",
}
A71_ZONES = {
    "BE": "10YBE----------2",
    "DE-LU": "10Y1001A1001A82H",
    "FR": "10YFR-RTE------C",
    "NL": "10YNL----------L",
}
PSR_TYPES = {
    "B10": "Hydro Pumped Storage",
    "B11": "Hydro Run-of-river and poundage",
    "B12": "Hydro Water Reservoir",
    "B25": "Energy storage",
}


def _get(url: str, params: dict[str, str]) -> bytes:
    req = urllib.request.Request(
        f"{url}?{urllib.parse.urlencode(params)}", headers={"User-Agent": USER_AGENT}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310 (fixed https hosts)
        return bytes(resp.read())


def _entsoe(token: str, params: dict[str, str]) -> ET.Element:
    body = _get(ENTSOE_API, {"securityToken": token, **params})
    root = ET.fromstring(body)  # noqa: S314 (ENTSO-E API response)
    if root.tag.endswith("Acknowledgement_MarketDocument"):
        text = " ".join(t.text or "" for t in root.iter() if t.tag.endswith("text"))
        raise RuntimeError(f"ENTSO-E gave no data for {params}: {text}")
    return root


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, name: str) -> ET.Element | None:
    for c in el.iter():
        if _local(c.tag) == name:
            return c
    return None


def _text(el: ET.Element, name: str) -> str | None:
    c = _child(el, name)
    return c.text if c is not None else None


def _last_quantity(ts: ET.Element) -> float:
    """The value of the newest period of a yearly time series."""
    periods = [p for p in ts.iter() if _local(p.tag) == "Period"]
    newest = max(periods, key=lambda p: _text(p, "start") or "")
    return float(_text(newest, "quantity") or 0.0)


def country_totals(token: str) -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = {}
    for cc, area in A68_AREAS.items():
        root = _entsoe(
            token,
            {
                "documentType": "A68",
                "processType": "A33",
                "in_Domain": area,
                "periodStart": PERIOD[0],
                "periodEnd": PERIOD[1],
            },
        )
        row: dict[str, float] = {}
        for ts in (e for e in root.iter() if _local(e.tag) == "TimeSeries"):
            psr = _text(ts, "psrType")
            if psr in PSR_TYPES:
                row[psr] = _last_quantity(ts)
        out[cc] = row
        time.sleep(1.0)
    return out


def units(token: str) -> list[dict[str, object]]:
    out: dict[str, dict[str, object]] = {}
    for zone, area in A71_ZONES.items():
        root = _entsoe(
            token,
            {
                "documentType": "A71",
                "processType": "A33",
                "in_Domain": area,
                "periodStart": PERIOD[0],
                "periodEnd": PERIOD[1],
            },
        )
        for ts in (e for e in root.iter() if _local(e.tag) == "TimeSeries"):
            psr = _text(ts, "psrType")
            eic = _text(ts, "registeredResource.mRID")
            if psr not in PSR_TYPES or not eic:
                continue
            out[eic] = {
                "eic": eic,
                "name": _text(ts, "registeredResource.name"),
                "zone": zone,
                "psr_type": psr,
                "mw": _last_quantity(ts),
            }
        time.sleep(1.0)
    return sorted(out.values(), key=lambda u: (str(u["zone"]), str(u["psr_type"]), -float(u["mw"])))  # type: ignore[arg-type]


def fluvius_storage() -> list[dict[str, object]]:
    body = _get(
        FLUVIUS_API,
        {
            "select": (
                "spanningsniveau_aansluiting, type_technologie, count(*) as systems, "
                "sum(capaciteit_kwh) as energy_kwh, sum(geinstalleerd_productievermogen_kva) "
                "as power_kva"
            ),
            "group_by": "spanningsniveau_aansluiting, type_technologie",
            "limit": "100",
        },
    )
    rows = json.loads(body)["results"]
    return [
        {
            "voltage_level": r["spanningsniveau_aansluiting"],
            "technology": r["type_technologie"],
            "systems": r["systems"],
            "energy_kwh": round(float(r["energy_kwh"] or 0.0), 2),
            "power_kva": round(float(r["power_kva"] or 0.0), 2),
        }
        for r in rows
    ]


def main() -> int:
    token = os.environ.get("ENTSOE_API_TOKEN", "")
    if not token:
        print("ENTSOE_API_TOKEN is not set", file=sys.stderr)
        return 1
    doc = {
        "version": "hydro-storage-v1",
        "fetched_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "year": 2026,
        "psr_types": PSR_TYPES,
        "sources": {
            "entsoe_a68": (
                "ENTSO-E Transparency Platform, 14.1.A Installed Capacity per Production Type "
                "(A68), year 2026"
            ),
            "entsoe_a71": (
                "ENTSO-E Transparency Platform, 14.1.B Installed Capacity per Production Unit "
                "(A71), year 2026, units of 100 MW or more"
            ),
            "fluvius": (
                "Fluvius open data, 1_22 Energieopslagsystemen die gekoppeld zijn aan het "
                "distributienet (Open data license - FLUVIUS, "
                "https://opendata.fluvius.be/p/licentieopendatafluvius)"
            ),
        },
        "attribution": "Source: ENTSO-E Transparency Platform; Fluvius open data.",
        "country_totals_mw": country_totals(token),
        "units": units(token),
        "fluvius_storage": fluvius_storage(),
    }
    OUT.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(doc['units'])} units")  # type: ignore[arg-type]
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
