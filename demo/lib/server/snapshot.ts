// The snapshot of the demo (demo/README.md): the files of `demo/snapshot/`, which
// `scripts/export-snapshot.mjs` writes from a running GRIDEYE stack. The server code of the demo reads
// only these files: there is no database, no worker and no engine. In production a file is read one
// time for each server process and kept in memory, because it does not change while the app runs. In
// development each request reads the file again, so a new `pnpm snapshot` shows at once.
import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** `next.config.ts` adds this folder to each function bundle (outputFileTracingIncludes). */
const ROOT = path.join(process.cwd(), "snapshot");

const jsonCache = new Map<string, Promise<unknown>>();
const KEEP_IN_MEMORY = process.env.NODE_ENV === "production";

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/**
 * One JSON file of the snapshot, or null when the snapshot does not have it. `name` is a path in the
 * snapshot folder; the callers build it from a checked id (a uuid), never from text of a request.
 */
export function readSnapshotJson<T>(name: string): Promise<T | null> {
  let entry = KEEP_IN_MEMORY ? jsonCache.get(name) : undefined;
  if (!entry) {
    entry = readFile(path.join(ROOT, name), "utf8").then(
      (text) => JSON.parse(text) as unknown,
      (error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      },
    );
    // A read that failed for another reason is tried again on the next request.
    entry.catch(() => jsonCache.delete(name));
    if (KEEP_IN_MEMORY) jsonCache.set(name, entry);
  }
  return entry as Promise<T | null>;
}

/** One JSON file that the snapshot must have. */
export async function requireSnapshotJson<T>(name: string): Promise<T> {
  const value = await readSnapshotJson<T>(name);
  if (value === null) throw new Error(`the snapshot has no file ${name}`);
  return value;
}

/** The bytes of one file of the snapshot (a PDF report), or null. Not kept in memory. */
export async function readSnapshotBytes(name: string): Promise<Buffer | null> {
  try {
    return await readFile(path.join(ROOT, name));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
