import { describe, expect, it } from "vitest";
import { tokenFromHeader } from "../src/auth";
import { nextQueue, PIPELINE_ORDER } from "../src/pipeline";

describe("pipeline order", () => {
  it("passes a ping through every queue once", () => {
    const visited = [];
    for (
      let queue: (typeof PIPELINE_ORDER)[number] | null = "ingest";
      queue;
      queue = nextQueue(queue)
    ) {
      visited.push(queue);
    }
    expect(visited).toEqual(["ingest", "enrich", "score", "engine", "notify"]);
  });
});

describe("admin token", () => {
  it("reads a bearer token and the password of basic auth", () => {
    expect(tokenFromHeader("Bearer abc")).toBe("abc");
    expect(tokenFromHeader(`Basic ${Buffer.from("admin:s3cret:x").toString("base64")}`)).toBe(
      "s3cret:x",
    );
    expect(tokenFromHeader(undefined)).toBeNull();
    expect(tokenFromHeader("Token abc")).toBeNull();
  });
});
