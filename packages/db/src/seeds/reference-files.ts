// Reading of the reference files of the seed (data/reference/ and the map layers of apps/web). The
// `migrate` image copies these files to the same paths (packages/db/Dockerfile).
import { readFileSync } from "node:fs";

const REPO_ROOT = new URL("../../../../", import.meta.url);

/** The text of a file, by its path from the repository root. */
export function readRepoFile(path: string): string {
  return readFileSync(new URL(path, REPO_ROOT), "utf8");
}

/** A time in the text form of Postgres (`2026-11-24 22:00:00+00`), as a Date. */
export function parsePgTime(text: string): Date {
  const iso = text
    .trim()
    .replace(" ", "T")
    .replace(/([+-]\d\d)$/, "$1:00");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`not a time: ${text}`);
  return date;
}

/** A number, or null for an empty field. */
export function parseOptionalNumber(text: string | undefined): number | null {
  if (text === undefined || text.trim() === "") return null;
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`not a number: ${text}`);
  return value;
}

/** The text, or null for an empty field. */
export function optionalText(text: string | undefined): string | null {
  return text === undefined || text === "" ? null : text;
}
