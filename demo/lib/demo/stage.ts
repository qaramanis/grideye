"use client";

// The live stage of the demo (demo/README.md): the triggers of the menu "Demo actions" that a person
// fired in this browser tab. The server keeps no state, so the store is in the browser, in session
// storage: a reload keeps the stage, a new tab starts with none. The views read the fired triggers with
// `useFiredTriggers` and add their items to the snapshot data when they render.
import { useMemo, useSyncExternalStore } from "react";
import { TRIGGER_IDS, TRIGGERS, type Trigger, type TriggerId } from "./triggers";

const STORAGE_KEY = "grideye-demo-stage";

interface Stage {
  /** The fired triggers, in the order of firing. */
  fired: TriggerId[];
  /** The alerts whose toast the map has shown: a toast shows one time. */
  toasted: string[];
}

const EMPTY: Stage = { fired: [], toasted: [] };
const listeners = new Set<() => void>();
let state: Stage | null = null;

function isTriggerId(value: unknown): value is TriggerId {
  return (TRIGGER_IDS as readonly unknown[]).includes(value);
}

function read(): Stage {
  if (state) return state;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Stage> | null;
    state = {
      fired: Array.isArray(parsed?.fired) ? parsed.fired.filter(isTriggerId) : [],
      toasted: Array.isArray(parsed?.toasted)
        ? parsed.toasted.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    state = EMPTY;
  }
  return state;
}

function write(next: Stage) {
  state = next;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A browser with no session storage keeps the stage for this page only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Turns a trigger on (its items come into the views) or off (they go). Off also forgets its toast, so
 * the toast shows again each time the trigger is turned on. Gives true when the trigger is on now.
 */
export function toggleTrigger(id: TriggerId): boolean {
  const current = read();
  if (!current.fired.includes(id)) {
    write({ ...current, fired: [...current.fired, id] });
    return true;
  }
  const trigger = TRIGGERS[id];
  const alertId = trigger.kind === "event" ? trigger.alert?.alertId : undefined;
  write({
    fired: current.fired.filter((fired) => fired !== id),
    toasted: current.toasted.filter((toasted) => toasted !== alertId),
  });
  return false;
}

/** Removes the items of all triggers: the views show the snapshot only. */
export function resetStage() {
  write(EMPTY);
}

/** The toast of this alert is shown. */
export function markToasted(alertId: string) {
  const current = read();
  if (current.toasted.includes(alertId)) return;
  write({ ...current, toasted: [...current.toasted, alertId] });
}

/** True when the map has shown the toast of this alert. Read when the toast is due, not in render. */
export function wasToasted(alertId: string): boolean {
  return read().toasted.includes(alertId);
}

/**
 * The fired triggers. None on the server and during hydration, so the first render of the browser is the
 * render of the server; the items of the triggers come in the next render.
 */
export function useFiredTriggers(): Trigger[] {
  const fired = useSyncExternalStore(
    subscribe,
    () => read().fired,
    () => EMPTY.fired,
  );
  return useMemo(() => fired.map((id) => TRIGGERS[id]), [fired]);
}
