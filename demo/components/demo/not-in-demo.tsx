"use client";

// A control that needs a part of GRIDEYE that the demo does not have (a database to write to, the
// engine, the alert bot). The control is disabled, and a tooltip on hover or focus says "Not available
// in demo" (demo/README.md). A disabled button gets no pointer events (ui/button.tsx), so the tooltip is
// on a span around it, and the span takes the focus for keyboard users. A phone has no hover, and Base UI
// opens no tooltip on a touch: so a tap opens it too, and a tap outside it closes it.
import { cn } from "cn";
import { type ReactNode, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { NOT_IN_DEMO } from "@/lib/demo/snapshot-info";

export function NotInDemo({
  children,
  className,
  side = "top",
}: {
  children: ReactNode;
  className?: string;
  side?: "top" | "bottom" | "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <span
            tabIndex={0}
            onClick={() => setOpen(true)}
            className={cn(
              "inline-flex cursor-not-allowed rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring-soft [&>*]:pointer-events-none",
              className,
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{NOT_IN_DEMO}</TooltipContent>
    </Tooltip>
  );
}
