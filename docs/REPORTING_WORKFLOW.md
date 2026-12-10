# Reporting workflow: simulation, actions and SOP to the incident report

This guide says what the reporting code does, step by step, for a person or an agent who has to change it. Every number on a report comes from a rule or the grid model. No LLM writes any part of it.

The code is in `apps/api/app/reports/`. It came in with PRs #12, #13 and #15 to #17. The user-facing description and the API are in [INCIDENT_REPORTS.md](INCIDENT_REPORTS.md).

```
alert (event_alerts)  ─┐                                        ┌─► affected assets (affected-v1)
                       ├─► incident.py ─► sop.escalation ─► sop.match ─► actions + teams ─► pdf.render ─► 2-page PDF
scenario result card ──┘    (inputs)       (level)          (SOP rule)
```

## 1. Inputs (`incident.py`)

| Entry point | Takes | Uses |
|---|---|---|
| `from_alert(rep, alert)` | An event alert from `risk/event_alerts.py` and its report | Likelihood 0-100 (`likelihood-v1`), the evidence label, hours to the event, the grid result with the nearest substation out (`grid_impact`), the routing (`routing-v2`) and the alert's own actions |
| `from_scenario(card, event, db=db)` | A scenario result card (saved, or unsaved from the browser) | Unserved MWh, overloaded lines, Elia cost (`elia-cost`), the engine's ranked actions (`actions-v1`). A scenario has no likelihood |

## 2. Severity and escalation level (`sop.py`)

- Severity (ICS 0-3). Alert: from the event's severity. Scenario (`_scenario_ics`): unserved energy of 10,000 MWh or more gives ICS 3, any unserved energy gives ICS 2, overloads only give ICS 1, otherwise ICS 0.
- Level (`escalation`), as in the rulebook read-me:
  - The likelihood sets the start: under 40 is Watch, 40-69 is Prepare, 70 or more is Act. A scenario starts at Prepare.
  - ICS 2-3 moves the level up one, and ICS 0 moves it down one.
  - An unconfirmed event moves the level down one, but never below Prepare with ICS 3.
  - An event under 24 h away with a likelihood of 70 or more moves the level up one.
  - An event more than 7 days away is capped at Prepare.
  - The hard rules (an attack in progress, confirmed armed or incendiary intent within 72 h, a confirmed ICS 3) give Emergency.
  - Each step is kept and printed on the report ("Why Act").

## 3. SOP rule (`sop.py`)

- Rulebook: the 44 rules of `GridEye_SOP_Rulebook.xlsx`, stored as `data/sop_rules.json` (rebuild with `scripts/export_sop_rules.py`).
- `threat_type` finds the threat type from keywords, the hazard kind or the scenario type.
- `match` keeps the rules of that threat type and scores them: time band 3, likelihood band 2, ICS 2, validation 1, the same level 2, situation keywords 4. The highest score wins. On a tie the higher level wins. The report says if the rule fits every band (`exact`) or is the closest one.

## 4. Actions and teams (`incident.py`)

- `_columns` makes the three action columns, **Now**, **Next 24 h** and **Before the event**. The app's own actions come first, put in a column by their deadline. The SOP rule's immediate actions, physical measures and grid actions (`sop.split_actions`) follow. Each column holds at most 4 items.
- `_teams` takes the roles of the escalation matrix for the level. The channels come from the alert's routing when it has one.
- The stand-down rule and the SOP steps come from the matched rule.

## 5. Affected assets (`affected-v1`)

- `threat_mode` picks how the threat spreads: people (sabotage, protest), fire, cyber, weather or grid.
- `affected_assets` lists up to 6 other 220-380 kV substations for that mode. Each one has its distance and its modelled load (`load-allocation-v1` share x country demand). A substation is critical at 380 kV, at 150 MW or more, or when the model cuts it off.

## 6. The report model and the PDF

- `_assemble` builds one dict (`incident-report-v1`): ID, level, band values, map points and lines, situation, timeline, evidence, grid impact, affected assets, teams, actions, SOP and stand-down. `format=json` on the API returns this dict.
- `pdf.render` draws it as 2 A4 pages with fpdf2 (pure Python, so it runs on Vercel). It uses the Elia report style: Montserrat, orange section titles, dash bullets and slate table headers. The Elia Group logo is top right (`assets/client-logo.png`).
- `routers/reports.py` serves it at `/v1/incident-reports/alert/{id}`, `/v1/incident-reports/scenario/{id}` and `POST /v1/incident-reports/scenario`. `apps/grideye-web/src/components/incident-report.tsx` adds the Preview PDF and Download buttons to Event Alerts and to the scenario results.

## Where to change what

| To change | Edit | Then |
|---|---|---|
| SOP rules or the escalation matrix | the Excel rulebook, then `scripts/export_sop_rules.py` | bump `sop-v1` |
| Escalation logic or rule scoring | `sop.py` | bump `sop-v1`, update `DATA_MODEL.md` |
| Severity of a scenario, the action columns, teams | `incident.py` | bump `incident-report-v1` |
| Spread rules of affected assets | `incident.py` (`SPREAD_RULE`, `affected_assets`) | bump `affected-v1` |
| Layout or style | `pdf.py` | keep it on 2 pages (render the 3 demo alerts) |

Tests: `apps/api/tests/test_incident_report.py`.
