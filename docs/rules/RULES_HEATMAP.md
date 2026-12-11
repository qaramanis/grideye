# Rules heatmap

[`GridEye_Rules_Heatmap.xlsx`](GridEye_Rules_Heatmap.xlsx) puts every GridEye alerting rule on one sheet. [`rules-heatmap.png`](rules-heatmap.png) is a preview of it.

Live data only: synthetic and demo items are excluded. Colours: green 0 / Watch, yellow 1 / Prepare, orange 2 / Act, red 3 / Emergency, grey = no rule. Thresholds marked *Placeholder* are team assumptions, not calibrated.

![Rules heatmap preview](rules-heatmap.png)

## The four rating parameters

An item gets an escalation level from four inputs.

| Parameter | Values | Where it comes from |
|---|---|---|
| **Likelihood** | 0-100, in three bands: `< 40`, `40-69`, `>= 70` | Event alerts (`apps/api/app/risk/event_alerts.py`), hazard chance %, ensemble share (wx-forecast-v1) |
| **Severity** | ICS 0-3 (0 quiet, 1 noteworthy, 2 extensive, 3 wide-area / severe), with its own thresholds for each threat type (part A) | Brief severity, hazard chance -> ICS, P3-P0 priority scaled to 0-3 |
| **Validation** | confirmed or reported / unconfirmed | Evidence status; unconfirmed news is capped at ICS 2 |
| **Time to event** | `>7 d`, `3-7 d`, `1-3 d`, `<24 h` (incl. ongoing) | Event date or forecast hour |

The result is a level and a channel:

| Level | Meaning | Channel |
|---|---|---|
| Watch | Dashboard only | email (digest) |
| Prepare | Owners check and prepare | email |
| Act | Owners act now | email, or message + call at likelihood >= 70 |
| Emergency | Crisis cell | adds a direct police call (112 / 101) |

Likelihood >= 70 switches the channel from email to an automated message + call.

## Sheet sections

- **A. Intensity:** each threat and event type (sabotage, metal theft, protests, permits, drones, state/hybrid, cyber, terrorism, geopolitics, extreme weather, space weather, cascading events, accidents, supply chain, insider, load), its live source, the ICS 0-3 thresholds, what GridEye sees at each lead time, whether it is live or calibrated, and the SOP rules it maps to.
- **B. Escalation heatmap:** likelihood band x ICS x validation x time to event -> level and channel (96 cells), from the SOP rulebook escalation matrix. Highest match wins:
  - Emergency = confirmed ICS 3, or likelihood >= 70 within 24 h at ICS >= 2.
  - Act = confirmed/reported within 3 days with likelihood >= 70, or ICS >= 2 with likelihood >= 40.
  - Prepare = likelihood >= 40, or unconfirmed at ICS >= 2; more than 7 days out only at ICS >= 2 (or >= 70 at ICS >= 1).
  - Watch = everything else.
- **C. One 0-100 axis:** all scaled thresholds side by side (likelihood -> SOP level and app band, hazard chance -> ICS, relevance -> priority, source reliability, P(noise), distance to a site).

## Modifiers on every type

- Unconfirmed news is capped at ICS 2.
- Disputed sources: -20 likelihood.
- Syndicated copies and social posts never count as a second source.
- P0/P1 items, tracked companies and items marked relevant are never hidden by the noise filter.

## Used by the app: alert rule `alert-v1` (10 Dec 2026)

The worker reads part B for every alert (`apps/worker/src/score/escalation.ts`, TASKS.md T4.3):

- **Weather forecast items:** the level and the channel that `wx-forecast-v1` stores.
- **News events:** code makes the four inputs from the stored fields of the event:
  - likelihood band from the action level of the classification (3: `>= 70`, 2: `40-69`, else `< 40`), one band lower when the sources disagree. The confidence of `evidence-v1` is not the likelihood: it says if the story is true, and that is the validation.
  - ICS from part A by type (security incident, blockade or protest, permit, geopolitics, other energy news), with the distance to the 185 Elia Group substations of 220-380 kV in `grid-osm-v1` when the place has city precision or better. Unconfirmed news is capped at ICS 2.
  - validation from the evidence status; time from the date of an announced demonstration, else now.
- **Routing:** Watch goes only into the daily digest. Prepare, Act and Emergency make one alert for each level that an item reaches. "email" goes to the email channel, "message" to Slack and Teams. GRIDEYE has no call channel, so the message asks the reader to call. A **police call is never automatic**: the message says that the crisis cell decides.
- **Where the workbook and the app differ:** a Watch cell at likelihood `>= 70` names "message + call", but the level table says Watch is the dashboard only: the app follows the level table. Part A is reduced: terrorism, insider threat and P0 of the grid incidents have no rule in the app.

## Check against `develop` (10 Dec 2026)

The workbook was written on 9-10 Dec against older commits. Compared with `develop` at `d7aa97b`:

- **Part B matches the code.** All 96 cells equal `apps/api/app/risk/data/escalation_heatmap.json` and `apps/worker/src/weather/sop-data.ts`, which the weather forecast already reads.
- **Part A hourly hazards match** `apps/api/app/risk/hazards.py` (grid-hazards-v1): storm 20/25/30 m/s -> 30/55/80 %, heat 32/35 °C -> 25/45 %, wildfire 28 °C / 30 % RH / 6 m/s, icing factors. News priority matches `apps/api/app/intel/scoring.py` (relevance 35 / 55 with severity >= 3 / 80).
- **Not in the workbook yet:** the daily ensemble forecast wx-forecast-v1 ([WEATHER_FORECAST.md](../WEATHER_FORECAST.md)) has its own weather thresholds: storm gust >= 25 m/s ICS 2 / >= 30 m/s ICS 3, cold <= -10 / -15 °C, heat >= 32 / 35 °C (ICS 1 / 2), snow >= 10 / 20 cm, rain >= 40 / 60 mm a day, and **river flood** (GloFAS 2-year / 5-year flood, ICS 3 when >= 50 % of members). Part A still lists river flooding as "not built" and has the older 7-day city flags (frost -7 °C, rain 20 mm).
- **Still open, not changed here:**
  - The event-alert likelihood bands are 30 / 50 / 70 (`event_alerts.py`), the SOP bands are 40 / 70.
  - The SOP rulebook storm rule (SOP-024) says gusts > 100 km/h; the code's severe level is 108 km/h (30 m/s).
  - 8 of the 44 SOP rows give a different level than the rulebook's own matrix (listed under part B in the sheet).
  - Terrorism cannot go above ICS 1; insider threat has no rule; wildfire and heat cannot reach ICS 3.
