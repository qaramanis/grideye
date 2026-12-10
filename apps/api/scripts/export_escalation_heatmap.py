"""Export part B of GridEye_Rules_Heatmap.xlsx (escalation heatmap: likelihood x severity x validation x time -> SOP level and
channel) to ``app/risk/data/escalation_heatmap.json``, which ``wx-forecast-v1`` uses to decide pop-up, map or noise.

    python scripts/export_escalation_heatmap.py /path/to/GridEye_Rules_Heatmap.xlsx
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import openpyxl

OUT = Path(__file__).resolve().parents[1] / "app" / "risk" / "data" / "escalation_heatmap.json"
TIMES = [">7d", "3-7d", "1-3d", "<24h"]


def main(path: str) -> None:
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    rows = [[c for c in r] for r in ws.iter_rows(values_only=True)]
    start = next(i for i, r in enumerate(rows) if r[0] and str(r[0]).startswith("B. Escalation heatmap"))
    head = next(i for i in range(start, len(rows)) if rows[i][0] == "Likelihood")
    cells = []
    for r in rows[head + 1:]:
        if not r[0] or not str(r[1] or "").startswith("ICS"):
            break
        lk, ics = str(r[0]).strip(), int(str(r[1]).split()[1])
        vals = [str(v) for v in r[2:10]]
        for k, v in enumerate(vals):
            level, _, channel = v.partition("\n")
            cells.append({"likelihood": lk, "ics": ics, "validation": "confirmed_or_reported" if k < 4 else "unconfirmed", "time": TIMES[k % 4],
                          "level": level.strip(), "channel": channel.strip()})
    note = next((str(r[0]) for r in rows[head:] if r[0] and str(r[0]).startswith("Logic")), "")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"origin": Path(path).name, "part": "B. Escalation heatmap", "note": note, "cells": cells}, ensure_ascii=False, indent=1),
                   encoding="utf-8")
    print(f"{len(cells)} cells -> {OUT}")


if __name__ == "__main__":
    main(sys.argv[1])
