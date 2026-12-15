#!/usr/bin/env node
// Writes the snapshot of the demo (demo/README.md) from a running GRIDEYE stack: the web app of
// apps/web (GRIDEYE_URL, default http://localhost:3000) and its database (DATABASE_URL, else the value
// in the root `.env`). Run it from the folder demo: `pnpm snapshot`.
//
// The files are the answers of the GET routes of apps/web, so the demo gives the browser the same
// shapes. Only the stored chats come from the database, because apps/web has no GET route for one chat.
// Article text is never in the snapshot: the routes give only the title, the link and the outlet (§8).
//
// Each run of the script writes the folder `snapshot/` again from zero.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const DEMO_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO_DIR = path.dirname(DEMO_DIR);
const OUT = path.join(DEMO_DIR, "snapshot");
const ROOT_ENV = path.join(REPO_DIR, ".env");
if (!process.env.DATABASE_URL && existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);

const BASE = process.env.GRIDEYE_URL ?? "http://localhost:3000";
/** The largest answer of a function on the host (Vercel): 4.5 MB. A file over this limit is a fault. */
const MAX_ANSWER_BYTES = 4_000_000;
const EVENT_PAGE = 100;
const ARTICLE_PAGE = 100;

async function getJson(route) {
  const response = await fetch(new URL(route, BASE));
  if (!response.ok) throw new Error(`GET ${route} answered HTTP ${response.status}`);
  return response.json();
}

async function getBytes(route) {
  const response = await fetch(new URL(route, BASE));
  if (!response.ok) throw new Error(`GET ${route} answered HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const written = [];
async function write(name, value) {
  const file = path.join(OUT, name);
  await mkdir(path.dirname(file), { recursive: true });
  const body = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  await writeFile(file, body);
  written.push({ name, bytes: body.byteLength });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The end of the first message of a chat from a weather forecast item (weather-layers.tsx). */
const FORECAST_ITEM = /Forecast item (\S+)\.\s*$/;

/** The ids of the engine runs in the stored lines of a chat (as `runIdsOf` of apps/web). */
function runIdsOf(turns) {
  const ids = new Set();
  for (const turn of turns) {
    for (const line of turn.events ?? []) {
      const runId = line?.type === "scenario" ? line.answer?.runId : null;
      if (typeof runId === "string" && UUID.test(runId)) ids.add(runId);
    }
  }
  return [...ids];
}

/**
 * The run of the newest version of each scenario of a chat. A chat can hold many scenarios, and each
 * change of one is a new version with its own run: the scenario picker of the map lists only the newest.
 * The rule of `withScenario` (components/scenario-builder/chat-replay.ts): a created scenario goes at the
 * end and is the current one; an update replaces the current one.
 */
function latestRunIdsOf(turns) {
  const items = [];
  let current = -1;
  for (const turn of turns) {
    for (const line of turn.events ?? []) {
      const runId = line?.type === "scenario" ? line.answer?.runId : null;
      if (typeof runId !== "string" || !UUID.test(runId)) continue;
      if (line.action === "created" || current < 0) {
        items.push(runId);
        current = items.length - 1;
      } else {
        items[current] = runId;
      }
    }
  }
  return items;
}

function createdScenarios(turns) {
  return turns
    .flatMap((turn) => turn.events ?? [])
    .filter((line) => line?.type === "scenario" && line.action === "created").length;
}

async function main() {
  const takenAt = new Date().toISOString();
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  // ─── Top bar, map layers ─────────────────────────────────────────────────────────────────────
  await write("status.json", await getJson("/api/status"));
  await write("events-map.json", await getJson("/api/events/map"));
  await write("weather-forecast.json", await getJson("/api/weather/forecast"));
  await write("outages-map.json", await getJson("/api/outages/map"));
  await write("alerts-emergency.json", await getJson("/api/alerts/emergency"));

  // ─── Event list: every event of the view "all", in the order of the list ─────────────────────
  const events = [];
  let cursor = null;
  do {
    const query = new URLSearchParams({ view: "all", limit: String(EVENT_PAGE) });
    if (cursor) query.set("cursor", cursor);
    const page = await getJson(`/api/events?${query}`);
    events.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  const important = await getJson("/api/events?view=important&limit=1");
  await write("events.json", { items: events, totals: important.totals });

  // ─── Fetched items: all of them, newest first ────────────────────────────────────────────────
  const articles = [];
  let first = null;
  for (let page = 1; ; page += 1) {
    const answer = await getJson(`/api/articles?page=${page}&pageSize=${ARTICLE_PAGE}`);
    first ??= answer;
    articles.push(...answer.items);
    if (answer.items.length < ARTICLE_PAGE) break;
  }
  await write("articles.json", {
    items: articles,
    all: first.all,
    live: first.live,
    options: first.options,
  });

  // ─── Stored chats with at least one scenario, and their engine runs ──────────────────────────
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  let chatRows;
  try {
    chatRows = await sql`
      select id, title, event_id, turns, updated_at
      from scenario_chat
      order by updated_at desc
    `;
  } finally {
    await sql.end();
  }
  const chats = chatRows.filter((row) => createdScenarios(row.turns) > 0);
  const eventChats = {};
  const weatherChats = {};
  const runIds = new Set();
  const latestRunIds = new Set();
  for (const row of chats) {
    await write(`chats/${row.id}.json`, {
      id: row.id,
      title: row.title,
      eventId: row.event_id,
      turns: row.turns,
    });
    // The newest chat of an event or a forecast item is the one that "Make scenarios" opens.
    if (row.event_id) eventChats[row.event_id] ??= row.id;
    const item = FORECAST_ITEM.exec(row.turns[0]?.message ?? "");
    if (item) weatherChats[item[1]] ??= row.id;
    for (const id of runIdsOf(row.turns)) runIds.add(id);
    for (const id of latestRunIdsOf(row.turns)) latestRunIds.add(id);
  }
  await write("chats.json", {
    items: chats.map((row) => ({
      id: row.id,
      title: row.turns[0]?.eventHeading ?? row.title,
      fromEvent: Boolean(row.turns[0]?.eventHeading),
      scenarios: createdScenarios(row.turns),
      updatedAt: new Date(row.updated_at).toISOString(),
    })),
  });

  const runs = [];
  for (const runId of runIds) {
    const run = await getJson(`/api/scenarios/runs/${runId}`);
    const zonal = await getJson(`/api/scenarios/runs/${runId}/zonal`);
    const { report } = await getJson(`/api/scenarios/runs/${runId}/report`);
    await write(`runs/${runId}.json`, { run, zonal, report });
    if (report) await write(`reports/${runId}.pdf`, await getBytes(report.pdfUrl));
    // The first request asks the engine and stores the answer in apps/web: the export makes it.
    const flows = await getJson(`/api/map/scenarios/${runId}/flows`);
    if (flows.field) await write(`flows/${runId}.json`, flows.field);
    runs.push({ runId, title: run.result?.title ?? "Scenario", report: Boolean(report) });
  }
  const mapScenarios = await getJson("/api/map/scenarios");
  await write("map-scenarios.json", {
    items: mapScenarios.items.filter((item) => latestRunIds.has(item.runId)),
  });

  // ─── Manifest: the time of the snapshot and the links of "Make scenarios" ────────────────────
  // The browser reads this file (the demo clock and the links), so it holds no data of the stack.
  const commit = execSync("git rev-parse --short HEAD", { cwd: REPO_DIR }).toString().trim();
  await write("manifest.json", {
    takenAt,
    sourceCommit: commit,
    eventChats,
    weatherChats,
  });

  // ─── Report ──────────────────────────────────────────────────────────────────────────────────
  const tooLarge = written.filter((file) => file.bytes > MAX_ANSWER_BYTES);
  const total = written.reduce((sum, file) => sum + file.bytes, 0);
  console.log(
    JSON.stringify(
      {
        takenAt,
        sourceCommit: commit,
        events: events.length,
        articles: articles.length,
        chats: chats.length,
        runs,
        files: written.length,
        megabytes: Number((total / 1e6).toFixed(2)),
        largest: [...written].sort((a, b) => b.bytes - a.bytes).slice(0, 5),
      },
      null,
      2,
    ),
  );
  if (tooLarge.length > 0) {
    console.error(`These files are over ${MAX_ANSWER_BYTES} bytes:`, tooLarge);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
