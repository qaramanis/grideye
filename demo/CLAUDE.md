@AGENTS.md

# GRIDEYE demo — rules

Read the root `CLAUDE.md` first: its rules apply here too. This folder is the demo of GRIDEYE for a public website (user decision, 2026-12-15). `README.md` in this folder tells how it works.

- The demo is a copy of `apps/web` with the same pages and components. It has no database, no worker, no engine, no Redis and no embeddings service. The server code reads only the files of `snapshot/` (`lib/server/snapshot.ts`).
- Keep the function names and the answer shapes of `apps/web`: a module of `lib/server/` reads the snapshot in place of the database, and the components do not change for it.
- Nothing updates. No query polls (`refetchInterval`), and the clock of the views is the time of the snapshot (`hooks/use-minute.ts`).
- A control that needs a part that the demo does not have (a write, the engine, the alert bot, the live chat) is disabled, with the tooltip "Not available in demo" (`components/demo/not-in-demo.tsx`; a tap opens it on a phone). Do not hide it, and do not fake its result.
- The demo has no live chat (user decision, 2026-12-15: it is a demo). Do not add a Claude key, an engine or a chat route to it.
- The menu "Demo actions" (`components/demo/demo-actions.tsx`, in the bar of the live map) adds synthetic items in the browser (`lib/demo/triggers.ts`, `lib/demo/stage.ts`, `lib/demo/merge.ts`). Each view says that such an item is synthetic (§11 of the root file).
- Change the snapshot only with `pnpm snapshot` (`scripts/export-snapshot.mjs`). Do not edit its files by hand.
