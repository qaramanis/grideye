#!/usr/bin/env python3
"""Refresh small, pinned financial reference snapshots using existing providers."""

import argparse
import csv
import io
import itertools
import json
import math
import shutil
import ssl
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.error import URLError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/engine/src"))

from download_belgium_neighbors_grid_data import fetch_url
from engine.financial_analysis import macro_data as macro

OUTPUT = ROOT / "data/reference/financial"
EUROSTAT_TERMS = "European Commission reuse policy (Decision 2011/833/EU); attribute Eurostat"
ECB_TERMS = "ECB copyright and reuse conditions; attribute ECB and check original-source rights"
CC_BY_4 = "https://creativecommons.org/licenses/by/4.0/"
ELIA_PROVIDER = "Elia Transmission Belgium SA"
ELIA_TERMS = f"Elia Open Data Licence (CC BY 4.0, {CC_BY_4}); attribute {ELIA_PROVIDER}"
SMARD_PROVIDER = "Bundesnetzagentur | SMARD.de"


def observations(series, start, end):
    results = []
    dataset, key = series.split(".", 1)
    source_url = f"{macro.ECB_BASE_URL}/{dataset}/{key}"
    url = source_url + "?" + urlencode(
        {"startPeriod": start, "endPeriod": end, "format": "csvdata"}
    )
    raw = macro._urlopen_https(url, timeout=30)
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        if row["KEY"] != series or row["UNIT_MULT"] not in {"0", ""}:
            raise ValueError(f"Unexpected ECB series or multiplier for {series}")
        results.append({
            "observation_period": row["TIME_PERIOD"], "value": row["OBS_VALUE"],
            "unit_code": row["UNIT"], "status": row["OBS_STATUS"],
            "frequency": row["FREQ"], "series": series,
        })
    return results, url


def eurostat(dataset, filters):
    url = f"{macro.EUROSTAT_BASE_URL}/{dataset}?" + urlencode(filters, doseq=True)
    try:
        raw = macro._urlopen_https(url, timeout=45)
    except URLError as exc:
        # Windows curl can use the Windows trust store when Python cannot validate
        # the same chain. Both clients require TLS verification.
        curl = shutil.which("curl.exe") if sys.platform == "win32" else None
        if curl is None or not isinstance(exc.reason, ssl.SSLCertVerificationError):
            raise
        raw = subprocess.run(
            [curl, "--fail", "--silent", "--show-error", "--max-time", "45", url],
            check=True, capture_output=True, timeout=50,
        ).stdout
    data = json.loads(raw)
    dimensions = []
    for name in data["id"]:
        index = data["dimension"][name]["category"]["index"]
        keys = sorted(index, key=index.get) if isinstance(index, dict) else index
        if name != "time" and set(keys) - set(filters[name] if isinstance(filters[name], list) else [filters[name]]):
            raise ValueError(f"Unexpected {dataset} dimension {name}: {keys}")
        dimensions.append(keys)
    rows = []
    values = data["value"]
    statuses = data.get("status", {})
    for i, codes in enumerate(itertools.product(*dimensions)):
        row = dict(zip(data["id"], codes, strict=True))
        value = values.get(str(i)) if isinstance(values, dict) else values[i]
        row.update(observation_period=row.pop("time"), unit_code=row.pop("unit"), value=value,
                   status=statuses.get(str(i), "") if isinstance(statuses, dict) else statuses[i],
                   source_updated_at=data.get("updated", ""))
        rows.append(row)
    return rows, url


def elia(start, end):
    base = "https://opendata.elia.be/api/explore/v2.1/catalog/datasets/ods074"
    metadata = json.loads(fetch_url(base, timeout=30))
    licence = metadata["metas"]["default"]
    if licence["license"] != "Elia Open Data Licence" or ELIA_PROVIDER not in licence["attributions"]:
        raise ValueError("Elia ods074 licence or attribution changed")
    fields = metadata["fields"]
    url = base + "/exports/csv?" + urlencode({
        "timezone": "Europe/Brussels",
        "where": f"datetime >= '{start}-01-01' AND datetime < '{end}'",
        "order_by": "datetime",
    })
    raw = fetch_url(url, timeout=45).decode("utf-8-sig")
    delimiter = csv.Sniffer().sniff(raw.splitlines()[0], delimiters=";,").delimiter
    reader = csv.DictReader(io.StringIO(raw), delimiter=delimiter)
    expected = [field["name"] for field in fields]
    if any(field.get("annotations", {}).get("unit") != "€" for field in fields[2:]):
        raise ValueError("Elia catalogue no longer defines all cost components in euros")
    if reader.fieldnames != expected:
        raise ValueError(f"Elia export does not match catalogue schema: {reader.fieldnames}")
    rows = []
    for row in reader:
        if row["resolutioncode"] != "P1M":
            raise ValueError(f"Unexpected Elia resolution: {row['resolutioncode']}")
        period = datetime.fromisoformat(row["datetime"]).strftime("%Y-%m")
        for field in fields[2:]:
            rows.append({
                "observation_period": period, "datetime": row["datetime"],
                "resolutioncode": row["resolutioncode"], "component": field["name"],
                "component_label": field["label"], "value": row[field["name"]],
            })
    return rows, url


def day_ahead(year):
    url = f"https://api.energy-charts.info/price?bzn=BE&start={year - 1}-12-31&end={year + 1}-01-01"
    data = json.loads(fetch_url(url, timeout=30))
    licence = data["license_info"]
    if "CC BY 4.0" not in licence or SMARD_PROVIDER not in licence:
        raise ValueError(f"Unexpected Belgian day-ahead price licence: {licence}")
    return [
        {"observation_period": datetime.fromtimestamp(ts, timezone.utc).isoformat(), "value": price,
         "provider_licence_notice": licence,
         "licence_url": CC_BY_4,
         "attribution": f"{SMARD_PROVIDER} via Fraunhofer ISE Energy-Charts",
         "provider_terms_url": "https://www.smard.de/en/datennutzung",
         "changes": f"Filtered to the {year} UTC calendar year and converted timestamps to UTC ISO 8601."}
        for ts, price in zip(data["unix_seconds"], data["price"], strict=True)
        if datetime.fromtimestamp(ts, timezone.utc).year == year
    ], url


def save(group, readings, end):
    rows = []
    failures = []
    for series, reader, args, unit, geography, source, licence, use, note in readings:
        try:
            values, url = reader(*args)
            if not any(row["value"] not in (None, "") for row in values):
                raise ValueError("No numeric observations")
            retrieved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            for row in values:
                if row["value"] not in (None, "") and not math.isfinite(float(row["value"])):
                    raise ValueError("Non-finite observation")
            origin = "benchmark" if reader is observations and series.split(".")[0] in {"SPF", "MIR"} else "observed"
            rows.extend({
                **row, "indicator": series, "unit": unit, "geography": geography,
                "source": source, "source_url": url, "retrieved_at": retrieved_at,
                "licence": licence, "data_origin": origin, "calculation": use,
                "limitation": note,
            } for row in values)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
            failures.append((series, str(exc)))
    if rows and not failures:
        path = OUTPUT / f"{group}_asof_{end}.csv"
        keys = list(dict.fromkeys(key for row in rows for key in row))
        if group == "be_day_ahead":
            # The provenance common to this series is recorded in its sidecar.
            keys = ["observation_period", "value"]
            sidecar = {key: value for key, value in rows[0].items() if key not in keys}
            sidecar["file"] = path.name
            sidecar["observation_start"] = rows[0]["observation_period"]
            sidecar["observation_end"] = rows[-1]["observation_period"]
            path.with_suffix(".json").write_text(json.dumps(sidecar, indent=2) + "\n", encoding="utf-8")
        with path.open("w", newline="", encoding="utf-8") as file:
            writer = csv.DictWriter(file, fieldnames=keys, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(rows)
        print(f"{path.name}: {len(rows)} rows")
    for series, error in failures:
        print(f"UNAVAILABLE {series}: {error}")
    return not failures


def jobs(start, end):
    ecb = []

    def add_ecb(dataset, series, geography, unit, use, limitation):
        key = f"{dataset}.{series}"
        ecb.append((key, observations, (key, start, end), unit, geography, "ECB Data Portal",
                    ECB_TERMS, use, limitation))

    for country, series in macro.INFLATION_SERIES.items():
        add_ecb("HICP", series, country, "% year-on-year", "Inflation context",
                "Consumer prices; no grid-specific escalation implied.")
    for horizon, series in macro.FORECAST_SERIES.items():
        add_ecb("SPF", series, "EURO_AREA", "% annual inflation", "OPEX escalation proxy",
                f"SPF {horizon} expectation; observation period is the survey vintage.")
    for country, series in macro.BORROWING_SERIES.items():
        add_ecb("MIR", series, country, "% per year", "New debt rate proxy",
                "Corporate lending benchmark; no company-specific margin or financing terms.")
    add_ecb("FM", "D.U2.EUR.4F.KR.DFR.LEV", "EURO_AREA", "% per year", "Policy-rate context",
            "ECB deposit facility rate; do not use as project discount or borrowing rate.")

    stats = []

    def add_stat(dataset, filters, unit, geography, use, limitation):
        stats.append((dataset, eurostat, (dataset, {**filters, "lang": "en",
                      "sinceTimePeriod": start, "untilTimePeriod": end[:4]}), unit, geography,
                      "Eurostat", EUROSTAT_TERMS, use, limitation))

    construction = {"freq": "Q", "indic_bt": "PRC_PRR", "cpa2_1": "CPA_F41001_X_410014",
                    "s_adj": "NSA", "geo": ["BE", "DE"]}
    add_stat("sts_copi_q", {**construction, "unit": "I21"}, "index (2021=100)", "BE; DE",
             "CAPEX escalation context", "Residential construction proxy; no grid asset costs.")
    add_stat("sts_copi_q", {**construction, "unit": "PCH_SM"}, "% year-on-year", "BE; DE",
             "CAPEX escalation context", "Residential construction proxy; no grid asset costs.")
    add_stat("nrg_cb_e", {"freq": "A", "siec": "E7000", "unit": "GWH", "geo": ["BE", "DE"],
                        "nrg_bal": ["FC_IND_E", "FC_OTH_CP_E", "FC_OTH_HH_E"]},
             "GWh/year", "BE; DE", "Sector electricity exposure context",
             "National sector totals; no facility load or outage cost.")
    add_stat("nama_10_a10", {"freq": "A", "unit": "CP_MEUR", "geo": ["BE", "DE"],
                           "na_item": "B1G", "nace_r2": ["B-E", "C", "F", "G-I", "TOTAL"]},
             "EUR million current prices", "BE; DE", "Sector economic context",
             "Gross value added at basic prices; manufacturing is included in B-E; do not sum overlapping categories.")
    regions = ["BE10", "BE25", "BE32", "BE33", "DE30", "DE80", "DED2", "DEG0"]
    add_stat("nama_10r_2gdp", {"freq": "A", "unit": "MIO_EUR", "geo": regions},
             "EUR million current market prices", "; ".join(regions),
             "Regional economic context", "Selected NUTS 2 regions; regional GDP is not an outage loss.")
    return {
        "ecb_macro": ecb,
        "eurostat_economic": stats,
        "elia_congestion": [("ods074", elia, (start, end), "EUR/month", "BE; cross-border",
                             f"{ELIA_PROVIDER} via Elia Open Data", ELIA_TERMS, "Historic congestion management benchmark",
                             "Activations and overlapping area/system totals; not modeled incremental cost. "
                             "GRIDEYE filtered the period and reshaped source columns into component rows.")],
        "be_day_ahead": [("BE day-ahead price", day_ahead, (int(end[:4]) - 1,), "EUR/MWh", "BE",
                          "Energy-Charts / Bundesnetzagentur | SMARD.de",
                          "CC BY 4.0 from Bundesnetzagentur | SMARD.de, via Energy-Charts",
                          "Market-price stress context", "Wholesale clearing price; not regulated revenue, VoLL or imbalance settlement.")],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start-year", required=True, type=int)
    parser.add_argument("--as-of", required=True, type=date.fromisoformat)
    parser.add_argument("--group", action="append", choices=(
        "ecb_macro", "eurostat_economic", "elia_congestion", "be_day_ahead",
    ), help="Refresh only the specified group(s). Default: refresh all.")
    args = parser.parse_args()
    if not 2000 <= args.start_year < args.as_of.year:
        parser.error("--start-year must be between 2000 and the year before --as-of")
    end = args.as_of.isoformat()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        pending = [pool.submit(save, group, readings, end)
                   for group, readings in jobs(str(args.start_year), end).items()
                   if not args.group or group in args.group]
        return int(not all([task.result() for task in pending]))


if __name__ == "__main__":
    raise SystemExit(main())
