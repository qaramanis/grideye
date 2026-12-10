# Extreme-weather forecast layer (`wx-forecast-v1`)

A daily forecast of extreme weather for Belgium, the Netherlands, Germany, France and Denmark, shown on the Global Intelligence Map (`/map`) next to the media events. Each item has a probability. A click on it continues the GridEye workflow: scenario, grid impact and actions, then the incident report with its SOP.

## What it forecasts

| Hazard | Event level (ICS) | Severe level (ICS + 1) | Source |
|---|---|---|---|
| Storm gusts | daily max gust >= 25 m/s, 90 km/h (ICS 2) | >= 30 m/s, 108 km/h | ECMWF ENS, ICON-EPS |
| Line icing | >= 2 h with an icing chance >= 50 % in the `grid-hazards-v1` table (ICS 2) | >= 2 h at >= 70 % | ECMWF ENS, ICON-EPS |
| Severe cold | daily min <= -10 °C (ICS 1) | <= -15 °C | ECMWF ENS, ICON-EPS |
| Heat | daily max >= 32 °C (ICS 1) | >= 35 °C | ECMWF ENS, ICON-EPS |
| Wildfire weather | `grid-hazards-v1` fire rule: T >= 28 °C, RH <= 30 %, wind >= 6 m/s (ICS 1) | rule >= 45 % | ECMWF ENS, ICON-EPS |
| Heavy wet snow | >= 10 cm in a day (ICS 1) | >= 20 cm | ECMWF ENS, ICON-EPS |
| Extreme rain (flash flood) | >= 40 mm in a day (ICS 1) | >= 60 mm | ECMWF ENS, ICON-EPS |
| River flood | discharge >= the 2-year flood (median annual max 1991-2020 at the same GloFAS cell) (ICS 1) | >= the 5-year flood; ICS 3 when >= 50 % of members | GloFAS v4 ensemble |

The ICS tiers follow `GridEye_Rules_Heatmap.xlsx`, part A. There are 53 weather points (cities, grid hubs, coast; no summits, where icing and storms are normal and no line runs) and 16 river points (Meuse, Sambre, Scheldt, Rhine, Moselle, Elbe, Saale, Oder, Seine, Loire, Rhône, Gudenå).

## How the probability is made

An ensemble runs the same weather model 40 to 51 times from slightly different starting states. The probability is the share of members over the threshold on that day. Each member and day is one event with weight 1/members. CLIMADA's `StormEurope.from_icon_grib` uses the same method for ICON-EPS gusts. We use the method, not the code (CLIMADA is GPL-3 and needs GRIB tools).

- probability = mean over ECMWF IFS ENS (51 members) and DWD ICON-EPS (40 members) of (members over / members)
- the item keeps the worst day of the next 7 days per place and hazard (rivers: next 10 days)

It is a forecast probability that the weather reaches the threshold, not a probability of damage to the grid.

## What is consistent enough, and what pops up

1. Below 20 %: dropped, not a signal.
2. Consistency: when one ensemble is below 5 % and the other carries the mean over 20 %, the item is **disputed** and goes to noise, whatever its SOP level.
3. Validation: **reported** when both ensembles are at 20 % or more, or when the previous run had the same hazard, place and day. Otherwise **unconfirmed**. **Confirmed** needs an official warning. MeteoAlarm would give it, but stays off until its terms are checked (CLAUDE.md §8).
4. The SOP rulebook (`sop-v1`, sheet "SOP rules" of `GridEye_SOP_Rulebook.xlsx`, and the escalation heatmap) turns probability, ICS, validation and time left into a level:
   - **Act / Emergency**: pop-up, plus an event alert with grid impact, actions, routing and the incident report;
   - **Prepare**: on the map and in the event alerts;
   - **Watch**: noise. It is listed with the reason, and is off the map unless "Show noise" is ticked.

To swap in a new rulebook, export it with `apps/api/scripts/export_sop_rules.py` and the split follows.

## Where it runs

- `.github/workflows/weather-forecast.yml` runs at 05:15 and 17:15 UTC (after the 00 and 12 UTC ensemble runs). Scheduled runs start only from the default branch. It stores one `market_ingest_runs` row (source `wx-forecast`) when the `GRIDEYE_DATABASE_URL` secret is set, and always keeps the JSON as an artifact.
- `GET /v1/risk/weather-forecast` reads the newest run (database first, else `apps/api/app/risk/data/wx_forecast_latest.json`), drops past days, and computes the time left and the SOP level again at request time. A run older than 36 h is marked stale.
- Items at Prepare or higher join `GET /v1/risk/event-alerts` as hazard events. A hazard that the 72 h `grid-hazards-v1` rule already raised for the same kind, country and day is not added twice.
- Run it by hand: `cd apps/api && python -m app.risk.weather_forecast --out wx.json [--store]`.
- The team map of `apps/web` reads `apps/web/public/weather/forecast.json` (the items of the newest run, classified at export time, past days dropped in the browser). Refresh it after a run: `cd apps/api && .venv/bin/python -m scripts.export_web_weather`. It draws Prepare and Act items as icons; noise stays off the map.

## Sources and licences

- Open-Meteo ensemble API and flood API, CC BY 4.0. The free tier is for non-commercial use, so a production setup needs an Open-Meteo API plan or the data straight from ECMWF and DWD open data.
- ECMWF open data (CC BY 4.0), DWD open data, and Copernicus EMS GloFAS (CC BY 4.0, with attribution).

## Limits

- The thresholds are planning rules, not fitted to grid damage. A backtest against the historical events in the rules workbook is the next step.
- The points are a sample, not a full grid. A hazard between two points can be missed.
- Wildfire uses a fire-weather proxy, not the EFFIS Fire Weather Index. EFFIS, MeteoAlarm warnings and lightning are the next sources.
