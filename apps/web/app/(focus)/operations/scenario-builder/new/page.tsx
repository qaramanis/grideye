// A new chat of the Scenario Builder (TASKS.md T7.14): a new id, then the page of that chat. "Make
// scenarios" on an event links here with the event (`?event=<id>`); the chat page then sends the first
// message at once. Each visit gives a new id, so the link has no prefetch.
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { StudioSkeleton } from "@/components/scenario-builder/studio-skeleton";

export const metadata: Metadata = { title: "Scenario Builder" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function NewScenarioChatPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<StudioSkeleton chat />}>
      <NewChat searchParams={searchParams} />
    </Suspense>
  );
}

async function NewChat({ searchParams }: { searchParams: SearchParams }): Promise<never> {
  // A new id for each request, not one for the build.
  await connection();
  const event = z.uuid().safeParse((await searchParams).event);
  redirect(
    `/operations/scenario-builder/${randomUUID()}${event.success ? `?event=${event.data}` : ""}`,
  );
}
