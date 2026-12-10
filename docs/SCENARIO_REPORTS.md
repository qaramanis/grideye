# Scenario reports (`scenario-report-v1`)

A PDF report of one stored scenario run, in the layout of the team template `GridEye_Incident_Report_Template.pdf` (the same layout as the incident report of the reference app, `docs/INCIDENT_REPORTS.md`). User request of 2026-12-10: a "PDF report" button on each generated scenario, and a report that is stored once and is then available in each chat that shows the run.

## Flow

1. The person clicks "PDF report" in the scenario column (`apps/web/components/scenario-builder/report-button.tsx`). The button is disabled, and a status line says "Writing the report".
2. `POST /api/scenarios/runs/<runId>/report` (`apps/web/lib/server/scenario-reports.ts`):
   1. If the run has a report, it gives that report. Nothing is made two times.
   2. It loads the stored run (`sim_run`, kind `scenario_run`) and its event: our headline and summary, the evidence status, the first time GRIDEYE saw it, and up to 4 sources (outlet and title only, CLAUDE.md §8; independent and official sources first).
   3. Engine call 1, `POST /v1/report/scenario` with `render_pdf: false`: the report content, the **facts** (each number as the report writes it) and the **rule texts**.
   4. Claude writes the two texts of "State and situation" (`report-text-v1`, `packages/ai/src/report-text.ts`), with structured output. Code checks them: each number (also a number word) must be in the input, no word of a calculation (twice, half, ...), and each source ID must be in the input. With no API key, with the daily budget used (`LLM_DAILY_TOKEN_BUDGET_REPORT`), with an API error or when the check refuses the texts, the report has the rule texts. The reason is stored.
   5. Engine call 2, with the texts and `render_pdf: true`: the PDF (2 A4 pages, about 50 KB).
   6. The web app stores the row in `scenario_report` (unique for run and report version) and answers with its metadata.
3. The button becomes "Open report": `GET /api/scenarios/runs/<runId>/report/pdf` shows the stored PDF in a new tab.

A report takes about 3 to 5 seconds (most of it is Claude). The same input never costs tokens two times (`llm_result`).

## Storage

The PDF is in Postgres (`scenario_report.pdf`, `bytea`), next to its content JSON. There is no object store: a report is about 50 KB, and CLAUDE.md §3 says that only Postgres and Redis keep state. When the reports become many or large, an S3-compatible store is the next step; the table then keeps the object key in place of the bytes.

## What the report contains, and where each part comes from

| Part | Source |
|---|---|
| Report ID (`GE-<year>-S<4 digits>`), issued time, banner "WHAT-IF SCENARIO" | code (`engine/report/content.py`) |
| Escalation level, severity (ICS), validation, likelihood "n/a" | `sop-v1` escalation rules; ICS from the unserved energy and the new overloads of the run |
| Map (overview and zoom), points T, P, A1... | the run (target, lines out, new overloads), the event point that the run used, the grid model |
| State and situation | Claude (`report-text-v1`, checked by code) or the rule texts; one line under it says who wrote them |
| Timeline | event first seen, run calculated, scenario window, report issued |
| Evidence | the event with its evidence status, up to 4 sources (labels official, media, aggregator, copy), the engine headline and notes (label model) |
| Grid impact | the run: load cut off, lines out and overloaded, cost for Elia, value of lost load, price change, tariff, delay NPV loss, new load |
| Affected assets (model estimate) | `affected-v1`: substations near the target by threat type, with the modelled load and the rerouted flow of the run |
| Teams, actions, procedure, stand-down | `sop-v1` rulebook (`engine/report/data/sop_rules.json`, a draft of the team) and the actions of the run (`actions-v1`) |

## Limits

- A what-if has no likelihood. The level comes from the severity and the evidence only.
- The rulebook and its thresholds are starting assumptions of the team, not approved Elia or 50Hertz procedures. The footer of each page says so.
- The report language is English.
- A report is not made again when the engine or the prompt changes: a new report version (`scenario-report-v2`) gives a new row next to the old one.
