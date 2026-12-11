// The staged emergency of the demo (user request, 2026-12-11).
//   pnpm demo:emergency   adds one synthetic news event that the real rule alert-v1 rates Emergency
//                         (severity 3): the worker sends its alert to the chat channels (Slack), and the
//                         live map shows a toast in the top right.
//   pnpm demo:clear       deletes all staged events, with their alerts.
// It calls the admin API of the running worker (apps/worker/src/demo/stage.ts) with ADMIN_TOKEN and
// WORKER_PORT from the root .env. A variable that is already set keeps its value.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const token = process.env.ADMIN_TOKEN;
if (!token) {
  console.error("ADMIN_TOKEN is not set. Set it in the root .env (the same value as the worker).");
  process.exit(1);
}
const base = `http://127.0.0.1:${process.env.WORKER_PORT ?? "3001"}`;
const clear = process.argv.includes("--clear");

let response;
try {
  response = await fetch(`${base}${clear ? "/admin/demo/events" : "/admin/demo/emergency"}`, {
    method: clear ? "DELETE" : "POST",
    headers: { authorization: `Bearer ${token}` },
  });
} catch (error) {
  console.error(`The worker at ${base} does not answer (${error.message}). Is it running?`);
  process.exit(1);
}
const body = await response.json().catch(() => ({}));
if (!response.ok) {
  console.error(`The worker answered HTTP ${response.status}: ${JSON.stringify(body)}`);
  process.exit(1);
}

if (clear) {
  console.log(`Deleted ${body.deleted} staged demo event(s) and their alerts.`);
} else {
  console.log(`Staged: "${body.headline}" (event ${body.eventId}, synthetic data).`);
  console.log(
    body.mode === "live"
      ? "The worker sends the Emergency alert to Slack in a few seconds. The live map shows the toast."
      : `NOTIFY_MODE is ${body.mode}: the worker only records the message. The live map shows the toast.`,
  );
  console.log("Remove the staged events after the demo: pnpm demo:clear");
}
