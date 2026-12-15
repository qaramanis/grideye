// A new chat of the Scenario Builder (TASKS.md T7.14). The demo starts no new chat with Claude
// (demo/README.md): "Make scenarios" opens the stored chat of the event or the weather forecast item, and
// this page sends an old link (`?event=<id>`, `?prompt=…Forecast item <id>.`) to that chat. With no
// stored chat, it goes to the start page of the Scenario Builder.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { StudioSkeleton } from "@/components/scenario-builder/studio-skeleton";
import { eventScenariosHref, weatherScenariosHref } from "@/lib/demo/links";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function NewScenarioChatPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<StudioSkeleton chat />}>
      <NewChat searchParams={searchParams} />
    </Suspense>
  );
}

async function NewChat({ searchParams }: { searchParams: SearchParams }): Promise<never> {
  const params = await searchParams;
  const event = z.uuid().safeParse(params.event);
  const prompt = z.string().safeParse(params.prompt);
  const forecastItem = prompt.success ? /Forecast item (\S+)\.\s*$/.exec(prompt.data)?.[1] : undefined;
  const href = event.success
    ? eventScenariosHref(event.data)
    : forecastItem
      ? weatherScenariosHref(forecastItem)
      : null;
  redirect(href ?? "/operations/scenarios");
}
