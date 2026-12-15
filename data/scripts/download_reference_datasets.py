#!/usr/bin/env python3
"""
GRIDEYE Reference & Topology Dataset Downloader

Downloads real, publicly available reference datasets and produces compact (<5 MB),
git-safe reference extracts under `data/reference/` while keeping full upstream
downloads in gitignored `data/raw/`.

Datasets produced under `data/reference/`:
  1. topology/pypsa_osm_be_de_{buses,lines,links,transformers,converters}.csv
     Source: Prebuilt Electricity Network for PyPSA-Eur based on OpenStreetMap Data v0.8
             (Zenodo record 23896564, ODbL 1.0) — filtered to Belgium (BE) & Germany (DE)
             plus cross-border branches touching BE or DE.
  2. geonames_cwe_gazetteer.csv
     Source: GeoNames geographical database (CC BY 4.0) — BE, DE, NL, FR, LU populated
             places (pop >= 2,000, plus all BE/LU pop >= 500) & administrative divisions
             (ADM1/ADM2/ADM3) for offline geocoding (`T2.3`).
  3. wri_power_plants_cwe.csv
     Source: WRI Global Power Plant Database v1.3.0 (CC BY 4.0) — filtered to
             BEL, DEU, NLD, FRA, GBR, LUX.
  4. berlin_assemblies_snapshot.json
     Source: Polizei Berlin Versammlungsbehörde public JSON export (`T1.7`).
  5. meteoalarm_be_de_snapshot.json
     Source: Meteoalarm official Atom/CAP feeds for Belgium and Germany (`T1.10`).
  6. elia_grid_stations_ods121.json & elia_grid_unavailabilities_ods203.json
     Source: Elia Open Data API v2.1 (Elia Open Data Licence) — stations & planned/forced
             transmission unavailabilities.

Usage:
  python download_reference_datasets.py --raw-dir ../raw --ref-dir ../reference
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import sys
import time
import urllib.robotparser
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

USER_AGENT = "GRIDEYE-ReferenceDataPipeline/1.0 (https://github.com/qaramanis/grideye)"

ZENODO_PYPSA_RECORD = "23896564"
ZENODO_PYPSA_FILES = [
    "buses.csv",
    "lines.csv",
    "links.csv",
    "transformers.csv",
    "converters.csv",
]

GEONAMES_COUNTRIES = ["BE", "DE", "NL", "FR", "LU"]
WRI_URL = "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv"
WRI_COUNTRIES = {"BEL", "DEU", "NLD", "FRA", "GBR", "LUX"}

BERLIN_ASSEMBLIES_URL = (
    "https://www.berlin.de/polizei/service/versammlungsbehoerde/"
    "versammlungen-aufzuege/index.php/index/all.json?q="
)

METEOALARM_FEEDS = {
    "BE": "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-belgium",
    "DE": "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-germany",
}

ELIA_EXPORTS = {
    "elia_grid_stations_ods121.json": "https://opendata.elia.be/api/explore/v2.1/catalog/datasets/ods121/exports/json",
    "elia_grid_unavailabilities_ods203.json": "https://opendata.elia.be/api/explore/v2.1/catalog/datasets/ods203/exports/json",
}

MAX_REF_BYTES = 5 * 1024 * 1024  # 5 MB git threshold (CLAUDE.md / .gitignore)
csv.field_size_limit(10 * 1024 * 1024)


def fetch_bytes(url: str, *, timeout: int = 120, retries: int = 3) -> bytes:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = Request(url, headers={"User-Agent": USER_AGENT})
            with urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except HTTPError as e:
            last_err = e
            if 400 <= e.code < 500 and e.code != 429:
                raise
            time.sleep(2.0 * attempt)
        except (URLError, TimeoutError) as e:
            last_err = e
            time.sleep(2.0 * attempt)
    assert last_err is not None
    raise last_err


def download_cached(url: str, dest: Path, *, force: bool = False) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0 and not force:
        print(f"  [cache] {dest.name} ({dest.stat().st_size / 1e6:.2f} MB)")
        return dest
    print(f"  [fetch] {url}")
    data = fetch_bytes(url)
    dest.write_bytes(data)
    print(f"  [saved] {dest.name} ({len(data) / 1e6:.2f} MB)")
    return dest


def check_robots(url: str) -> bool:
    from urllib.parse import urlparse

    parsed = urlparse(url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    rp = urllib.robotparser.RobotFileParser()
    try:
        raw = fetch_bytes(robots_url, timeout=15, retries=1).decode("utf-8", errors="replace")
        rp.parse(raw.splitlines())
        return rp.can_fetch(USER_AGENT, url)
    except Exception:
        return True


def build_pypsa_be_de(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 1. PyPSA-Eur OSM v0.8 Grid Topology (BE + DE cut) ===")
    pypsa_raw = raw_dir / "pypsa_osm_v0.8"
    topo_ref = ref_dir / "topology"
    topo_ref.mkdir(parents=True, exist_ok=True)

    for fname in ZENODO_PYPSA_FILES:
        url = f"https://zenodo.org/api/records/{ZENODO_PYPSA_RECORD}/files/{fname}/content"
        download_cached(url, pypsa_raw / fname, force=force)

    # First pass: collect BE and DE bus_ids
    target_countries = {"BE", "DE"}
    be_de_buses: set[str] = set()
    bus_rows: list[dict[str, str]] = []
    with (pypsa_raw / "buses.csv").open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f, quotechar="'")
        bus_fields = reader.fieldnames or []
        for row in reader:
            if row.get("country") in target_countries:
                be_de_buses.add(row["bus_id"])
                bus_rows.append(row)

    # Also keep neighbor endpoint buses touched by cross-border BE/DE branches
    neighbor_bus_ids: set[str] = set()
    branch_files = ["lines.csv", "links.csv", "transformers.csv", "converters.csv"]
    filtered_branches: dict[str, tuple[list[str], list[dict[str, str]]]] = {}

    for bfile in branch_files:
        rows_kept: list[dict[str, str]] = []
        with (pypsa_raw / bfile).open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f, quotechar="'")
            fields = reader.fieldnames or []
            for row in reader:
                b0 = row.get("bus0", "")
                b1 = row.get("bus1", "")
                if b0 in be_de_buses or b1 in be_de_buses:
                    rows_kept.append(row)
                    if b0 and b0 not in be_de_buses:
                        neighbor_bus_ids.add(b0)
                    if b1 and b1 not in be_de_buses:
                        neighbor_bus_ids.add(b1)
        filtered_branches[bfile] = (fields, rows_kept)

    # Add neighbor boundary buses so the network graph has zero dangling endpoints
    if neighbor_bus_ids:
        with (pypsa_raw / "buses.csv").open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f, quotechar="'"):
                if row["bus_id"] in neighbor_bus_ids:
                    bus_rows.append(row)

    # Write buses
    out_buses = topo_ref / "pypsa_osm_be_de_buses.csv"
    with out_buses.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=bus_fields)
        w.writeheader()
        w.writerows(bus_rows)
    print(f"  -> {out_buses.name}: {len(bus_rows)} rows ({out_buses.stat().st_size / 1e6:.2f} MB)")

    # Write branches; if lines.csv exceeds 4.5 MB due to verbose WKT geometry, simplify coordinates to 4 decimals
    for bfile, (fields, rows) in filtered_branches.items():
        out_path = topo_ref / f"pypsa_osm_be_de_{bfile}"
        with out_path.open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            w.writerows(rows)
        size = out_path.stat().st_size
        if size > int(4.5 * 1024 * 1024) and "geometry" in fields:
            # Round WKT coordinates to 4 decimal places (~11 m precision) and drop verbose OSM tag blobs if needed
            import re

            coord_re = re.compile(r"(\d+\.\d{4})\d+")
            with out_path.open("w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fields)
                w.writeheader()
                for r in rows:
                    r_copy = dict(r)
                    if r_copy.get("geometry"):
                        r_copy["geometry"] = coord_re.sub(r"\1", r_copy["geometry"])
                    w.writerow(r_copy)
            size = out_path.stat().st_size
        print(f"  -> {out_path.name}: {len(rows)} rows ({size / 1e6:.2f} MB)")


def build_geonames_gazetteer(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 2. GeoNames Offline Gazetteer (BE, DE, NL, FR, LU) ===")
    geo_raw = raw_dir / "geonames"
    rows_out: list[dict[str, Any]] = []

    for cc in GEONAMES_COUNTRIES:
        url = f"https://download.geonames.org/export/dump/{cc}.zip"
        zpath = download_cached(url, geo_raw / f"{cc}.zip", force=force)
        pop_min = 500 if cc in {"BE", "LU"} else (5000 if cc == "FR" else 2000)

        with zipfile.ZipFile(zpath, "r") as zf:
            txt_name = f"{cc}.txt"
            with zf.open(txt_name) as tf:
                reader = csv.reader(io.TextIOWrapper(tf, encoding="utf-8"), delimiter="\t")
                for cols in reader:
                    if len(cols) < 15:
                        continue
                    fclass = cols[6]
                    fcode = cols[7]
                    try:
                        pop = int(cols[14] or "0")
                    except ValueError:
                        pop = 0

                    keep = False
                    if fclass == "P" and (pop >= pop_min or fcode in {"PPLC", "PPLA", "PPLA2"}):
                        keep = True
                    elif fclass == "A" and fcode in {"PCLI", "ADM1", "ADM2", "ADM3"}:
                        keep = True
                    if not keep:
                        continue

                    # Keep up to 5 concise alternate names for multilingual matching (EN/NL/FR/DE)
                    alts_raw = [a.strip() for a in cols[3].split(",") if a.strip()]
                    dedup_alts: list[str] = []
                    seen_alts = {cols[1].lower(), cols[2].lower()}
                    for a in alts_raw:
                        if len(a) <= 40 and a.lower() not in seen_alts and a.isascii():
                            seen_alts.add(a.lower())
                            dedup_alts.append(a)
                            if len(dedup_alts) >= 4:
                                break

                    rows_out.append(
                        {
                            "geonameid": cols[0],
                            "name": cols[1],
                            "asciiname": cols[2],
                            "alternatenames": "|".join(dedup_alts),
                            "latitude": round(float(cols[4]), 5),
                            "longitude": round(float(cols[5]), 5),
                            "feature_class": fclass,
                            "feature_code": fcode,
                            "country_code": cols[8],
                            "admin1_code": cols[10],
                            "population": pop,
                        }
                    )

    rows_out.sort(key=lambda r: (r["country_code"], -r["population"], r["asciiname"]))
    out_path = ref_dir / "geonames_cwe_gazetteer.csv"
    fields = [
        "geonameid",
        "name",
        "asciiname",
        "alternatenames",
        "latitude",
        "longitude",
        "feature_class",
        "feature_code",
        "country_code",
        "admin1_code",
        "population",
    ]
    with out_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows_out)
    print(f"  -> {out_path.name}: {len(rows_out)} rows ({out_path.stat().st_size / 1e6:.2f} MB)")


def build_wri_plants(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 3. WRI Global Power Plant Database v1.3.0 (CWE + GB) ===")
    wri_path = download_cached(WRI_URL, raw_dir / "wri" / "global_power_plant_database.csv", force=force)
    keep_cols = [
        "country",
        "country_long",
        "name",
        "gppd_idnr",
        "capacity_mw",
        "latitude",
        "longitude",
        "primary_fuel",
        "other_fuel1",
        "commissioning_year",
        "owner",
        "source",
        "url",
    ]
    kept: list[dict[str, str]] = []
    with wri_path.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if row.get("country") in WRI_COUNTRIES:
                kept.append({k: row.get(k, "") for k in keep_cols})

    out_path = ref_dir / "wri_power_plants_cwe.csv"
    with out_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=keep_cols)
        w.writeheader()
        w.writerows(kept)
    print(f"  -> {out_path.name}: {len(kept)} rows ({out_path.stat().st_size / 1e6:.2f} MB)")


def build_berlin_assemblies(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 4. Berlin Police Assembly List (berlin.de Versammlungsbehörde) ===")
    allowed = check_robots(BERLIN_ASSEMBLIES_URL)
    print(f"  [robots.txt] allowed={allowed}")
    if not allowed:
        print("  [skip] Disallowed by robots.txt")
        return

    raw_path = download_cached(
        BERLIN_ASSEMBLIES_URL,
        raw_dir / "berlin_assemblies" / "all.json",
        force=force,
    )
    payload = json.loads(raw_path.read_text(encoding="utf-8"))
    items = payload.get("index", []) if isinstance(payload, dict) else []
    snapshot = {
        "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
        "source": "Polizei Berlin — Versammlungsbehörde",
        "source_url": BERLIN_ASSEMBLIES_URL,
        "count": len(items),
        "items": items,
    }
    out_path = ref_dir / "berlin_assemblies_snapshot.json"
    out_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  -> {out_path.name}: {len(items)} assemblies ({out_path.stat().st_size / 1e6:.2f} MB)")


def build_meteoalarm_snapshot(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 5. Meteoalarm Official Warnings (BE & DE Atom/CAP Feeds) ===")
    ns = {
        "atom": "http://www.w3.org/2005/Atom",
        "cap": "urn:oasis:names:tc:emergency:cap:1.2",
    }
    entries_out: list[dict[str, Any]] = []
    for cc, url in METEOALARM_FEEDS.items():
        raw_path = download_cached(url, raw_dir / "meteoalarm" / f"atom_{cc.lower()}.xml", force=force)
        root = ET.fromstring(raw_path.read_bytes())
        for entry in root.findall("atom:entry", ns):
            cap_link = ""
            for link in entry.findall("atom:link", ns):
                if link.attrib.get("type") == "application/cap+xml" or link.attrib.get("rel") == "alternate":
                    cap_link = link.attrib.get("href", "")
                    if link.attrib.get("type") == "application/cap+xml":
                        break
            entries_out.append(
                {
                    "country": cc,
                    "id": entry.findtext("atom:id", "", ns),
                    "title": entry.findtext("atom:title", "", ns),
                    "updated": entry.findtext("atom:updated", "", ns),
                    "event": entry.findtext("cap:event", "", ns),
                    "severity": entry.findtext("cap:severity", "", ns),
                    "urgency": entry.findtext("cap:urgency", "", ns),
                    "certainty": entry.findtext("cap:certainty", "", ns),
                    "onset": entry.findtext("cap:onset", "", ns),
                    "expires": entry.findtext("cap:expires", "", ns),
                    "area_desc": entry.findtext("cap:areaDesc", "", ns),
                    "cap_url": cap_link,
                }
            )

    snapshot = {
        "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
        "source": "EUMETNET Meteoalarm (official national meteorological services)",
        "feeds": METEOALARM_FEEDS,
        "count": len(entries_out),
        "warnings": entries_out,
    }
    out_path = ref_dir / "meteoalarm_be_de_snapshot.json"
    out_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  -> {out_path.name}: {len(entries_out)} warnings ({out_path.stat().st_size / 1e6:.2f} MB)")


def build_elia_grid_reference(raw_dir: Path, ref_dir: Path, *, force: bool = False) -> None:
    print("\n=== 6. Elia Open Data Grid Stations (ods121) & Unavailabilities (ods203) ===")
    for fname, url in ELIA_EXPORTS.items():
        raw_path = download_cached(url, raw_dir / "elia_grid" / fname, force=force)
        data = json.loads(raw_path.read_text(encoding="utf-8"))
        out_path = ref_dir / fname
        # Write compact JSON to stay cleanly under 5 MB
        out_path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        n = len(data) if isinstance(data, list) else len(data.get("results", []))
        print(f"  -> {out_path.name}: {n} records ({out_path.stat().st_size / 1e6:.2f} MB)")


def verify_sizes(ref_dir: Path) -> None:
    print("\n=== Size Verification (< 5.00 MB limit) ===")
    oversized: list[tuple[Path, int]] = []
    for p in sorted(ref_dir.rglob("*")):
        if p.is_file():
            sz = p.stat().st_size
            flag = "OK" if sz <= MAX_REF_BYTES else "OVERSIZED!"
            print(f"  [{flag:10s}] {sz / 1e6:5.2f} MB  {p.relative_to(ref_dir)}")
            if sz > MAX_REF_BYTES:
                oversized.append((p, sz))
    if oversized:
        print(f"\nERROR: {len(oversized)} file(s) exceed 5 MB!", file=sys.stderr)
        sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description="Download GRIDEYE reference & topology datasets")
    parser.add_argument("--raw-dir", type=Path, default=Path("../raw"))
    parser.add_argument("--ref-dir", type=Path, default=Path("../reference"))
    parser.add_argument("--force", action="store_true", help="Re-download cached upstream files")
    args = parser.parse_args()

    args.raw_dir.mkdir(parents=True, exist_ok=True)
    args.ref_dir.mkdir(parents=True, exist_ok=True)

    build_pypsa_be_de(args.raw_dir, args.ref_dir, force=args.force)
    build_geonames_gazetteer(args.raw_dir, args.ref_dir, force=args.force)
    build_wri_plants(args.raw_dir, args.ref_dir, force=args.force)
    build_berlin_assemblies(args.raw_dir, args.ref_dir, force=args.force)
    build_meteoalarm_snapshot(args.raw_dir, args.ref_dir, force=args.force)
    build_elia_grid_reference(args.raw_dir, args.ref_dir, force=args.force)
    verify_sizes(args.ref_dir)


if __name__ == "__main__":
    main()
