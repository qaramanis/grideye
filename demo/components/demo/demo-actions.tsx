"use client";

// The menu "Demo actions" in the bar of the live map, after the views (demo/README.md, "Live stage";
// user request, 2026-12-15). Each trigger is an on/off switch. On: one prepared, synthetic item comes
// into the views in this browser tab (lib/demo/triggers.ts), and the map goes to it and opens its panel;
// an event with an Emergency alert also slides in as a toast, each time it is turned on. The title of a
// trigger that is on is blue. Off: its item, its panel and its toast go. "Reset demo" turns all
// triggers off. The demo sends no message to Slack, Teams or email.
import { Menu } from "@base-ui/react/menu";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { resetStage, toggleTrigger, useFiredTriggers } from "@/lib/demo/stage";
import { TRIGGER_IDS, TRIGGERS, type TriggerId, triggerMarkId } from "@/lib/demo/triggers";
import { cn } from "@/lib/utils";

/** The motion of the popup: the clip and the fade of the select lists (ui/combobox.tsx). */
const POPUP_MOTION =
  "[clip-path:inset(-1rem)] transition-[clip-path,opacity] duration-200 ease-out-strong data-ending-style:duration-150 motion-reduce:transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 data-starting-style:[clip-path:inset(-1rem_-1rem_100%_-1rem)] data-ending-style:[clip-path:inset(-1rem_-1rem_100%_-1rem)]";

const ITEM =
  "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left outline-hidden select-none data-disabled:cursor-default data-disabled:opacity-50 data-highlighted:bg-muted";

export function DemoActions({
  onShow,
}: {
  /** Shows the mark of a trigger that is turned on: its layer on, the camera on it, its panel open. */
  onShow: (markId: string, layer: "events" | "weather") => void;
}) {
  const fired = useFiredTriggers();
  const firedIds = new Set(fired.map((trigger) => trigger.id));

  function toggle(id: TriggerId) {
    const trigger = TRIGGERS[id];
    if (!toggleTrigger(id)) {
      // Off: its toast goes with its item.
      if (trigger.kind === "event" && trigger.alert) toast.dismiss(trigger.alert.alertId);
      return;
    }
    onShow(triggerMarkId(trigger), trigger.kind === "event" ? "events" : "weather");
  }

  function reset() {
    for (const trigger of fired) {
      if (trigger.kind === "event" && trigger.alert) toast.dismiss(trigger.alert.alertId);
    }
    resetStage();
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          // The size of the other buttons of the map bar.
          <Button variant="outline" size="sm" className="h-7 shrink-0 gap-1 px-2.5 text-xs" />
        }
      >
        Demo<span className="max-sm:hidden"> actions</span>
        <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={6} className="isolate z-50">
          <Menu.Popup
            className={cn(
              "w-80 rounded-lg border border-border-strong bg-popover p-1 text-popover-foreground shadow-md outline-none",
              POPUP_MOTION,
            )}
          >
            <Menu.Group>
              <Menu.GroupLabel className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
                Triggers
              </Menu.GroupLabel>
              {TRIGGER_IDS.map((id) => {
                const trigger = TRIGGERS[id];
                const on = firedIds.has(id);
                // A switch: role menuitemcheckbox with aria-checked. The menu closes on a click.
                return (
                  <Menu.CheckboxItem
                    key={id}
                    checked={on}
                    closeOnClick
                    className={ITEM}
                    onClick={() => toggle(id)}
                  >
                    <span className="min-w-0">
                      <span
                        className={cn(
                          "block text-sm leading-5",
                          on ? "font-medium text-primary" : "text-foreground",
                        )}
                      >
                        {trigger.label}
                      </span>
                      <span className="block text-xs leading-5 text-muted-foreground">
                        {trigger.detail}
                      </span>
                    </span>
                  </Menu.CheckboxItem>
                );
              })}
            </Menu.Group>
            <Menu.Separator className="my-1 h-px bg-border" />
            <Menu.Item className={ITEM} disabled={fired.length === 0} onClick={reset}>
              <span className="text-sm leading-5 text-foreground">Reset demo</span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
