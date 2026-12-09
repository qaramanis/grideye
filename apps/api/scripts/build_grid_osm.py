"""Build ``app/infra/data/grid.json`` from the PyPSA-Eur OSM prebuilt network (``grid-osm-v1``).

Source: "Prebuilt Electricity Network for PyPSA-Eur based on OpenStreetMap Data" (Zenodo, concept record 13358976,
v0.6+ 220-750 kV, substations within 500 m merged; data ODbL (c) OpenStreetMap contributors, code MIT). It replaces
the GridKit extract of the ENTSO-E map (March 2022), whose topology favoured drawing clarity over geography and
lacked many parallel circuits.

Area: the core (BE, NL, LU, DE) keeps every 220-380 kV bus and line. The neighbour ring (FR, AT, CH, CZ, PL, DK) is
reduced to its 380/400 kV grid plus every bus that ends a cross-border line, so loop flows through the neighbours stay
in the model while the problem stays small enough to optimise in a second. HVDC lines become controllable links
between the AC buses of their converters.

The output keeps the schema of the GridKit file (``buses``, ``lines``, ``links``, ``transformers``, ``projects``), so
every module that reads ``app.infra.network`` works unchanged; bus and line ids are new integers.

Usage (from apps/api), with the CSV files of the Zenodo record in a directory:
    python scripts/build_grid_osm.py /tmp/osm
"""

from __future__ import annotations

import csv
import json
import math
import re
import sys
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.infra.places import PLACES  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "app" / "infra" / "data" / "grid.json"
CORE = {"BE", "NL", "LU", "DE"}
RING = {"FR", "AT", "CH", "CZ", "PL", "DK"}
RING_MIN_KV = 330
MIN_KV = 200


class _Dialect(csv.excel):
    quotechar = "'"


csv.field_size_limit(1 << 30)


def _rows(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh, dialect=_Dialect))


def _find(d: Path, stem: str) -> Path | None:
    for p in sorted(d.rglob("*.csv")):
        if p.stem.lower() == stem:
            return p
    return None


def _truthy(v) -> bool:
    return str(v).strip().lower() in ("t", "true", "1", "yes")


def _kv(v) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return 0.0
    return x / 1000 if x > 1000 else x  # some releases store volts


def _level(kv: float) -> int:
    """Voltage level for the line-type table: 220 (200-260 kV), 300 (260-330 kV), 380 (330 kV and above)."""
    return 220 if kv < 260 else 300 if kv < 330 else 380


def _km(lat1, lon1, lat2, lon2) -> float:
    p = math.pi / 180
    a = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(a))


def _coords(wkt: str) -> list[list[float]]:
    pts = re.findall(r"(-?\d+\.?\d*)\s+(-?\d+\.?\d*)", wkt or "")
    out: list[list[float]] = []
    for x, y in pts:
        pt = [round(float(x), 3), round(float(y), 3)]
        if not out or out[-1] != pt:
            out.append(pt)
    return out


STATIONS_FILE = Path(__file__).with_name("station_names.json")
#: A named station within this distance gives a bus its name.
STATION_KM = 2.0


def _stations() -> list[dict]:
    return json.loads(STATIONS_FILE.read_text())["stations"] if STATIONS_FILE.exists() else []


_STATIONS: list[dict] | None = None


def _label(lat: float, lon: float) -> str:
    """The name of a known substation within 2 km, else "near <town> (km)"."""
    global _STATIONS
    if _STATIONS is None:
        _STATIONS = _stations()
    near = [(s, _km(lat, lon, s["lat"], s["lon"])) for s in _STATIONS if abs(s["lat"] - lat) < 0.05 and abs(s["lon"] - lon) < 0.08]
    if near:
        s, d = min(near, key=lambda t: t[1])
        if d <= STATION_KM:
            return s["name"]
    name, plat, plon = min(PLACES, key=lambda p: _km(lat, lon, p[1], p[2]))
    dist = _km(lat, lon, plat, plon)
    # Always "near ...", so a town name is never read as the name of a substation.
    return f"near {name} ({dist:.0f} km)"


def rename() -> None:
    """Relabel the buses of the existing grid.json (no download needed)."""
    g = json.loads(OUT.read_text())
    for b in g["buses"]:
        b["name"] = _label(b["lat"], b["lon"])
    OUT.write_text(json.dumps(g, separators=(",", ":"), ensure_ascii=False))
    named = sum(1 for b in g["buses"] if not b["name"].startswith("near "))
    print(f"relabelled {len(g['buses'])} buses, {named} with a station or town name")


def main(src: str) -> None:
    d = Path(src)
    buses_p, lines_p = _find(d, "buses"), _find(d, "lines")
    if not buses_p or not lines_p:
        raise SystemExit(f"buses.csv / lines.csv not found under {d}")
    buses = _rows(buses_p)
    lines = _rows(lines_p)
    trafos = _rows(_find(d, "transformers")) if _find(d, "transformers") else []
    links = _rows(_find(d, "links")) if _find(d, "links") else []
    convs = _rows(_find(d, "converters")) if _find(d, "converters") else []
    print(f"read {len(buses)} buses, {len(lines)} lines, {len(trafos)} transformers, {len(links)} links, {len(convs)} converters")
    print("bus columns:", list(buses[0].keys()))
    print("line columns:", list(lines[0].keys()))

    raw: dict[str, dict] = {}
    for b in buses:
        cc = (b.get("country") or "").strip().upper()
        cc = "GB" if cc == "UK" else cc
        if cc not in CORE | RING:
            continue
        kv = _kv(b.get("voltage"))
        if kv < MIN_KV and not _truthy(b.get("dc")):
            continue
        raw[b["bus_id"]] = {"osm": b["bus_id"], "kv_raw": kv, "dc": _truthy(b.get("dc")), "symbol": b.get("symbol") or "substation",
                            "uc": _truthy(b.get("under_construction")), "lon": round(float(b["x"]), 4), "lat": round(float(b["y"]), 4), "country": cc,
                            "station_raw": b.get("station_id") or ""}
    # Cross-border AC lines: their ends stay even in the ring.
    tie_ends: set[str] = set()
    for ln in lines:
        a, b = raw.get(ln["bus0"]), raw.get(ln["bus1"])
        if a and b and a["country"] != b["country"]:
            tie_ends |= {ln["bus0"], ln["bus1"]}
    keep = {k: v for k, v in raw.items() if v["country"] in CORE or v["dc"] or v["kv_raw"] >= RING_MIN_KV or k in tie_ends}

    # Integer ids and stations (buses at the same site share a station; the record merges substations within 500 m).
    ids = {k: i + 1 for i, k in enumerate(sorted(keep))}
    st_of: dict[str, int] = {}
    for k, b in keep.items():
        key = b["station_raw"] or f"{b['lat']:.3f},{b['lon']:.3f}"
        st_of.setdefault(key, len(st_of) + 1)
        b["station"] = st_of[key]
    for b in keep.values():
        b["name"] = _label(b["lat"], b["lon"])

    out_lines = []
    for i, ln in enumerate(lines):
        if ln["bus0"] not in keep or ln["bus1"] not in keep or ln["bus0"] == ln["bus1"]:
            continue
        a, b = keep[ln["bus0"]], keep[ln["bus1"]]
        if a["dc"] or b["dc"]:
            continue
        kv = _kv(ln.get("voltage")) or a["kv_raw"]
        if kv < MIN_KV:
            continue
        if a["country"] in RING and b["country"] in RING and a["country"] == b["country"] and kv < RING_MIN_KV:
            continue
        try:
            circuits = max(1, int(round(float(ln.get("circuits") or 1))))
        except ValueError:
            circuits = 1
        length = float(ln.get("length") or 0)
        km = length / 1000 if length > 2000 else length  # metres in the prebuilt files
        def num(key: str) -> float | None:
            try:
                v = float(ln.get(key) or "nan")
            except ValueError:
                return None
            return v if math.isfinite(v) and v > 0 else None

        # The record carries PyPSA-Eur's line-type parameters per line (all circuits together): s_nom (MVA) and x (ohm).
        out_lines.append({"id": i + 1, "b0": ids[ln["bus0"]], "b1": ids[ln["bus1"]], "kv": _level(kv), "kv_raw": kv, "circuits": circuits, "km": round(km, 1),
                          "s_nom": num("s_nom"), "x_ohm": num("x"), "type": ln.get("type") or None,
                          "underground": _truthy(ln.get("underground")), "uc": _truthy(ln.get("under_construction")),
                          "tie": a["country"] != b["country"], "osm": ln.get("line_id"), "coords": _coords(ln.get("geometry", ""))})
    # HVDC: link endpoints are DC buses; their converters connect them to AC buses.
    ac_of: dict[str, str] = {}
    for c in convs:
        b0, b1 = c.get("bus0"), c.get("bus1")
        if b0 in raw and b1 in raw:
            if raw[b0]["dc"] and not raw[b1]["dc"]:
                ac_of[b0] = b1
            elif raw[b1]["dc"] and not raw[b0]["dc"]:
                ac_of[b1] = b0
    out_links = []
    for i, lk in enumerate(links):
        a, b = ac_of.get(lk.get("bus0"), lk.get("bus0")), ac_of.get(lk.get("bus1"), lk.get("bus1"))
        if a not in keep and b not in keep:
            continue
        try:
            mw = float(lk.get("p_nom") or 0) or None
        except ValueError:
            mw = None
        length = float(lk.get("length") or 0)
        tags = dict(re.findall(r'"([^"]+)"=>"([^"]*)"', lk.get("tags") or ""))
        name = (tags.get("name") or tags.get("name:en") or "").strip() or None
        ca, cb = (keep.get(a) or raw.get(a) or {}).get("country"), (keep.get(b) or raw.get(b) or {}).get("country")
        out_links.append({"id": 100000 + i, "b0": ids.get(a), "b1": ids.get(b), "km": round(length / 1000 if length > 2000 else length, 1),
                          "uc": _truthy(lk.get("under_construction")), "mw": mw, "name": name or (f"HVDC {ca}-{cb}" if ca and cb else None), "osm": lk.get("link_id"),
                          "coords": _coords(lk.get("geometry", "")) or [[keep[x]["lon"], keep[x]["lat"]] for x in (a, b) if x in keep]})
    out_trafos = []
    for i, t in enumerate(trafos):
        if t.get("bus0") in keep and t.get("bus1") in keep and t["bus0"] != t["bus1"]:
            out_trafos.append({"id": 200000 + i, "b0": ids[t["bus0"]], "b1": ids[t["bus1"]]})
    # Buses at one station with different voltages but no transformer in the record: join them (the record merges
    # substations, so these are one site).
    have = {(t["b0"], t["b1"]) for t in out_trafos} | {(t["b1"], t["b0"]) for t in out_trafos}
    by_st: dict[int, list[str]] = {}
    for k, b in keep.items():
        if not b["dc"]:
            by_st.setdefault(b["station"], []).append(k)
    extra = 0
    for members in by_st.values():
        members.sort(key=lambda k: -keep[k]["kv_raw"])
        for m in members[1:]:
            if (ids[members[0]], ids[m]) not in have:
                out_trafos.append({"id": 300000 + extra, "b0": ids[members[0]], "b1": ids[m]})
                extra += 1
    used = {x for ln in out_lines for x in (ln["b0"], ln["b1"])} | {x for t in out_trafos for x in (t["b0"], t["b1"])} | \
           {x for lk in out_links for x in (lk["b0"], lk["b1"]) if x}
    out_buses = [{"id": ids[k], "station": b["station"], "kv": _level(b["kv_raw"]), "kv_raw": b["kv_raw"], "dc": b["dc"], "symbol": b["symbol"], "uc": b["uc"],
                  "lon": b["lon"], "lat": b["lat"], "country": b["country"], "name": b["name"], "osm": k} for k, b in keep.items() if ids[k] in used]

    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    out = {
        "dataset": "PyPSA-Eur OSM prebuilt electricity network (Zenodo, concept record 13358976), via PyPSA-Eur",
        "version": "grid-osm-v1", "built": datetime.now(UTC).strftime("%Y-%m-%d"),
        "license": "ODbL 1.0 (OpenStreetMap data); code MIT",
        "attribution": "(c) OpenStreetMap contributors, processed by the PyPSA-Eur authors (prebuilt network). Not approved or endorsed by any TSO.",
        "projects_attribution": old.get("projects_attribution"), "as_of": datetime.now(UTC).strftime("%Y-%m"), "min_kv": 220,
        "area": {"core": sorted(CORE), "ring": sorted(RING), "ring_min_kv": RING_MIN_KV},
        "buses": out_buses, "lines": out_lines, "links": out_links, "transformers": out_trafos, "projects": old.get("projects", []),
    }
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    cc: dict[str, int] = {}
    for b in out_buses:
        cc[b["country"]] = cc.get(b["country"], 0) + 1
    print(f"wrote {len(out_buses)} buses, {len(out_lines)} lines, {len(out_links)} HVDC links, {len(out_trafos)} transformers ({extra} station joins) -> {OUT}")
    print("buses by country:", dict(sorted(cc.items())))
    for lvl in (220, 380):
        sn = sorted(ln["s_nom"] / ln["circuits"] for ln in out_lines if ln["kv"] == lvl and ln["s_nom"])
        xs = sorted(ln["x_ohm"] / max(ln["km"], 0.1) * ln["circuits"] for ln in out_lines if ln["kv"] == lvl and ln["x_ohm"] and ln["km"] > 1)
        if sn and xs:
            print(f"{lvl} kV: median s_nom per circuit {sn[len(sn) // 2]:.0f} MVA, median x per circuit {xs[len(xs) // 2]:.3f} ohm/km ({len(sn)} lines)")
    for lk in out_links:
        print("link", lk["name"], lk["mw"], lk["b0"], lk["b1"], lk["uc"])


if __name__ == "__main__":
    rename() if sys.argv[1] == "--rename" else main(sys.argv[1])
