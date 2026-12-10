# HackRally sync for docs/TASKS.md

The team tracks the tasks of [TASKS.md](TASKS.md) also in HackRally, project `GRD` (Grideye). TASKS.md stays the source of truth. HackRally is the team's board. The rule is in [../CLAUDE.md](../CLAUDE.md) §13.

## When to sync

Each time you change a task in TASKS.md, make the same change in HackRally in the same session:

| Change in TASKS.md | Change in HackRally |
|---|---|
| New task | New issue at the end of the sprint of its workstream. Add it to the map below. |
| New workstream | New sprint `WSn - Title (note)`, then its issues. |
| Text of a task changes | Update the title or the description. |
| Owner set | Assignee. `qaramanis` is the user Apostolos. The other users are Antonis, Muhammad and Narmin. |
| Owner set, task not ticked | Status In Progress. |
| Task ticked `[x]` | Status Done. An issue that holds more than one task (GRD-1, GRD-7, GRD-28) is Done only when all its tasks are ticked. Until then it is In Progress. |
| Note in the header line (`Done: … Open: …`, `Smoke test: …`) | Last bullet of the description: `- Progress: …`. In an issue that holds more than one task, say which task the note is about. |
| Task removed or merged | Tell the user. Do not delete an issue yourself. |

## Field rules

- **Title:** the task title without its ID, its priority and the final period. A version tag goes in square brackets, for example `Risk index [risk-v1]`.
- **Description:** the bullets of the task as Markdown (`- `, sub-bullets indented with 2 spaces).
  - Remove backticks and bold. Keep a code span only around text with `<…>` (for example `LLM_DAILY_TOKEN_BUDGET_<TASK>`), because the HackRally renderer drops raw HTML.
  - Do not copy the header fields (priority, Owner, Needs, For). Write "troullos" as "reference".
  - A task with no bullets has no description.
- **Type** task, **priority** medium (P0/P1/P2 are not mapped), no labels, no estimate.
- **Due date:** from `Target` only (Wed = 2026-12-09, Thu = 2026-12-10, Fri = 2026-12-11).
- Sprints have no goal and no dates.

## Task-to-issue map

Issue titles have no task IDs, and some titles are the same in two sprints ("Sites", "Channels"). Use this map to find an issue.

| WS | Sprint | Issues |
|---|---|---|
| WS0 | `Back-End` | T0.1 GRD-14 · T0.3, T0.4, T0.5 GRD-7 (Project Dockerization) · T0.6 GRD-42 · T0.7 GRD-43 · T0.8 GRD-15 · T0.9 GRD-16 · T0.10 GRD-44 · T0.11 GRD-45 · T0.12 GRD-46 · T0.2: no issue |
| WS1 | `Web Services 1 - Sources and Ingestion` | T1.2 GRD-17 · T1.3 GRD-18 · T1.4 GRD-19 · T1.7 GRD-20 · T1.13 GRD-21 · T1.14 GRD-22 · T1.5, T1.6, T1.8–T1.11: bullets in GRD-1 (Find Sources) · T1.1, T1.12: no issue |
| WS2 | `Web Services 2 - AI enrichment` | T2.0 GRD-23 · T2.1 GRD-24 · T2.2 GRD-26 · T2.3 GRD-27 · T2.4 and T2.5 GRD-28 · T2.6–T2.10 GRD-29–GRD-33 · T2.11 GRD-47 · T2.12 GRD-106 · T2.13 GRD-107 |
| WS3 | `Web Services 3 - Registry and geo data` | T3.1–T3.8 GRD-34–GRD-41 · T3.9 GRD-117 |
| WS4 | `WS4 - Risk Scoring and Signals (queue score)` | T4.1–T4.7 GRD-48–GRD-54 |
| WS5 | `WS5 - Engine (apps/engine)` | T5.1–T5.6 GRD-55–GRD-60 · T5.7 GRD-109 |
| WS6 | `WS6 - Use Cases (worker logic + web API)` | T6.1–T6.5 GRD-61–GRD-65 · T6.6 GRD-110 |
| WS7 | `WS7 - Web (apps/web)` | T7.1–T7.11 GRD-66–GRD-76 · T7.12 GRD-108 · T7.13 GRD-111 · T7.14 GRD-112 · T7.15 GRD-113 · T7.16 GRD-114 · T7.17 GRD-115 · T7.18 GRD-116 |
| WS8 | `WS8 - Demo and Quality` | T8.1–T8.6 GRD-77–GRD-82 |
| WS9 | `WS9 - Live Demo POC (after the hackathon, P2)` | T9.1–T9.6 GRD-83–GRD-88 |
| WS10 | `WS10 - Non-technical Tasks (research, language, test, pitch)` | T10.1–T10.17 GRD-89–GRD-105 |

The other GRD issues (GRD-2 to GRD-6, GRD-8 to GRD-13, GRD-25) are the team's own items. They have no task in TASKS.md. Do not change them.

## How to write to HackRally

HackRally is at `/Users/apostoloskaramanis/Projects/hackrally`. Its `.env` points to the live database (Neon). Its `.env.local` points to a local copy: do not use that one for the sync.

- Use the HackRally UI, or a `tsx` script that calls the HackRally services: `createSprint` (`src/features/sprints/service.ts`), `createIssue` and `updateIssue` (`src/features/issues/service.ts`), with the actor Apostolos. The services lock the project row, give the issue number and the rank, and write the activity rows. Never write SQL to the `issue`, `sprint` or `activity` tables.
- Run the script from the HackRally folder with the live env: `set -a; source .env; set +a; pnpm exec tsx --conditions=react-server <script>`. The `react-server` condition makes `server-only` an empty module. A script outside the HackRally folder needs a `node_modules` link to HackRally's `node_modules`.
- Validate each input with the HackRally Zod schemas (`createIssueSchema`, `updateIssueSchema`, `createSprintSchema`).
- Do a dry run first. Before the write, make sure that `project.issue_counter` did not change since the dry run (somebody can edit the board at the same time).
- More than one session can sync at the same time. Before you update an issue, read it again. If its status, assignee or description changed since your check, stop and read the change: do not write over it.
- To read only: `PGSSLROOTCERT=system psql "$DATABASE_URL"` (Neon needs `sslmode=verify-full`).
- Never print, log or copy the connection string or any other value of HackRally's `.env`.
- If you cannot reach the HackRally database (for example on another machine), tell the user which issues to change.
