# Incident report PDFs (`incident-report-v1`, `sop-v1`)

GridEye makes a 2-page A4 incident report for any event alert or scenario result. People preview it in the app and download it as a PDF. The content follows the team template `GridEye_Incident_Report_Template.pdf` (eye logo top left, no sources paragraph). The look follows Elia Group's own reports (user, 10 Dec): Montserrat, orange bold section titles, dash bullets, tables with a slate header row in white bold text and thin grey row lines, a plain white page. No tinted boxes, coloured bars, chips or square dots. The Elia Group logo is top right on every page (`apps/api/app/reports/assets/client-logo.png`, supplied by the team).

Step-by-step guide to the code: [REPORTING_WORKFLOW.md](REPORTING_WORKFLOW.md).

## Where to find it in the app

- **Event Alerts** (`/event-alerts`): pick an event, then **Preview PDF** or **PDF** on the report card.
- **Scenario Builder** (`/scenario-builder`): **Preview PDF** or **PDF** on every result card. An unsaved result is sent as its card.

## What is on the report

| Section | Where the content comes from |
|---|---|
| Escalation band: ID, issued, level (Watch, Prepare, Act, Emergency), severity (ICS 0-3), likelihood, validation | Alert: `likelihood-v1`, severity and the evidence label. Scenario: no likelihood ("what-if"); severity from unserved energy and overloads. Level: `sop.escalation` |
| Maps: overview (Belgium or Germany) and incident area with the target (T), the event (P), nearby assets (A1, A2, ...), lines out and overloaded lines, distance rings, scale bar | Event point, nearest modelled substation, the grid result, the model network (`infra.network`) |
| State and situation, timeline, evidence | Alert or scenario fields, evidence labels as given |
| Grid impact: 4 numbers, and why this level | Grid model (`event_alerts.grid_impact` or the scenario engine), `event-cost` / `elia-cost`; each escalation step is listed |
| Affected assets (`affected-v1`): up to 6 other substations in short bullets, with distance, modelled load and why they are exposed; critical ones (380 kV, 150 MW or more, or cut off) have an orange dash | How the threat spreads: people (sabotage, protest) = the next critical substations of the same group within 30 km; fire = assets inside the spread rings of a 2 km/h front (planning assumption); cyber = substations in the same control area within 50 km (assumption: shared control systems; the CSIRT leads); weather = lines and substations in the same hazard region; grid = what the load flow cuts off or overloads. Load = `load-allocation-v1` share x country demand (model estimate) |
| Teams involved | Roles of the escalation matrix for the level; channels from `routing-v2` when the alert has them |
| Actions: Now / Next 24 h / Before event | The app's own actions first (by their deadline), then the matched SOP rule (immediate actions, physical measures, grid actions) |
| Standard operating procedure, stand-down criteria | The matched SOP rule (`sop.match`) |

Every number comes from a rule or a model. What-if reports carry a banner, and model values say "model output".

## SOP rulebook as data

- Source: `GridEye_SOP_Rulebook.xlsx` (44 rules, escalation matrix, read-me logic).
- Data: `apps/api/app/reports/data/sop_rules.json`. Rebuild it after a change of the workbook: `python apps/api/scripts/export_sop_rules.py path/to/GridEye_SOP_Rulebook.xlsx`, then bump `sop-v1`.
- Escalation (`sop.escalation`), as in the read-me: likelihood <40 Watch, 40-69 Prepare, >=70 Act; ICS 2-3 up one level, ICS 0 down one; unconfirmed down one (never below Prepare with ICS 3); under 24 h with likelihood >=70 up one; more than 7 days caps at Prepare; hard rules (attack in progress, confirmed armed or incendiary intent within 72 h, confirmed ICS 3) give Emergency.
- Matching (`sop.match`): the threat type must match (keywords, hazard kind or scenario type); then points for the time band, likelihood band, ICS, validation, the computed level and situation keywords. On a tie the higher level wins. The report says if the rule fits every band or is only the closest one.
- The rulebook is a draft of starting assumptions, not an approved Elia or 50Hertz procedure. The report says so.

## API

| Call | Returns |
|---|---|
| `GET /v1/incident-reports/alert/{alert_id}` | PDF for one event alert (ids from `GET /v1/risk/event-alerts`) |
| `GET /v1/incident-reports/scenario/{scenario_id}` | PDF for one saved scenario |
| `POST /v1/incident-reports/scenario` | PDF for an unsaved result card (body = the card); nothing is stored |
| `GET /v1/incident-reports/sop-rules` | The rulebook as JSON |

Query: `format=pdf` (default) or `format=json` (the report content the PDF is drawn from), `download=true` (attachment instead of inline). Permission: `events:read`.

## Code

- `apps/api/app/reports/sop.py`: rulebook, escalation, threat type, rule matching.
- `apps/api/app/reports/incident.py`: report content from an alert (`from_alert`) or a scenario card (`from_scenario`).
- `apps/api/app/reports/pdf.py`: draws the PDF.
- `apps/api/app/routers/reports.py`: the endpoints.
- `apps/grideye-web/src/components/incident-report.tsx`: the buttons and the preview dialog.
- Tests: `apps/api/tests/test_incident_report.py`.

## Renderer

fpdf2 (pure Python). The template script uses WeasyPrint, which needs Pango and Cairo; Vercel's Python runtime does not have them, so the API draws the same design with fpdf2. Fonts: Montserrat (SIL OFL 1.1), Latin subset, converted to TrueType by `apps/api/scripts/montserrat_ttf.py`. Map outlines: Natural Earth 1:50m (public domain).

The preview is the browser's own PDF viewer in a dialog. Some phone browsers do not show a PDF inside a page; the dialog then points to Download PDF.
