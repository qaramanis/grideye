# GRIDEYE demo

The demo of GRIDEYE for a public website (user decision, 2026-12-15). It is a Next.js app with the pages of `apps/web`, but it has no database, no worker, no engine, no Redis and no embeddings service. All data comes from a snapshot of a running GRIDEYE stack, in the folder `snapshot/`. The host is Vercel.

## Run it

```bash
pnpm install          # at the root of the repository (pnpm workspace)
cd demo
pnpm dev              # http://localhost:3100 (set DEMO_PORT for another port)
```

The demo needs no `.env` and no Docker container. Other commands, in this folder:

```bash
pnpm build && pnpm start   # production build, http://localhost:3100
pnpm lint && pnpm typecheck
pnpm snapshot              # writes the snapshot again (see below)
```

The root `pnpm dev` does not start the demo (`--filter=!@grideye/demo`).

## What the demo shows

| Page | In the demo |
|---|---|
| Live Grid Map | The grid, the events, the weather forecast and the outages of the snapshot. "Simulate" plays the stored engine runs, with their flow fields and market models. |
| Signals | All fetched items of the snapshot (title, link, outlet only). |
| Events | All events of the snapshot, with the same filters. |
| Scenarios | The stored chats, with their scenarios, market models, actions and PDF reports. The demo has no live chat. |
| Administration (Settings, Logs) | Not in the demo. Its paths go to the live map. |

**The demo clock.** Nothing updates, and no query polls. The views use the time of the snapshot as "now", so an age ("4 d ago") is relative to it. The top bar shows "Snapshot of <time> UTC" in place of the data age and the clock.

**Not available in demo.** A control that needs a part that the demo does not have is disabled. A tooltip on hover or focus says "Not available in demo" (`components/demo/not-in-demo.tsx`). A phone has no hover, so a tap opens it too, and a tap outside it closes it:

- the text box of the scenario chat. The demo has no live chat (user decision, 2026-12-15: it is a demo). The chat tools need the engine, and the demo has none. The send code stays, as in `apps/web`, and `scenarioChatEnabled()` (`lib/server/scenario-chat.ts`) is false;
- "Delete scenario";
- "PDF report" of a run with no stored report (all runs of the snapshot have one: the button shows "Open report");
- "Run the market model" of a run with no stored market model;
- "Make scenarios" on an event or a forecast item with no stored chat. With a stored chat, the link opens it.

The map chat ("Ask GRIDEYE") is disabled, as in `apps/web`.

## Live stage: "Demo actions"

The menu "Demo actions" in the bar of the live map (top left, after the three views; "Demo" on a phone) has three triggers. It hides while a simulation plays. Each trigger is an on/off switch, and the title of a trigger that is on is blue. On: one prepared item comes into all views in this browser tab, and the live map goes to it and opens its panel. Off (a second click): the item, its panel and its toast go.

| Trigger | What it adds | Stored chat |
|---|---|---|
| Emergency: arson at a 380 kV pylon | An event at the level "act now" near Drogenbos, with an Emergency alert: the toast slides in on the map, and "N events to act now" counts it. | Line 5384 Drogenbos to Brussels out for 24 hours (Emergency) |
| Weather: storm gusts at the port of Antwerp | A forecast item at the level Act, for the day after the snapshot. | Doel substation lost in storm gusts (about EUR 7.7 m for Elia) |
| Outage: the ALEGrO link trips | An event at the level "act now" at Lixhe. | ALEGrO out for 48 hours with 1,000 MW of import lost |

Each trigger item is synthetic data (`data_origin` synthetic), and each view says so: the badge on the event list, the "Data" row of the map panel, the text of the toast (root `CLAUDE.md` §11). Its scenarios are real model output: GRIDEYE calculated them before the snapshot was taken. The demo sends no message to Slack, Teams or email.

The Emergency toast shows each time the arson trigger is turned on. The toast area is below the popups (`components/ui/sonner.tsx`), so the menu opens over a toast.

The stage is in the session storage of the browser (`lib/demo/stage.ts`): a reload keeps it, a new tab starts with none. "Reset demo" turns all triggers off. The server keeps no state.

To add a trigger, make its chat in GRIDEYE first, take a new snapshot, then add the trigger to `lib/demo/triggers.ts` with the chat id and the id of the run.

## The snapshot

`pnpm snapshot` (`scripts/export-snapshot.mjs`) writes the folder `snapshot/` again from zero. It needs a running GRIDEYE stack:

- the web app of `apps/web` at `GRIDEYE_URL` (default `http://localhost:3000`; `pnpm --filter web dev`), with the engine for the flow fields;
- the database at `DATABASE_URL` (default: the value in the root `.env`).

The files are the answers of the GET routes of `apps/web`, so the demo gives the browser the same shapes. Only the chats come from the database, because `apps/web` has no GET route for one chat.

| File | Content |
|---|---|
| `manifest.json` | The time of the snapshot, the commit, and the stored chat of each event and forecast item ("Make scenarios"). The browser reads it. |
| `status.json`, `alerts-emergency.json` | The top bar state and the Emergency alerts. |
| `events.json`, `events-map.json` | All events (all views) and the active events with a point. |
| `articles.json` | All fetched items: title, link, outlet, pre-filter result. No article text (§8). |
| `weather-forecast.json`, `outages-map.json` | The map layers. |
| `chats.json`, `chats/<id>.json` | The chats with at least one created scenario, with all their turns. |
| `runs/<id>.json` | One engine run with its market model (`grid_zonal`) and its report metadata. |
| `flows/<id>.json` | The flow field of a run for the map (`flow-field-v2`). |
| `reports/<id>.pdf` | The PDF report of a run. |
| `map-scenarios.json` | The runs that the map picker lists: the newest version of each scenario. |

The script stops with a warning for a file above 4 MB: the answer of a Vercel function must stay below 4.5 MB. The snapshot of 2026-12-15 has 59 files and 5.3 MB.

The server reads the files with `lib/server/snapshot.ts`. In production it keeps each file in memory; in development it reads the file for each request, so a new snapshot shows at once. `next.config.ts` adds the folder to each function bundle (`outputFileTracingIncludes`).

## Deploy on Vercel

- Import the repository, and set the **Root Directory** to `demo`. Keep "Include files outside the root directory in the Build Step" on: the demo uses the workspace packages (`packages/shared`, `packages/engine-client`) and the grid data of `apps/engine/src/engine/grid/data/`.
- Framework preset: Next.js. Keep the install and build commands of the preset.
- The app needs no environment variable: no key, no database, no service.
- Set one build variable: `ENABLE_EXPERIMENTAL_COREPACK=1`, for Production and Preview. Without it, Vercel chooses the pnpm version from the lock file (`lockfileVersion: '9.0'`), and that can be pnpm 9. With it, Vercel uses the version of `packageManager` in the root `package.json` (pnpm 12.18.0), which knows the settings of `pnpm-workspace.yaml` (`allowBuilds`).
- The region is `fra1` (`vercel.json`).
- Visitor tracking: Vercel Web Analytics (`@vercel/analytics`, the component `<Analytics />` in `app/layout.tsx`, user request of 2026-12-15). It counts the page views and the visitors, with no cookies. Turn it on one time in the Vercel project: Analytics, then Enable. Until then, the script `/_vercel/insights/script.js` gives HTTP 404 and nothing is counted. The data shows in the Analytics tab of the project. In development (`pnpm dev`) the component sends nothing: it only writes to the browser console.
- A deploy from git needs the folder `snapshot/` in git. The root `CLAUDE.md` says "do not commit data dumps": the snapshot holds only what the public pages show (no article text, no personal data), but the team decides if it goes into git. Another way is the Vercel CLI: run `vercel deploy` at the root of the repository, not in this folder, because the build needs the workspace packages; the Root Directory of the project gives the folder `demo`.

## Known limits

The user accepted these on 2026-12-15.

- The data gets older each day: the top bar gives the time of the snapshot. Take a new snapshot before a deploy for newer data.
- The ALEGrO chat shows a small impact (no new overload, EUR 0 for Elia): the model absorbs the loss. It is a true result, but a harsher case would show more on the stage.

## Differences from `apps/web`

- `lib/server/*`: the same functions, but each one reads the snapshot. No `db`, `llm-store`, `llm-usage`, `env`, `weather` or `notify-settings` module.
- `lib/demo/*`: the snapshot manifest, the triggers, the stage store, the merge of trigger items into the views, the "Make scenarios" links.
- `components/demo/*`: the "Demo actions" menu and the "Not available in demo" wrapper.
- No POST or DELETE route, no administration pages, no health route, no polling.
- Vercel Web Analytics in the root layout (`app/layout.tsx`). `apps/web` has none.
