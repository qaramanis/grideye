"use client";

// The live sign of a new Emergency on the map (user request, 2026-12-11). The map reads the Emergency
// alerts (`alert-v1` severity 3) of the snapshot one time (GET /api/alerts/emergency); a demo trigger
// adds its alert in the browser. The alerts that exist when the map opens are known; each later one
// slides in as a toast in the top right. The toast stays until a person closes it. "Show on map" moves
// the map to the event and opens its panel. An event of a demo trigger says that it is synthetic
// (CLAUDE.md §11). The demo sends no message to Slack, Teams or email.
import type { EmergencyAlert } from "@grideye/shared";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatPlace } from "@/lib/format";
import { withTriggerAlerts } from "@/lib/demo/merge";
import { markToasted, useFiredTriggers, wasToasted } from "@/lib/demo/stage";
import { alertQueries } from "@/lib/queries/alerts";

const TIME_UTC = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
});

function EmergencyToast({
  toastId,
  item,
  onShow,
}: {
  toastId: string | number;
  item: EmergencyAlert;
  onShow: (eventId: string) => void;
}) {
  const place = formatPlace(item.placeName, item.country);
  return (
    <div className="w-(--width) max-w-full rounded-lg border border-critical-border bg-card p-3.5 text-card-foreground shadow-lg">
      <div className="flex items-start gap-3">
        {/* A state that needs attention: a red dot and ink text (CLAUDE.md §10). */}
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-critical" />
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-5 text-muted-foreground">
            <span className="font-semibold text-foreground">Emergency</span> · new event ·{" "}
            {TIME_UTC.format(new Date(item.createdAt))} UTC
          </p>
          <p className="mt-0.5 text-sm leading-5 font-medium text-pretty">{item.headline}</p>
          {place ? <p className="mt-0.5 text-xs leading-5 text-foreground-soft">{place}</p> : null}
          {item.dataOrigin === "synthetic" ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Demo trigger: synthetic data, not a real incident.
            </p>
          ) : null}
          <div className="mt-2.5 flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                onShow(item.eventId);
                toast.dismiss(toastId);
              }}
            >
              Show on map
            </Button>
            <span className="text-xs text-muted-foreground">Demo: no message sent</span>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close"
          className="-mt-1 -mr-1 text-muted-foreground"
          onClick={() => toast.dismiss(toastId)}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}

/**
 * Shows a toast for each Emergency alert that comes while the map is open. In the demo the snapshot does
 * not change, so a new alert comes only from a demo trigger (lib/demo/triggers.ts): its toast shows each
 * time the trigger is turned on, also when that was on another page, but not again after a reload. `onShow` gets the event id when a person clicks
 * "Show on map".
 */
export function useEmergencyToasts(onShow: (eventId: string) => void) {
  const { data } = useQuery(alertQueries.emergency());
  const fired = useFiredTriggers();
  const items = useMemo(
    () => (data ? withTriggerAlerts(data.items, fired) : null),
    [data, fired],
  );
  const seen = useRef<Set<string> | null>(null);
  const showRef = useRef(onShow);
  useEffect(() => {
    showRef.current = onShow;
  }, [onShow]);

  useEffect(() => {
    if (!items) return;
    if (seen.current === null) {
      // The alerts of the snapshot are known when the map opens. An alert of a trigger is new until its
      // toast has shown.
      seen.current = new Set(
        items
          .filter((item) => item.dataOrigin !== "synthetic" || wasToasted(item.alertId))
          .map((item) => item.alertId),
      );
    }
    const known = seen.current;
    // A trigger that is off again: its alert is not known any more, so its toast shows again when the
    // trigger is turned on.
    const now = new Set(items.map((item) => item.alertId));
    for (const alertId of known) {
      if (!now.has(alertId)) {
        known.delete(alertId);
        toast.dismiss(alertId);
      }
    }
    const fresh = items.filter((item) => !known.has(item.alertId)).reverse();
    for (const item of fresh) {
      known.add(item.alertId);
      markToasted(item.alertId);
      toast.custom(
        (id) => (
          <EmergencyToast toastId={id} item={item} onShow={(eventId) => showRef.current(eventId)} />
        ),
        { id: item.alertId, duration: Infinity },
      );
    }
  }, [items]);
}
