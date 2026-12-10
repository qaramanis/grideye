"""Export the SOP rulebook (GridEye_SOP_Rulebook.xlsx) to app/reports/data/sop_rules.json (sop-v1).

Usage: python scripts/export_sop_rules.py path/to/GridEye_SOP_Rulebook.xlsx
Needs openpyxl (dev only; the API reads the JSON). Bands are parsed into machine-readable fields so the API can match
an alert on threat type, time to event, likelihood, severity (ICS) and validation. The raw text is kept next to them.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import openpyxl

OUT = Path(__file__).resolve().parents[1] / "app" / "reports" / "data" / "sop_rules.json"
TIME_BANDS = ("<24h", "1-3d", "3-7d", ">7d")


def time_bands(raw: str) -> list[str]:
    t = raw.lower().replace(" ", "")
    if t.startswith("any"):
        return list(TIME_BANDS)
    if t.startswith("<24h"):
        return ["<24h"]
    if t.startswith("1-3"):
        return ["1-3d"]
    if t.startswith("3-7"):
        return ["3-7d"]
    if t.startswith(">7"):
        return [">7d"]
    raise ValueError(raw)


def likelihood_band(raw: str) -> list[int]:
    t = raw.replace(" ", "")
    if t.startswith("any"):
        return [0, 100]
    if t.startswith(">=70"):
        return [70, 100]
    if t.startswith("40-69"):
        return [40, 69]
    if t.startswith("<40"):
        return [0, 39]
    raise ValueError(raw)


def ics(raw: str) -> list[int]:
    if raw.strip().lower() == "any":
        return [0, 1, 2, 3]
    m = re.match(r"ICS\s*(\d)(?:-(\d))?", raw.strip())
    if not m:
        raise ValueError(raw)
    lo, hi = int(m.group(1)), int(m.group(2) or m.group(1))
    return list(range(lo, hi + 1))


def validation(raw: str) -> list[str]:
    return ["confirmed", "reported", "unconfirmed"] if raw.strip().lower() == "any" else [raw.strip().lower()]


def steps(raw: str) -> list[str]:
    parts = re.split(r"(?:^|\s)\d+\.\s+", raw.strip())
    return [p.strip().rstrip(".") + "." for p in parts if p.strip()]


def items(raw: str) -> list[str]:
    return [] if raw.strip().lower() in ("none", "none unless upgraded") else [s.strip() for s in raw.split(";") if s.strip()]


def main(path: str) -> None:
    wb = openpyxl.load_workbook(path, data_only=True)
    readme = {r[0]: r[1] for r in wb["Read me"].iter_rows(min_row=2, values_only=True) if r[0]}
    matrix = [dict(zip(("level", "trigger", "who", "channel", "response_time", "what_happens"), r)) for r in wb["Escalation matrix"].iter_rows(min_row=2, values_only=True) if r[0]]
    rules = []
    for r in wb["SOP rules"].iter_rows(min_row=2, values_only=True):
        if not r[0]:
            continue
        rid, threat, situation, t, lk, sev, val, level, who, now, phys, grid, how, stand, src = (str(x or "").strip() for x in r[:15])
        rules.append({"id": rid, "threat_type": threat, "situation": situation, "time_raw": t, "time_bands": time_bands(t), "likelihood_raw": lk,
                      "likelihood_band": likelihood_band(lk), "severity_raw": sev, "ics": ics(sev), "validation_raw": val, "validation": validation(val),
                      "level": level, "who": who, "immediate_actions": items(now), "physical_measures": items(phys), "grid_actions": items(grid),
                      "steps": steps(how), "stand_down": stand, "source": src})
    sources = [dict(zip(("source", "used_for", "url", "type"), r)) for r in wb["Sources"].iter_rows(min_row=2, values_only=True) if r[0]]
    doc = {"version": "sop-v1", "origin": Path(path).name, "status": "draft: starting assumptions, not an approved Elia or 50Hertz procedure",
           "read_me": readme, "escalation_matrix": matrix, "rules": rules, "sources": sources}
    OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(rules)} rules -> {OUT}")


if __name__ == "__main__":
    main(sys.argv[1])
