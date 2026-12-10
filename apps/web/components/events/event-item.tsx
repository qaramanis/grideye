// One event of the list. It shows our own headline and summary, and for each article only the outlet,
// the link and the title as a tooltip (CLAUDE.md §8): never the text of the publisher. A person must be
// able to decide from the event alone, with no need to read the articles.
// The event is text, not a card with badges: the headline and the summary say what happened, then a
// short list of facts says why it matters, how sure the sources are, who the sources are, and which
// scenarios people made from it. The action level is the section of the list (event-list.tsx), so it is
// not on each event. "Make scenarios" opens a new scenario chat with the event (TASKS.md T7.17), which
// sends its first message at once: Claude names the assets near the place and asks for the numbers, and
// each answer gives one scenario.
import {
  EVENT_KIND_LABELS,
  type EventListItem,
  type EventSource,
  type EventStatusReason,
  RISK_CATEGORIES,
} from "@grideye/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { Confidence } from "@/components/confidence";
import { DataOriginBadge } from "@/components/data-origin-badge";
import { formatPlace, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EventTime } from "./event-time";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const outletOf = (source: EventSource) => source.outlet ?? hostOf(source.url);

const TEXT_LINK =
  "rounded-sm underline decoration-primary-border underline-offset-[3px] outline-none transition-colors duration-150 hover:text-primary hover:decoration-primary focus-visible:ring-3 focus-visible:ring-ring-soft";

/** Why the gate (gate-v1) keeps an event out of the list "To act on". */
const DISMISSED_REASON: Partial<Record<EventStatusReason, string>> = {
  not_energy: "It is not about the electricity system.",
  background: "It is background, with no new fact to act on.",
  low_significance: "It needs no action from Elia Group.",
  classification_declined: "Claude declined to rate it.",
};

/** One row of the facts: a short label, then the value. On a phone the label is above the value. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-[7.25rem_minmax(0,1fr)] sm:gap-x-4">
      <dt className="text-[0.8125rem] leading-6 text-muted-foreground">{label}</dt>
      <dd className="text-sm leading-6 text-pretty text-foreground">{children}</dd>
    </div>
  );
}

/**
 * One link for each independent publisher, to its first article. A syndicated copy is not a source of
 * its own, so it has no link: it is in the count of the other articles.
 */
function Sources({ event }: { event: EventListItem }) {
  const seen = new Set<string>();
  let links = event.sources.filter((source) => {
    const outlet = outletOf(source);
    if (source.isSyndicatedCopy || seen.has(outlet)) return false;
    seen.add(outlet);
    return true;
  });
  if (links.length === 0) links = event.sources.slice(0, 1);
  const others = event.articleCount - links.length;

  return (
    <>
      {links.map((source, index) => (
        <span key={source.articleId}>
          {index > 0 ? ", " : null}
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            title={source.title}
            className="underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-primary hover:decoration-primary"
          >
            {outletOf(source)}
          </a>
        </span>
      ))}
      {others > 0 ? (
        <span className="text-muted-foreground">
          {" "}
          and {plural(others, "more article", "more articles")}
        </span>
      ) : null}
    </>
  );
}

/**
 * The link to the scenario chat with this event, then the newest scenarios made from it. Each one opens
 * on the live map, which plays the stored run. A scenario is model output of the engine, not a forecast.
 */
function Scenarios({ event }: { event: EventListItem }) {
  const more = event.scenarioCount - event.scenarios.length;
  return (
    <>
      {/* A new chat for each click (`new/` gives a new id): no prefetch. */}
      <Link
        href={`/operations/scenario-builder/new?event=${event.id}`}
        prefetch={false}
        className={cn(TEXT_LINK, "font-medium text-primary")}
      >
        Make scenarios
      </Link>
      {event.scenarios.length > 0 ? (
        <span className="text-muted-foreground">
          <span aria-hidden="true"> · </span>made:{" "}
        </span>
      ) : null}
      {event.scenarios.map((scenario, index) => (
        <span key={scenario.runId}>
          {index > 0 ? "; " : null}
          <Link
            href={`/monitoring/live-grid-map?scenario=${scenario.runId}`}
            title="Model output of the engine, not a forecast. It opens on the live map."
            className={TEXT_LINK}
          >
            {scenario.title}
          </Link>
        </span>
      ))}
      {more > 0 ? (
        <span className="text-muted-foreground"> and {plural(more, "more run", "more runs")}</span>
      ) : null}
    </>
  );
}

export function EventItem({ event }: { event: EventListItem }) {
  const representative =
    event.sources.find((source) => source.isRepresentative) ?? event.sources[0];
  // Our own headline, when Claude wrote one. Until then the title of the article, with its link.
  const heading = event.headline ?? event.title;
  const place = formatPlace(event.placeName, event.country);
  const acts = event.status === "active" && (event.relevance ?? 0) >= 2;
  // The view "All signals" also shows the topics that are not events to act on. Each one says why.
  const notListed =
    event.status === "active"
      ? null
      : event.status === "candidate"
        ? "Claude did not rate this topic yet."
        : ((event.statusReason ? DISMISSED_REASON[event.statusReason] : null) ??
          "The gate dismissed it.");
  // The kind of news, the risk categories and the place, as one line of plain text.
  const context: { key: string; text: string; title?: string }[] = [
    ...(event.kind
      ? [{ key: "kind", text: EVENT_KIND_LABELS[event.kind], title: "The kind of news." }]
      : []),
    ...event.categories.map((category) => ({
      key: category,
      text: RISK_CATEGORIES[category].label,
      title: RISK_CATEGORIES[category].definition,
    })),
    ...(place ? [{ key: "place", text: place }] : []),
  ];

  return (
    <article className="px-5 py-5 sm:px-6 sm:py-6">
      {/* When the two parts do not fit on one line (a phone), the time goes below. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
        <p className="min-w-0">
          {/* Events are live data, and the page says so one time. Only another origin gets a label. */}
          {event.dataOrigin !== "live" ? (
            <DataOriginBadge origin={event.dataOrigin} className="mr-2 align-[-1px]" />
          ) : null}
          {context.map((part, index) => (
            <span key={part.key}>
              {index > 0 ? <span aria-hidden="true"> · </span> : null}
              <span title={part.title}>{part.text}</span>
            </span>
          ))}
        </p>
        <EventTime firstSeenAt={event.firstSeenAt} lastSeenAt={event.lastSeenAt} />
      </div>

      <h3 className="mt-1.5 text-[1.125rem] leading-[1.3] font-semibold tracking-[-0.014em] text-balance">
        {representative && !event.headline ? (
          <a
            href={representative.url}
            target="_blank"
            rel="noopener noreferrer"
            className="underline-offset-4 transition-colors duration-150 hover:text-primary hover:underline"
          >
            {heading}
          </a>
        ) : (
          heading
        )}
      </h3>

      {event.summary ? (
        <p className="mt-2 max-w-[68ch] text-[0.9375rem] leading-[1.6] text-pretty text-foreground-soft">
          {event.summary}
        </p>
      ) : null}

      <dl className="mt-4 space-y-1.5">
        {event.relevanceReason ? (
          <Fact label={acts ? "Why it matters" : "Assessment"}>{event.relevanceReason}</Fact>
        ) : null}
        {notListed ? <Fact label="Not listed">{notListed}</Fact> : null}
        <Fact label="Confidence">
          <Confidence
            value={event.confidence}
            evidenceStatus={event.evidenceStatus}
            sourceCount={event.sourceCount}
          />
        </Fact>
        <Fact label={event.articleCount === 1 ? "Source" : "Sources"}>
          <Sources event={event} />
        </Fact>
        <Fact label="Scenarios">
          <Scenarios event={event} />
        </Fact>
      </dl>
    </article>
  );
}
