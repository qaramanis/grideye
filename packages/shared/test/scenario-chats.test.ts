import { describe, expect, it } from "vitest";
import {
  compactChatEvents,
  type ScenarioChatEvent,
  scenarioChatTurnMetaSchema,
  storedChatTurnSchema,
} from "../src/index";

describe("compactChatEvents", () => {
  it("joins runs of text and of notes, and keeps the other lines in order", () => {
    const events: ScenarioChatEvent[] = [
      { type: "round", index: 0 },
      { type: "note", text: "Look " },
      { type: "note", text: "up." },
      { type: "text", text: "Hel" },
      { type: "text", text: "lo" },
      { type: "withdraw" },
      { type: "text", text: "Again" },
      { type: "tool", id: "t1", name: "draft_scenarios", phase: "start", label: "Drafting" },
      { type: "text", text: "." },
      { type: "done", status: "done", messages: [] },
    ];
    expect(compactChatEvents(events)).toEqual([
      { type: "round", index: 0 },
      { type: "note", text: "Look up." },
      { type: "text", text: "Hello" },
      { type: "withdraw" },
      { type: "text", text: "Again" },
      { type: "tool", id: "t1", name: "draft_scenarios", phase: "start", label: "Drafting" },
      { type: "text", text: "." },
      { type: "done", status: "done", messages: [] },
    ]);
  });

  it("does not change its input", () => {
    const events: ScenarioChatEvent[] = [
      { type: "text", text: "a" },
      { type: "text", text: "b" },
    ];
    compactChatEvents(events);
    expect(events).toHaveLength(2);
  });
});

describe("stored chat schemas", () => {
  it("reads a stored turn and refuses a turn with no events list", () => {
    const turn = {
      message: "Make scenarios from this event.",
      eventHeading: "A headline",
      answers: false,
      events: [{ type: "text", text: "Hi" }],
      stopped: true,
      at: "2026-12-10T10:00:00.000Z",
    };
    expect(storedChatTurnSchema.safeParse(turn).success).toBe(true);
    expect(storedChatTurnSchema.safeParse({ ...turn, events: undefined }).success).toBe(false);
  });

  it("needs a uuid as the chat id", () => {
    const meta = { message: "Hi", eventHeading: null, answers: false };
    expect(scenarioChatTurnMetaSchema.safeParse({ ...meta, chatId: "new" }).success).toBe(false);
    expect(
      scenarioChatTurnMetaSchema.safeParse({
        ...meta,
        chatId: "4761fb7e-d4df-4ba8-bb06-6dc0d3cc46dc",
      }).success,
    ).toBe(true);
  });
});
