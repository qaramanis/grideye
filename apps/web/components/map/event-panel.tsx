"use client";

// The panel of the selected pin (as the event detail panel of bloom.ai and the detail panel of demetra).
// It shows each event of the pin as the event list shows it (`EventItem`), with its action level, so
// that the map and the list say the same thing. At the top it says what the point stands for.
// Desktop: a column at the left of the free part of the map, next to the sidebar; the chat and the
// map controls stay free at the right. Phone: a sheet at the bottom.
import { MapPin, X } from "lucide-react";
import { type RefObject, useEffect, useEffectEvent } from "react";
import { ActionMark } from "@/components/events/action-level";
import { EventItem } from "@/components/events/event-item";
import { Button } from "@/components/ui/button";
import { formatPlace, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { describePoint, type PinGroup } from "./event-groups";

export function EventPanel({
  group,
  onClose,
  sidebarState,
  ref,
}: {
  group: PinGroup | null;
  onClose: () => void;
  /** The panel moves with the sidebar, with the time of the sidebar: 250 ms to open, 200 ms to close. */
  sidebarState: "expanded" | "collapsed";
  /** The panel element: the map reads its size, so that the selected pin is not under it. */
  ref: RefObject<HTMLElement | null>;
}) {
  const key = group?.key ?? null;

  // Close, and give the focus back to the pin.
  const close = () => {
    if (key) document.querySelector<HTMLElement>(`[data-pin="${key}"]`)?.focus();
    onClose();
  };
  const closeOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  });

  // A new selection moves the focus to the panel, so a screen reader reads it next. A mouse user sees
  // no focus ring: the focus comes from code.
  useEffect(() => {
    if (key === null) return;
    ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => closeOnEscape(event);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [key, ref]);

  if (!group) return null;
  const [first] = group.events;
  if (!first) return null;
  const { point } = first;
  const place =
    point.basis === "actor_seat"
      ? (point.name ?? "Seat of the actor")
      : formatPlace(point.name ?? first.placeName, first.country) || "Place without a name";
  const count = group.events.length;

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={`${plural(count, "event", "events")} at ${place}`}
      data-sidebar={sidebarState}
      className={cn(
        "absolute z-10 flex flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-lg outline-none",
        "animate-in duration-200 ease-out-strong fade-in motion-reduce:animate-none",
        // Desktop: at the left of the free part of the map.
        "top-3 left-[calc(var(--map-cover)+0.75rem)] max-h-[calc(100%-1.5rem)] w-[25rem] max-w-[calc(100%-var(--map-cover)-1.5rem)] slide-in-from-left-2",
        "transition-[left] duration-200 ease-drawer data-[sidebar=expanded]:duration-250",
        // Phone: a sheet at the bottom, above the chat button.
        "max-md:inset-x-3 max-md:top-auto max-md:bottom-3 max-md:z-20 max-md:max-h-[60%] max-md:w-auto max-md:max-w-none max-md:slide-in-from-bottom-2",
      )}
    >
      <header className="flex shrink-0 items-start gap-3 border-b py-3 pr-2 pl-5">
        <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm leading-5 font-semibold">
            {place}
            {count > 1 ? (
              <span className="font-normal text-muted-foreground"> · {count} events</span>
            ) : null}
          </h2>
          <p className="mt-0.5 text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
            {describePoint(point)}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain">
        {group.events.map((item) => (
          // The action level is the section of the event list; here it is on each event.
          <div key={item.id} className="[&>article]:pt-2 sm:[&>article]:pt-2">
            <div className="px-5 pt-4 sm:px-6">
              <ActionMark status={item.status} relevance={item.relevance} />
            </div>
            <EventItem event={item} />
          </div>
        ))}
      </div>
    </section>
  );
}
