// The live scenario chat with Claude (TASKS.md T7.14) is not in the demo (user decision, 2026-12-15: it is
// a demo). Its tool `draft_scenarios` needs the engine, and the demo has none. The page shows the stored
// chats and their scenarios. The function keeps the name of `apps/web`, so the pages and the studio stay
// a copy of the app (demo/README.md, "Not available in demo").
import "server-only";

export function scenarioChatEnabled(): boolean {
  return false;
}
