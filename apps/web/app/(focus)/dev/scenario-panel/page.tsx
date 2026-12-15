// Dev only: the scenario panel of the Scenario Builder with test data, for the worst-case check of its six
// dialogs (2026-12-10). `?data=demo|worst|empty|one` chooses the data set (fixtures.ts). Outside
// `next dev` the page does not exist.
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FixtureView } from "./fixture-view";
import { FIXTURES, type FixtureName } from "./fixtures";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ScenarioPanelFixturePage({ searchParams }: { searchParams: SearchParams }) {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <Suspense>
      <View searchParams={searchParams} />
    </Suspense>
  );
}

async function View({ searchParams }: { searchParams: SearchParams }) {
  const value = (await searchParams).data;
  const name: FixtureName =
    typeof value === "string" && value in FIXTURES ? (value as FixtureName) : "demo";
  return <FixtureView name={name} />;
}
