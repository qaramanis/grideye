"""Daily extreme-weather forecast for BE, NL, DE, FR and DK, with probabilities from weather ensembles (``wx-forecast-v1``).

Why ensembles: one forecast run says "gusts of 27 m/s"; an ensemble runs the same weather model 40-50 times with
slightly different starting states, so the share of runs (members) that cross a threshold is a real forecast
probability. Two independent ensembles are used, and their agreement is the consistency check:

* ECMWF IFS ENS 0.25° (51 members, 15 days)            - Open-Meteo ensemble API, model ``ecmwf_ifs025``
* DWD ICON-EPS (40 members, seamless ICON-EU/global)    - Open-Meteo ensemble API, model ``icon_seamless``
* GloFAS v4 river discharge ensemble (50 members)       - Open-Meteo flood API (Copernicus EMS), for river floods

Hazards and thresholds (per member and UTC day; "severe" sets the ENTSO-E ICS severity):

    storm       daily max gust >= 25 m/s (90 km/h), ICS 2      severe >= 30 m/s (108 km/h), ICS 3
    icing       >= 2 h at a grid-hazards-v1 icing chance >= 50 % (ICS 2); severe: >= 2 h at >= 70 % (ICS 3)
    cold        daily min temperature <= -10 °C, ICS 1        severe <= -15 °C, ICS 2
    heat        daily max temperature >= 32 °C, ICS 1         severe >= 35 °C, ICS 2 (grid-hazards-v1 heat rule)
    wildfire    any hour meets the grid-hazards-v1 fire-weather rule (T >= 28, RH <= 30, wind >= 6), ICS 1; severe >= 45 %, ICS 2
    snow        daily snowfall >= 10 cm (wet-snow load)       severe >= 20 cm
    rain        daily precipitation >= 40 mm (flash flood)    severe >= 60 mm
    river_flood max discharge in the next 10 days >= the 2-year flood (median annual max 1991-2020 at the same
                GloFAS cell)                                  severe >= 5-year flood (80th percentile of annual max)

    probability = mean over the available ensembles of (members over the threshold / members)
    ICS         = the event level's ICS (GridEye_Rules_Heatmap.xlsx part A), one higher when P(severe) >= 30 %;
                  a river flood with P(severe) >= 50 % is ICS 3 (SOP-025: ICS 2-3)

Consistency ("show only what is consistent enough"):

    below 20 %                                      -> dropped (not a signal)
    both ensembles >= 20 %, or the previous daily run had the same hazard, place and day >= 20 %  -> validation "reported"
    otherwise                                       -> validation "unconfirmed"
    one ensemble below 5 % while the mean passes 20 %  -> "disputed": noise, whatever the SOP level
    official warnings (MeteoAlarm) would give "confirmed"; the feed is off until its terms are checked.

What pops up and what is noise follows the user's rules heatmap (GridEye_Rules_Heatmap.xlsx, part B, exported to
``data/escalation_heatmap.json``) and the SOP rulebook (``reports/sop.py``, sheet "SOP rules") for the matching rule:

    level = heatmap[likelihood band, ICS, confirmed-or-reported / unconfirmed, time band]
    Act or Emergency -> pop-up (and an event alert with grid impact, actions, SOP and the incident report)
    Prepare          -> on the map and in the event alerts
    Watch            -> noise: listed with its reason, off the map unless "show noise" is ticked

Run it by hand with ``--store`` to store one ``market_ingest_runs`` row (source ``wx-forecast``); the GitHub
Action is removed (2026-12-10). The team stack runs a TypeScript port of this module in its worker
(``apps/worker/src/weather/``). The API only reads it; the last result is also kept as
``data/wx_forecast_latest.json`` so the map works without a database. Nothing here is synthetic: every item is a
real forecast, labelled ``data_origin: "model"``.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import time
from datetime import UTC, date, datetime
from pathlib import Path

import httpx

from ..reports import sop
from . import hazards as hz

VERSION = "wx-forecast-v1"
SOURCE = "wx-forecast"
SNAPSHOT = Path(__file__).with_name("data") / "wx_forecast_latest.json"
ENSEMBLE_URL = "https://ensemble-api.open-meteo.com/v1/ensemble"
FLOOD_URL = "https://flood-api.open-meteo.com/v1/flood"
MODELS = {"ecmwf_ifs025": "ECMWF IFS ENS", "icon_seamless": "DWD ICON-EPS"}
MODEL_LABEL = {**MODELS, "multimodel": "Multi-model (ECMWF, ICON, GFS, Météo-France, KNMI, DMI, UKMO)"}
HOURLY = ["temperature_2m", "relative_humidity_2m", "wind_speed_10m", "wind_gusts_10m", "precipitation", "snowfall"]
DAYS = 7
FLOOD_DAYS = 10
MIN_PCT = 20  # below this the hazard is not a signal
AGREE_PCT = 20  # each ensemble at or above this = the models agree
DISPUTE_PCT = 5  # one ensemble below this while the mean passes MIN_PCT = the ensembles disagree -> noise
STALE_HOURS = 36

#: Weather points: cities, grid hubs and coast of the five countries (one ensemble column each). No summits: a summit
#: ices or storms on most winter days and no transmission line runs there.
POINTS: list[dict] = [
    # Belgium (Elia)
    {"key": "BE-OST", "name": "Ostend and the coast", "country": "BE", "lat": 51.21, "lon": 2.92},
    {"key": "BE-GNT", "name": "Ghent", "country": "BE", "lat": 51.05, "lon": 3.72},
    {"key": "BE-ANT", "name": "Antwerp and port", "country": "BE", "lat": 51.22, "lon": 4.40},
    {"key": "BE-BRU", "name": "Brussels", "country": "BE", "lat": 50.85, "lon": 4.35},
    {"key": "BE-HAS", "name": "Hasselt (Limburg)", "country": "BE", "lat": 50.93, "lon": 5.34},
    {"key": "BE-CHA", "name": "Charleroi (Hainaut)", "country": "BE", "lat": 50.41, "lon": 4.44},
    {"key": "BE-NAM", "name": "Namur", "country": "BE", "lat": 50.47, "lon": 4.87},
    {"key": "BE-LIE", "name": "Liège", "country": "BE", "lat": 50.63, "lon": 5.57},
    {"key": "BE-ARD", "name": "Ardennes (Libramont)", "country": "BE", "lat": 49.92, "lon": 5.38},
    # Netherlands
    {"key": "NL-HEL", "name": "Den Helder (North Holland coast)", "country": "NL", "lat": 52.96, "lon": 4.76},
    {"key": "NL-AMS", "name": "Amsterdam", "country": "NL", "lat": 52.37, "lon": 4.90},
    {"key": "NL-RTM", "name": "Rotterdam (Maasvlakte)", "country": "NL", "lat": 51.92, "lon": 4.48},
    {"key": "NL-ZEE", "name": "Zeeland (Borssele)", "country": "NL", "lat": 51.43, "lon": 3.72},
    {"key": "NL-EIN", "name": "Eindhoven", "country": "NL", "lat": 51.44, "lon": 5.47},
    {"key": "NL-ARN", "name": "Arnhem", "country": "NL", "lat": 51.98, "lon": 5.91},
    {"key": "NL-GRO", "name": "Groningen (Eemshaven)", "country": "NL", "lat": 53.22, "lon": 6.57},
    # Germany (50Hertz area first)
    {"key": "DE-BER", "name": "Berlin", "country": "DE", "lat": 52.52, "lon": 13.40},
    {"key": "DE-COT", "name": "Cottbus (Lusatia)", "country": "DE", "lat": 51.76, "lon": 14.33},
    {"key": "DE-ROS", "name": "Rostock", "country": "DE", "lat": 54.09, "lon": 12.10},
    {"key": "DE-LUB", "name": "Lubmin (Baltic landfall)", "country": "DE", "lat": 54.14, "lon": 13.61},
    {"key": "DE-HH", "name": "Hamburg", "country": "DE", "lat": 53.55, "lon": 10.00},
    {"key": "DE-KIE", "name": "Kiel (Schleswig-Holstein)", "country": "DE", "lat": 54.32, "lon": 10.13},
    {"key": "DE-MAG", "name": "Magdeburg", "country": "DE", "lat": 52.13, "lon": 11.63},
    {"key": "DE-LEI", "name": "Leipzig", "country": "DE", "lat": 51.34, "lon": 12.37},
    {"key": "DE-DRE", "name": "Dresden", "country": "DE", "lat": 51.05, "lon": 13.74},
    {"key": "DE-CHE", "name": "Chemnitz (Erzgebirge foothills)", "country": "DE", "lat": 50.83, "lon": 12.92},
    {"key": "DE-ERF", "name": "Erfurt (Thuringian Forest)", "country": "DE", "lat": 50.98, "lon": 11.03},
    {"key": "DE-HAR", "name": "Nordhausen (south Harz)", "country": "DE", "lat": 51.50, "lon": 10.79},
    {"key": "DE-HAN", "name": "Hanover", "country": "DE", "lat": 52.37, "lon": 9.73},
    {"key": "DE-CGN", "name": "Cologne", "country": "DE", "lat": 50.94, "lon": 6.96},
    {"key": "DE-FRA", "name": "Frankfurt", "country": "DE", "lat": 50.11, "lon": 8.68},
    {"key": "DE-STR", "name": "Stuttgart", "country": "DE", "lat": 48.78, "lon": 9.18},
    {"key": "DE-MUC", "name": "Munich", "country": "DE", "lat": 48.14, "lon": 11.58},
    # France
    {"key": "FR-GRA", "name": "Gravelines (Dunkirk)", "country": "FR", "lat": 51.00, "lon": 2.13},
    {"key": "FR-LIL", "name": "Lille", "country": "FR", "lat": 50.63, "lon": 3.06},
    {"key": "FR-PAR", "name": "Paris", "country": "FR", "lat": 48.86, "lon": 2.35},
    {"key": "FR-MET", "name": "Metz (Cattenom)", "country": "FR", "lat": 49.41, "lon": 6.22},
    {"key": "FR-STR", "name": "Strasbourg", "country": "FR", "lat": 48.57, "lon": 7.75},
    {"key": "FR-BRE", "name": "Brest (Brittany)", "country": "FR", "lat": 48.39, "lon": -4.49},
    {"key": "FR-NAN", "name": "Nantes", "country": "FR", "lat": 47.22, "lon": -1.55},
    {"key": "FR-BOR", "name": "Bordeaux", "country": "FR", "lat": 44.84, "lon": -0.58},
    {"key": "FR-TLS", "name": "Toulouse", "country": "FR", "lat": 43.60, "lon": 1.44},
    {"key": "FR-LYO", "name": "Lyon", "country": "FR", "lat": 45.76, "lon": 4.84},
    {"key": "FR-GRE", "name": "Grenoble (Alps)", "country": "FR", "lat": 45.19, "lon": 5.72},
    {"key": "FR-MRS", "name": "Marseille (Provence)", "country": "FR", "lat": 43.30, "lon": 5.37},
    {"key": "FR-COR", "name": "Corsica (Ajaccio)", "country": "FR", "lat": 41.93, "lon": 8.74},
    # Denmark
    {"key": "DK-CPH", "name": "Copenhagen", "country": "DK", "lat": 55.68, "lon": 12.57},
    {"key": "DK-ODE", "name": "Odense (Funen)", "country": "DK", "lat": 55.40, "lon": 10.39},
    {"key": "DK-AAR", "name": "Aarhus", "country": "DK", "lat": 56.16, "lon": 10.20},
    {"key": "DK-AAL", "name": "Aalborg", "country": "DK", "lat": 57.05, "lon": 9.92},
    {"key": "DK-ESB", "name": "Esbjerg (North Sea landfall)", "country": "DK", "lat": 55.48, "lon": 8.45},
    {"key": "DK-BOR", "name": "Bornholm", "country": "DK", "lat": 55.10, "lon": 14.70},
]

#: River points for the GloFAS flood ensemble: large rivers next to grid hubs.
RIVERS: list[dict] = [
    {"key": "RV-MEUSE-LIE", "name": "Meuse at Liège", "river": "Meuse", "country": "BE", "lat": 50.645, "lon": 5.575},
    {"key": "RV-SAMBRE-CHA", "name": "Sambre at Charleroi", "river": "Sambre", "country": "BE", "lat": 50.405, "lon": 4.445},
    {"key": "RV-SCHELDT-ANT", "name": "Scheldt at Antwerp", "river": "Scheldt", "country": "BE", "lat": 51.230, "lon": 4.395},
    {"key": "RV-MAAS-VEN", "name": "Maas at Venlo", "river": "Meuse", "country": "NL", "lat": 51.370, "lon": 6.170},
    {"key": "RV-RHINE-LOB", "name": "Rhine at Lobith", "river": "Rhine", "country": "NL", "lat": 51.855, "lon": 6.110},
    {"key": "RV-RHINE-CGN", "name": "Rhine at Cologne", "river": "Rhine", "country": "DE", "lat": 50.940, "lon": 6.970},
    {"key": "RV-MOSEL-KOB", "name": "Moselle at Koblenz", "river": "Moselle", "country": "DE", "lat": 50.360, "lon": 7.590},
    {"key": "RV-ELBE-DRE", "name": "Elbe at Dresden", "river": "Elbe", "country": "DE", "lat": 51.055, "lon": 13.740},
    {"key": "RV-ELBE-MAG", "name": "Elbe at Magdeburg", "river": "Elbe", "country": "DE", "lat": 52.130, "lon": 11.650},
    {"key": "RV-SAALE-HAL", "name": "Saale at Halle", "river": "Saale", "country": "DE", "lat": 51.490, "lon": 11.960},
    {"key": "RV-ODER-FFO", "name": "Oder at Frankfurt (Oder)", "river": "Oder", "country": "DE", "lat": 52.350, "lon": 14.555},
    {"key": "RV-SEINE-PAR", "name": "Seine at Paris", "river": "Seine", "country": "FR", "lat": 48.850, "lon": 2.350},
    {"key": "RV-LOIRE-ORL", "name": "Loire at Orléans", "river": "Loire", "country": "FR", "lat": 47.900, "lon": 1.900},
    {"key": "RV-RHONE-LYO", "name": "Rhône at Lyon", "river": "Rhône", "country": "FR", "lat": 45.750, "lon": 4.840},
    {"key": "RV-MOSELLE-MET", "name": "Moselle at Metz", "river": "Moselle", "country": "FR", "lat": 49.120, "lon": 6.170},
    {"key": "RV-GUDENA-RAN", "name": "Gudenå at Randers", "river": "Gudenå", "country": "DK", "lat": 56.460, "lon": 10.040},
]

LABEL = {"storm": "Storm gusts", "icing": "Line icing", "cold": "Severe cold", "heat": "Heat", "wildfire": "Wildfire weather", "snow": "Heavy wet snow",
         "rain": "Extreme rain (flash flood)", "river_flood": "River flood"}
#: event threshold, severe threshold, unit, how the daily value is read
RULES = {
    "storm": {"event": 25.0, "severe": 30.0, "ics": 2, "unit": "m/s gust", "text": "daily max gust >= 25 m/s (90 km/h, ICS 2); severe >= 30 m/s (108 km/h, ICS 3)"},
    "icing": {"event": 2.0, "severe": 2.0, "ics": 2, "unit": "h of icing chance >= 50 %",
              "text": ">= 2 h with grid-hazards-v1 icing chance >= 50 % (ICS 2); severe: >= 2 h at >= 70 % (ICS 3)"},
    "cold": {"event": -10.0, "severe": -15.0, "ics": 1, "unit": "°C min", "text": "daily min <= -10 °C (ICS 1); severe <= -15 °C (ICS 2)"},
    "heat": {"event": 32.0, "severe": 35.0, "ics": 1, "unit": "°C max", "text": "daily max >= 32 °C (ICS 1); severe >= 35 °C (ICS 2)"},
    "wildfire": {"event": 25.0, "severe": 45.0, "ics": 1, "unit": "% fire-weather rule",
                 "text": "grid-hazards-v1 fire-weather rule met: T >= 28, RH <= 30, wind >= 6 (ICS 1); severe: rule >= 45 % (ICS 2)"},
    "snow": {"event": 10.0, "severe": 20.0, "ics": 1, "unit": "cm snow/day", "text": "daily snowfall >= 10 cm (ICS 1); severe >= 20 cm (ICS 2)"},
    "rain": {"event": 40.0, "severe": 60.0, "ics": 1, "unit": "mm/day", "text": "daily precipitation >= 40 mm (ICS 1); severe >= 60 mm (ICS 2)"},
    "river_flood": {"event": 2.0, "severe": 5.0, "ics": 1, "unit": "year return period",
                    "text": "discharge >= 2-year flood, the median annual max 1991-2020 (ICS 1); severe >= 5-year flood (ICS 2; ICS 3 when >= 50 % of members)"},
}
LOWER_IS_WORSE = {"cold"}

# ------------------------------------------------------------------------------------------------ fetch


def _client() -> httpx.Client:
    from ..core.settings import get_settings

    return httpx.Client(timeout=120, headers={"User-Agent": get_settings().ingestion_user_agent})


def _get(c: httpx.Client, url: str, params: dict, tries: int = 5) -> dict | list:
    for k in range(tries):
        try:
            r = c.get(url, params=params)
        except httpx.TransportError:
            if k == tries - 1:
                raise
            time.sleep(15 * (k + 1))
            continue
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(min(90, 20 * (k + 1)))
            continue
        r.raise_for_status()
        return r.json()
    r.raise_for_status()
    raise RuntimeError(f"{url} kept answering {r.status_code}")


def members(block: dict, var: str) -> list[list[float | None]]:
    """All ensemble members of one variable: the control run (``var``) and ``var_member01`` ... ``var_memberNN``."""
    out = []
    for k, v in block.items():
        if v is None:
            continue
        if k == var or (k.startswith(var + "_member") and k[len(var) + 7:].isdigit()):
            if any(x is not None for x in v):
                out.append(v)
    return out


def fetch_ensemble(model: str, points: list[dict], chunk: int = 10, pause: float = 12.0) -> list[dict]:
    """Hourly ensemble for every point, one model, ``DAYS`` days. Returns one Open-Meteo JSON block per point."""
    out: list[dict] = []
    with _client() as c:
        for i in range(0, len(points), chunk):
            part = points[i:i + chunk]
            j = _get(c, ENSEMBLE_URL, {"latitude": ",".join(f"{p['lat']}" for p in part), "longitude": ",".join(f"{p['lon']}" for p in part),
                                       "hourly": ",".join(HOURLY), "models": model, "forecast_days": DAYS, "wind_speed_unit": "ms", "timezone": "UTC"})
            out += j if isinstance(j, list) else [j]
            if i + chunk < len(points):
                time.sleep(pause)
    return out


#: Fallback when the ensemble API cannot be reached: one run of each national and global model is one member
#: (a multi-model ensemble). Fewer members, so the probability steps are coarse (1/7).
MULTI_MODELS = ["ecmwf_ifs025", "icon_seamless", "gfs_seamless", "meteofrance_seamless", "knmi_seamless", "dmi_seamless", "ukmo_seamless"]
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"


def fetch_multimodel(points: list[dict], chunk: int = 20, pause: float = 5.0) -> list[dict]:
    """Deterministic runs of ``MULTI_MODELS`` per point, merged into ensemble-shaped blocks (model k = ``var_memberKK``)."""
    merged: list[dict] = [{"hourly": {}} for _ in points]
    used = []
    with _client() as c:
        for k, model in enumerate(MULTI_MODELS):
            try:
                blocks: list[dict] = []
                for i in range(0, len(points), chunk):
                    part = points[i:i + chunk]
                    j = _get(c, FORECAST_URL, {"latitude": ",".join(f"{p['lat']}" for p in part), "longitude": ",".join(f"{p['lon']}" for p in part),
                                               "hourly": ",".join(HOURLY), "models": model, "forecast_days": DAYS, "wind_speed_unit": "ms", "timezone": "UTC"})
                    blocks += j if isinstance(j, list) else [j]
                    time.sleep(pause)
            except Exception:
                continue
            used.append(model)
            sfx = "" if k == 0 else f"_member{k:02d}"
            for m, b in zip(merged, blocks, strict=False):
                h = b.get("hourly") or {}
                m["hourly"].setdefault("time", h.get("time"))
                for v in HOURLY:
                    if h.get(v) is not None and len(h.get(v) or []) == len(m["hourly"]["time"] or []):
                        m["hourly"][v + sfx] = h[v]
    if not used:
        raise RuntimeError("no model of the multi-model fallback answered")
    for m in merged:
        m["models_used"] = used
    return merged


def fetch_flood(rivers: list[dict], today: date, pause: float = 3.0) -> list[dict]:
    """GloFAS ensemble discharge (next ``FLOOD_DAYS``) and the 1991-2020 daily record per river point."""
    out = []
    with _client() as c:
        for rv in rivers:
            fc = _get(c, FLOOD_URL, {"latitude": rv["lat"], "longitude": rv["lon"], "daily": "river_discharge", "ensemble": "true", "forecast_days": FLOOD_DAYS})
            time.sleep(pause)
            hist = _get(c, FLOOD_URL, {"latitude": rv["lat"], "longitude": rv["lon"], "daily": "river_discharge", "start_date": "1991-01-01", "end_date": "2020-12-31"})
            time.sleep(pause)
            out.append({"forecast": fc, "history": hist})
    return out


# ------------------------------------------------------------------------------------------------ per member and day


def member_days(block: dict) -> dict[str, list[dict[str, float]]]:
    """For each UTC day: one dict per member with the daily hazard metrics. Missing variables give no metric."""
    h = block.get("hourly") or {}
    times = [datetime.fromisoformat(t).replace(tzinfo=UTC) for t in h.get("time") or []]
    cols = {v: members(h, v) for v in HOURLY}
    n = len(cols["temperature_2m"])
    days: dict[str, list[dict[str, float]]] = {}
    for m in range(n):
        per: dict[str, dict] = {}
        for i, at in enumerate(times):
            def val(v: str, m: int = m, i: int = i) -> float | None:
                c = cols[v]
                if not c:
                    return None
                x = c[m if m < len(c) else 0][i]
                return None if x is None else float(x)
            t = val("temperature_2m")
            if t is None:
                continue
            d = per.setdefault(at.date().isoformat(), {"tmin": 99.0, "tmax": -99.0, "gust": None, "precip": None, "snow": None, "icing_h": 0.0, "icing_h70": 0.0, "fire": 0.0})
            rh, wind, gust, pr, sn = val("relative_humidity_2m"), val("wind_speed_10m"), val("wind_gusts_10m"), val("precipitation"), val("snowfall")
            d["tmin"], d["tmax"] = min(d["tmin"], t), max(d["tmax"], t)
            if gust is not None:
                d["gust"] = max(d["gust"] or 0.0, gust)
            if pr is not None:
                d["precip"] = (d["precip"] or 0.0) + pr
            if sn is not None:
                d["snow"] = (d["snow"] or 0.0) + sn
            if rh is not None:
                ic = hz.icing(t, rh, wind or 0.0, (pr or 0.0) + (sn or 0.0))
                if ic and ic["pct"] >= 50:
                    d["icing_h"] += 1
                if ic and ic["pct"] >= 70:
                    d["icing_h70"] += 1
                if wind is not None:
                    wf = hz.wildfire(t, rh, wind)
                    if wf:
                        d["fire"] = max(d["fire"], float(wf["pct"]))
            d["_rh"] = rh is not None
        for day, d in per.items():
            metrics = {"cold": d["tmin"], "heat": d["tmax"]}
            if d["gust"] is not None:
                metrics["storm"] = d["gust"]
            if d["precip"] is not None:
                metrics["rain"] = d["precip"]
            if d["snow"] is not None:
                metrics["snow"] = d["snow"]
            if d.get("_rh"):
                metrics["icing"] = d["icing_h"]
                metrics["icing_severe"] = d["icing_h70"]
                metrics["wildfire"] = d["fire"]
            days.setdefault(day, []).append(metrics)
    return days


def _over(kind: str, v: float, lim: float) -> bool:
    return v <= lim if kind in LOWER_IS_WORSE else v >= lim


def day_probs(days: dict[str, list[dict[str, float]]]) -> dict[tuple[str, str], dict]:
    """(kind, day) -> probability of the event and of the severe level, members counted, ensemble median and extreme."""
    out = {}
    for day, ms in days.items():
        for kind in ("storm", "icing", "cold", "heat", "wildfire", "snow", "rain"):
            vals = [m[kind] for m in ms if kind in m]
            if len(vals) < 5:
                continue
            r = RULES[kind]
            n_ev = sum(_over(kind, v, r["event"]) for v in vals)
            if kind == "icing":
                n_sv = sum(m.get("icing_severe", 0) >= r["severe"] for m in ms if kind in m)
            else:
                n_sv = sum(_over(kind, v, r["severe"]) for v in vals)
            s = sorted(vals)
            out[(kind, day)] = {"members": len(vals), "over": n_ev, "pct": round(100 * n_ev / len(vals)), "severe_pct": round(100 * n_sv / len(vals)),
                                "median": round(statistics.median(vals), 1), "extreme": round(s[0] if kind in LOWER_IS_WORSE else s[-1], 1),
                                "p10": round(s[int(0.1 * (len(s) - 1))], 1), "p90": round(s[int(0.9 * (len(s) - 1))], 1)}
    return out


# ------------------------------------------------------------------------------------------------ rivers


def return_levels(history: dict) -> dict | None:
    """2- and 5-year flood discharge from the 1991-2020 annual maxima (empirical: median and 80th percentile)."""
    d = history.get("daily") or {}
    by_year: dict[int, float] = {}
    for t, q in zip(d.get("time") or [], d.get("river_discharge") or [], strict=False):
        if q is None:
            continue
        y = int(t[:4])
        by_year[y] = max(by_year.get(y, 0.0), float(q))
    am = sorted(by_year.values())
    if len(am) < 15 or am[-1] <= 0:
        return None
    return {"q2": round(statistics.median(am), 1), "q5": round(am[min(len(am) - 1, int(math.ceil(0.8 * len(am))) - 1)], 1), "years": len(am),
            "mean_flow": round(statistics.fmean(q for q in d["river_discharge"] if q is not None), 1)}


def flood_probs(fc: dict, levels: dict) -> dict | None:
    d = fc.get("daily") or {}
    ms = members(d, "river_discharge")
    times = d.get("time") or []
    if len(ms) < 5 or not times:
        return None
    peaks = []
    for m in ms:
        vals = [(float(q), t) for q, t in zip(m, times, strict=False) if q is not None]
        if vals:
            peaks.append(max(vals))
    if not peaks:
        return None
    q = sorted(p[0] for p in peaks)
    over = [p for p in peaks if p[0] >= levels["q2"]]
    first = min((p[1] for p in over), default=None)
    return {"members": len(peaks), "over": len(over), "pct": round(100 * len(over) / len(peaks)),
            "severe_pct": round(100 * sum(p[0] >= levels["q5"] for p in peaks) / len(peaks)), "median": round(statistics.median(q), 1),
            "extreme": round(q[-1], 1), "p10": round(q[int(0.1 * (len(q) - 1))], 1), "p90": round(q[int(0.9 * (len(q) - 1))], 1), "day": first or times[0]}


# ------------------------------------------------------------------------------------------------ build


def ics_for(kind: str, severe_pct: int) -> int:
    """ICS of the event level (rules heatmap, part A), one higher when >= 30 % of members reach the severe level."""
    base = RULES[kind]["ics"]
    if kind == "river_flood" and severe_pct >= 50:
        return 3
    return min(3, base + (1 if severe_pct >= 30 else 0))


HEATMAP = Path(__file__).with_name("data") / "escalation_heatmap.json"
_HEAT: dict = {}


def heatmap_level(pct: int, ics: int, validation: str, hours: float) -> dict:
    """Level and channel from part B of GridEye_Rules_Heatmap.xlsx (likelihood x ICS x validation x time), exported by
    ``scripts/export_escalation_heatmap.py``. Re-export when the sheet changes."""
    if not _HEAT:
        d = json.loads(HEATMAP.read_text(encoding="utf-8"))
        _HEAT.update({(c["likelihood"], c["ics"], c["validation"], c["time"]): c for c in d["cells"]})
        _HEAT["_origin"] = d["origin"]
    lk = "< 40" if pct < 40 else "40-69" if pct < 70 else ">= 70"
    val = "confirmed_or_reported" if validation in ("confirmed", "reported") else "unconfirmed"
    band = {"<24h": "<24h", "1-3d": "1-3d", "3-7d": "3-7d", ">7d": ">7d"}[sop.time_band(hours) or ">7d"]
    c = _HEAT[(lk, min(3, max(0, ics)), val, band)]
    return {"level": c["level"], "channel": c["channel"], "source": f"{_HEAT['_origin']}, part B",
            "steps": [{"rule": f"Rules heatmap B: likelihood {pct} ({lk}), ICS {ics}, {val.replace('_', ' ')}, {sop.TIME_LABEL[band]}",
                       "effect": c["level"], "level": c["level"]}]}


def classify(item: dict, now: datetime) -> dict:
    """Rules heatmap part B gives the level (pop-up / map / noise); the SOP rulebook gives the matching rule and its actions."""
    day = datetime.fromisoformat(item["day"]).replace(tzinfo=UTC)
    hours = max(0.0, (day - now).total_seconds() / 3600)
    text = f"{item['label']} {item['kind'].replace('_', ' ')}"
    disputed = item["validation"] == "disputed"
    esc = heatmap_level(item["pct"], item["ics"], "unconfirmed" if disputed else item["validation"], hours)
    threat, _ = sop.threat_type(text, "flood" if item["kind"] in ("river_flood", "rain") else item["kind"])
    threat = threat or "Extreme weather"
    m = sop.match(threat, hours=hours, likelihood=item["pct"], ics=item["ics"], validation=item["validation"], level=esc["level"], text=text,
                  prefer=sop.HAZARD_RULE.get(item["kind"]))
    rule = (m or {}).get("rule") or {}
    show = "popup" if esc["level"] in ("Act", "Emergency") else "map" if esc["level"] == "Prepare" else "noise"
    why = "; ".join(f"{s['rule']}: {s['effect']}" for s in esc["steps"])
    if disputed:  # consistency gate before the SOP: one ensemble sees it, the other does not
        show, why = "noise", "the ensembles disagree (one is below 5 %)"
    return {**item, "hours_to_event": round(hours, 1), "sop": {"version": sop.VERSION, "level": esc["level"], "steps": esc["steps"], "threat_type": threat,
                                                              "rule_id": rule.get("id"), "rule": rule.get("situation"), "fit": (m or {}).get("fit"),
                                                              "who": sop.matrix_row(esc["level"]).get("who"), "channel": esc["channel"], "level_source": esc["source"],
                                                              "first_actions": [sop.clean(a) for a in rule.get("immediate_actions", [])[:3]]},
            "show": show, "noise_reason": None if show != "noise" else (f"Inconsistent: {why}" if disputed else f"SOP level Watch ({why})")}


def build(ens: dict[str, list[dict]], floods: list[dict] | None, previous: dict | None, now: datetime) -> dict:
    """Ensemble blocks per model (same order as ``POINTS``) + flood blocks (``RIVERS``) -> forecast items."""
    prev = {(i["point"], i["kind"], i["day"]): i["pct"] for i in (previous or {}).get("items", [])}
    per_model: dict[str, list[dict]] = {m: [day_probs(member_days(b)) for b in blocks] for m, blocks in ens.items()}
    items: list[dict] = []
    coverage = {m: {"points": sum(1 for x in v if x), "hazards": sorted({k for x in v for k, _ in x})} for m, v in per_model.items()}
    for idx, pt in enumerate(POINTS):
        keys = set()
        for m in per_model:
            if idx < len(per_model[m]):
                keys |= set(per_model[m][idx])
        best: dict[str, dict] = {}
        for kind, day in keys:
            if day < now.date().isoformat():
                continue
            by_model = {m: per_model[m][idx][(kind, day)] for m in per_model if idx < len(per_model[m]) and (kind, day) in per_model[m][idx]}
            pct = round(statistics.fmean(v["pct"] for v in by_model.values()))
            if pct < MIN_PCT:
                continue
            sev = round(statistics.fmean(v["severe_pct"] for v in by_model.values()))
            agree = (len(by_model) >= 2 and all(v["pct"] >= AGREE_PCT for v in by_model.values())) or \
                ("multimodel" in by_model and by_model["multimodel"]["over"] >= 3)  # 3 independent models agree
            persistent = prev.get((pt["key"], kind, day), 0) >= MIN_PCT
            disputed = len(by_model) >= 2 and min(v["pct"] for v in by_model.values()) < DISPUTE_PCT
            it = {"id": f"wx-{kind}-{pt['key']}-{day.replace('-', '')}", "kind": kind, "label": LABEL[kind], "point": pt["key"], "place": pt["name"],
                  "country": pt["country"], "lat": pt["lat"], "lon": pt["lon"], "day": day, "pct": pct, "severe_pct": sev, "ics": ics_for(kind, sev),
                  "models": {MODEL_LABEL[m]: v for m, v in by_model.items()}, "agree": agree, "persistent": persistent,
                  "validation": "disputed" if disputed else "reported" if agree or persistent else "unconfirmed", "rule": RULES[kind]["text"],
                  "unit": RULES[kind]["unit"]}
            if kind not in best or (pct, sev, best[kind]["day"]) > (best[kind]["pct"], best[kind]["severe_pct"], day):  # ties: the earliest day
                best[kind] = {**it, "days_over": []}
            best[kind]["days_over"] = sorted({*best[kind].get("days_over", []), day})
        items += best.values()
    flood_status = "not fetched"
    if floods is not None:
        ok = 0
        for rv, f in zip(RIVERS, floods, strict=False):
            lv = return_levels(f.get("history") or {})
            fp = flood_probs(f.get("forecast") or {}, lv) if lv else None
            if not fp:
                continue
            ok += 1
            if fp["pct"] < MIN_PCT:
                continue
            persistent = any(prev.get((rv["key"], "river_flood", d), 0) >= MIN_PCT for d in [fp["day"]])
            items.append({"id": f"wx-river_flood-{rv['key']}-{fp['day'].replace('-', '')}", "kind": "river_flood", "label": LABEL["river_flood"],
                          "point": rv["key"], "place": rv["name"], "country": rv["country"], "lat": rv["lat"], "lon": rv["lon"], "day": fp["day"],
                          "pct": fp["pct"], "severe_pct": fp["severe_pct"], "ics": ics_for("river_flood", fp["severe_pct"]),
                          "models": {"GloFAS v4 ensemble": {**fp, "q2": lv["q2"], "q5": lv["q5"], "years": lv["years"]}}, "agree": False,
                          "persistent": persistent, "validation": "reported" if persistent or fp["pct"] >= 50 else "unconfirmed",
                          "rule": RULES["river_flood"]["text"], "unit": "m³/s", "days_over": [fp["day"]]})
        flood_status = f"{ok} of {len(RIVERS)} river points"
    items = [classify(i, now) for i in items]
    items.sort(key=lambda i: (["popup", "map", "noise"].index(i["show"]), -i["pct"], i["day"]))
    counts = {k: sum(i["show"] == k for i in items) for k in ("popup", "map", "noise")}
    return {"version": VERSION, "generated_at": now.isoformat(), "data_origin": "model", "countries": ["BE", "NL", "DE", "FR", "DK"],
            "days": DAYS, "points": len(POINTS), "rivers": len(RIVERS), "coverage": {"ensembles": coverage, "rivers": flood_status},
            "counts": {**counts, "total": len(items)}, "items": items, "rules": RULES, "labels": LABEL,
            "sources": [{"name": "ECMWF IFS ENS via Open-Meteo ensemble API", "licence": "CC BY 4.0 (Open-Meteo); ECMWF open data CC BY 4.0"},
                        {"name": "DWD ICON-EPS via Open-Meteo ensemble API", "licence": "CC BY 4.0 (Open-Meteo); DWD open data"},
                        {"name": "GloFAS v4 (Copernicus Emergency Management Service) via Open-Meteo flood API", "licence": "CC BY 4.0, Copernicus EMS attribution"}],
            "policy": {"min_pct": MIN_PCT, "agree_pct": AGREE_PCT,
                       "show": "Rules heatmap part B (likelihood x ICS x validation x time): Act/Emergency = pop-up, Prepare = map, Watch = noise; "
                               "SOP rulebook (sop-v1) gives the matching rule and actions",
                       "validation": "reported = both ensembles >= 20 % or the previous daily run had it; unconfirmed otherwise; "
                                     "confirmed needs an official warning (MeteoAlarm, off until its terms are checked)",
                       "probability": "share of ensemble members over the threshold, averaged over the ensembles; a forecast probability, not a damage probability"}}


def run(previous: dict | None = None, now: datetime | None = None, with_floods: bool = True) -> dict:
    now = now or datetime.now(UTC)
    t0 = time.monotonic()
    ens: dict[str, list[dict]] = {}
    errors = []
    for m in MODELS:
        try:
            ens[m] = fetch_ensemble(m, POINTS)
        except Exception as e:  # one ensemble may fail; the other still gives probabilities
            errors.append(f"{MODELS[m]}: {type(e).__name__}: {str(e)[:200]}")
    if not ens:
        try:
            ens["multimodel"] = fetch_multimodel(POINTS)
            errors.append(f"Ensemble API unreachable: multi-model fallback with {', '.join(ens['multimodel'][0]['models_used'])}")
        except Exception as e:
            errors.append(f"Multi-model fallback: {type(e).__name__}: {str(e)[:200]}")
    floods = None
    if with_floods:
        try:
            floods = fetch_flood(RIVERS, now.date())
        except Exception as e:
            errors.append(f"GloFAS: {type(e).__name__}: {str(e)[:200]}")
    if not ens and floods is None:
        raise RuntimeError("; ".join(errors))
    out = build(ens, floods, previous, now)
    out["errors"] = errors
    out["runtime_s"] = round(time.monotonic() - t0)
    return out


# ------------------------------------------------------------------------------------------------ store / read


def latest(db=None) -> dict:
    """Latest stored run (database first, then the snapshot file), with freshness. ``hours_to_event`` is recomputed now."""
    res = None
    stored_at = None
    if db is not None:
        try:
            from sqlalchemy import desc, select

            from ..core.models import MarketIngestRun

            row = db.scalars(select(MarketIngestRun).where(MarketIngestRun.source == SOURCE, MarketIngestRun.status == "success")
                             .order_by(desc(MarketIngestRun.id)).limit(1)).first()
            if row and row.detail:
                res, stored_at = row.detail[0], row.finished_at
        except Exception:
            db.rollback()
    if res is None and SNAPSHOT.exists():
        res = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    if res is None:
        return {"status": "not_run", "version": VERSION, "data_origin": "model", "items": [], "counts": {"popup": 0, "map": 0, "noise": 0, "total": 0},
                "note": "No forecast stored yet. Run python -m app.risk.weather_forecast --store."}
    now = datetime.now(UTC)
    gen = datetime.fromisoformat(res["generated_at"])
    age = (now - gen).total_seconds() / 3600
    today = now.date().isoformat()
    items = [classify({k: v for k, v in i.items() if k not in ("sop", "show", "noise_reason", "hours_to_event")}, now) for i in res.get("items", [])
             if i["day"] >= today]
    items.sort(key=lambda i: (["popup", "map", "noise"].index(i["show"]), -i["pct"], i["day"]))
    return {**res, "items": items, "counts": {**{k: sum(i["show"] == k for i in items) for k in ("popup", "map", "noise")}, "total": len(items)},
            "status": "stale" if age > STALE_HOURS else "ok", "age_hours": round(age, 1), "stored_at": stored_at.isoformat() if stored_at else None}


def store(result: dict) -> int:
    from ..core.db import get_sessionmaker
    from ..core.models import MarketIngestRun

    with get_sessionmaker()() as db:
        run_ = MarketIngestRun(source=SOURCE, status="success", points=len(result["items"]), detail=[result], finished_at=datetime.now(UTC))
        db.add(run_)
        db.commit()
        return run_.id


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m app.risk.weather_forecast")
    ap.add_argument("--store", action="store_true", help="write a market_ingest_runs row (needs DATABASE_URL)")
    ap.add_argument("--out", default="", help="write the result as JSON to this path")
    ap.add_argument("--previous", default="", help="previous result JSON (for the persistence check); default: the database or the snapshot")
    ap.add_argument("--no-floods", action="store_true")
    ap.add_argument("--dump", action="store_true", help="also print the result gzip+base64 on one log line (to copy it as the snapshot)")
    a = ap.parse_args(argv)
    previous = None
    if a.previous and Path(a.previous).exists():
        previous = json.loads(Path(a.previous).read_text(encoding="utf-8"))
    elif a.store:
        try:
            from ..core.db import get_sessionmaker

            with get_sessionmaker()() as db:
                previous = latest(db)
        except Exception as e:
            print(f"no previous run: {e}", file=sys.stderr)
    elif SNAPSHOT.exists():
        previous = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    res = run(previous, with_floods=not a.no_floods)
    if a.out:
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    if a.store:
        print("stored run", store(res))
    if a.dump:
        import base64
        import gzip

        print("WXDUMP " + base64.b64encode(gzip.compress(json.dumps(res, ensure_ascii=False, default=str).encode())).decode())
    print(json.dumps({"counts": res["counts"], "coverage": res["coverage"], "errors": res["errors"], "runtime_s": res["runtime_s"],
                      "top": [(i["label"], i["place"], i["day"], i["pct"], i["sop"]["level"], i["show"]) for i in res["items"][:15]]}, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
