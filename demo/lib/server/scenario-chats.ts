// The stored chats of the Scenario Builder (TASKS.md T7.14), on the demo snapshot: the chats that people
// had with Claude in GRIDEYE before the snapshot was taken. The page replays a chat from its stored lines
// (`chat-replay.ts`), as apps/web does. The demo stores no chat and deletes none.
import "server-only";
import {
  type ScenarioChatListItem,
  type StoredChatTurn,
  type StoredScenarioChat,
  storedChatTurnSchema,
} from "@grideye/shared";
import { readSnapshotJson, requireSnapshotJson } from "./snapshot";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One stored chat. Null: no chat with this id. A turn that this version cannot read ends the chat. */
export async function getScenarioChat(id: string): Promise<StoredScenarioChat | null> {
  if (!UUID.test(id)) return null;
  const stored = await readSnapshotJson<StoredScenarioChat>(`chats/${id.toLowerCase()}.json`);
  if (!stored) return null;
  const turns: StoredChatTurn[] = [];
  for (const item of stored.turns) {
    const turn = storedChatTurnSchema.safeParse(item);
    if (!turn.success) break;
    turns.push(turn.data);
  }
  return { ...stored, turns };
}

/** The chats with the newest change first. */
export async function listScenarioChats(limit: number): Promise<ScenarioChatListItem[]> {
  const { items } = await requireSnapshotJson<{ items: ScenarioChatListItem[] }>("chats.json");
  return items.slice(0, limit);
}
