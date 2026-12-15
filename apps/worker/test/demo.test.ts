// The staged emergency of the demo (demo/stage.ts): its stored fields give Emergency under the real rule
// `alert-v1`, its alert goes to the chat channels, and the message says that it is synthetic.
import { describe, expect, it } from "vitest";
import { STAGED_EMERGENCY_INPUT } from "../src/demo/stage";
import { type EventFacts, eventAlertMessage } from "../src/notify/compose";
import { toPlainText } from "../src/notify/message";
import { escalateEvent, levelIndex } from "../src/score/escalation";

const NOW = new Date("2026-12-11T09:00:00Z");

const facts: EventFacts = {
  eventId: "0b6f0a52-4b4f-4c43-9d8e-1f2a3b4c5d6e",
  headline: "Demo: arson attack damages 380 kV pylon near Brussels",
  summary:
    "A fire set at the foot of a 380 kV pylon in Drogenbos took two circuits out of service.",
  kind: "incident",
  categories: ["sabotage_physical"],
  placeName: "Drogenbos",
  country: "BE",
  relevance: 3,
  evidenceStatus: "confirmed",
  confidence: null,
  sourceCount: 0,
  lastSeenAt: "2026-12-11T08:59:00.000Z",
  source: null,
  classifyVersion: null,
  dataOrigin: "synthetic",
};

describe("staged emergency", () => {
  it("gives Emergency (severity 3) with a chat route under alert-v1", () => {
    const x = escalateEvent(STAGED_EMERGENCY_INPUT, NOW);
    expect(x.level).toBe("Emergency");
    expect(levelIndex(x.level)).toBe(3);
    expect(x.ics.value).toBe(3);
    expect(x.route.chat).toBe(true);
    expect(x.site?.tso).toBe("elia");
  });

  it("says in the message that the event is staged and synthetic", () => {
    const x = escalateEvent(STAGED_EMERGENCY_INPUT, NOW);
    const text = toPlainText(eventAlertMessage(facts, x, "http://localhost:3000"));
    expect(text).toContain("GRIDEYE alert: Emergency (staged demo event, synthetic data)");
    expect(text).toContain("Staged demo event: this is not a real incident.");
    expect(text).not.toContain("Headlines and summaries: Claude");
  });
});
