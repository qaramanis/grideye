// "Make scenarios" in the demo (demo/README.md): the demo cannot start a new chat with Claude, so the
// link opens the stored chat of the event or the forecast item, if the snapshot or a trigger has one.
// Null: no stored chat, and the view shows the link disabled with "Not available in demo".
import { chatHref, eventChatId, weatherChatId } from "./snapshot-info";
import { triggerChatId } from "./triggers";

export function eventScenariosHref(eventId: string): string | null {
  const chatId = triggerChatId(eventId) ?? eventChatId(eventId);
  return chatId ? chatHref(chatId) : null;
}

export function weatherScenariosHref(itemId: string): string | null {
  const chatId = triggerChatId(itemId) ?? weatherChatId(itemId);
  return chatId ? chatHref(chatId) : null;
}
