"""Copy the latest weather forecast (wx-forecast-v1) to the team map of apps/web.

Writes apps/web/public/weather/forecast.json: the items of ``weather_forecast.latest()`` (database run
first, else the snapshot file), classified now by the rules heatmap part B, with only the fields the map
shows. Run it after a new forecast run:

    cd apps/api && .venv/bin/python -m scripts.export_web_weather
"""

from __future__ import annotations

import json
from pathlib import Path

from app.risk import weather_forecast

OUT = Path(__file__).resolve().parents[2] / "web" / "public" / "weather" / "forecast.json"


def slim(item: dict) -> dict:
    sop = item.get("sop") or {}
    return {
        "id": item["id"],
        "kind": item["kind"],
        "label": item["label"],
        "place": item["place"],
        "country": item["country"],
        "lat": item["lat"],
        "lon": item["lon"],
        "day": item["day"],
        "pct": item["pct"],
        "severePct": item.get("severe_pct"),
        "ics": item.get("ics"),
        "unit": item.get("unit"),
        "models": {name: {"pct": m["pct"], "members": m["members"]} for name, m in (item.get("models") or {}).items()},
        "agree": item.get("agree"),
        "validation": item.get("validation"),
        "show": item["show"],
        "noiseReason": item.get("noise_reason"),
        "sop": {
            "level": sop.get("level"),
            "ruleId": sop.get("rule_id"),
            "rule": sop.get("rule"),
            "firstActions": sop.get("first_actions") or [],
        },
    }


def main() -> None:
    res = weather_forecast.latest()
    out = {
        "version": res.get("version"),
        "generatedAt": res.get("generated_at"),
        "dataOrigin": "model",
        "sources": [s.get("name", s) if isinstance(s, dict) else s for s in res.get("sources", [])],
        "items": [slim(i) for i in res.get("items", [])],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(out['items'])} items -> {OUT}")


if __name__ == "__main__":
    main()
