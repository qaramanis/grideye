"use client";

// "Delete scenario" at the bottom of the scenario column, in its full width, as in apps/web (no fill,
// red text). The demo has no database to delete from (demo/README.md): the button is disabled, and a
// tooltip says so.
import { NotInDemo } from "@/components/demo/not-in-demo";
import { Button } from "@/components/ui/button";

export function DeleteChatButton() {
  return (
    <NotInDemo className="w-full">
      <Button variant="ghost" className="w-full text-destructive" disabled>
        Delete scenario
      </Button>
    </NotInDemo>
  );
}
