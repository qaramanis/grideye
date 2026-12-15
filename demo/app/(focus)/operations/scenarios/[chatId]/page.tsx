// One chat of the Scenario Builder (TASKS.md T7.14): `/operations/scenarios/<id>`. A stored chat of the
// demo snapshot opens as it was: the log, the scenarios, and the questions that still wait for an
// answer. The demo starts no new chat (demo/README.md), so an id that the snapshot does not have goes to
// the start page. The page is in the route group `(focus)`: no padding and no footer.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { replayChat } from "@/components/scenario-builder/chat-replay";
import { ScenarioStudio } from "@/components/scenario-builder/scenario-studio";
import { StudioSkeleton } from "@/components/scenario-builder/studio-skeleton";
import { scenarioChatEnabled } from "@/lib/server/scenario-chat";
import { getScenarioChat } from "@/lib/server/scenario-chats";

export const metadata: Metadata = { title: "Scenarios" };

type Params = Promise<{ chatId: string }>;

export default function ScenarioChatPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<StudioSkeleton chat />}>
      <Chat params={params} />
    </Suspense>
  );
}

async function Chat({ params }: { params: Params }) {
  const id = z.uuid().safeParse((await params).chatId);
  if (!id.success) notFound();
  const stored = await getScenarioChat(id.data);
  if (!stored || stored.turns.length === 0) redirect("/operations/scenarios");
  return (
    <ScenarioStudio
      key={id.data}
      chatId={id.data}
      enabled={scenarioChatEnabled()}
      initial={replayChat(stored.turns)}
    />
  );
}
