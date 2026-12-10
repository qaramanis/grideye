// POST /api/scenario-chat (TASKS.md T7.14): one turn of the scenario chat with Claude. The answer is a
// stream of JSON lines (`scenarioChatEventSchema`, one event on each line). When the browser closes the
// connection, the request to Claude stops too. With the field `chat`, the turn goes into that stored chat
// at its end (`scenario-chats.ts`). No login in v1.
import { scenarioChatBodySchema, scenarioChatTurnMetaSchema } from "@grideye/shared";
import { scenarioChatStream } from "@/lib/server/scenario-chat";
import { recordScenarioChatTurn } from "@/lib/server/scenario-chats";

/** The conversation comes back with each message. A longer one is not a chat of this page. */
const MAX_BODY_CHARACTERS = 1_500_000;

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARACTERS) {
    return Response.json(
      { error: "The conversation is too long. Start a new conversation." },
      { status: 413 },
    );
  }
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // The schema check below answers.
  }
  const body = scenarioChatBodySchema.safeParse(json);
  if (!body.success) {
    return Response.json(
      { error: body.error.issues[0]?.message ?? "The request is not valid." },
      { status: 400 },
    );
  }
  // The chat of the page (`/operations/scenario-builder/<id>`): the turn goes into it at its end.
  const chat = scenarioChatTurnMetaSchema.safeParse((json as { chat?: unknown } | null)?.chat);
  const stream = scenarioChatStream(body.data, request.signal);
  return new Response(
    chat.success ? recordScenarioChatTurn(stream, chat.data, body.data.eventId ?? null) : stream,
    {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
