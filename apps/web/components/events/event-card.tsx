// One event of the list. It shows only the title, the link, the outlet and our own summary of each
// article (CLAUDE.md §8): never the text of the publisher.
import { type EventListItem, type EventSource, RISK_CATEGORIES } from "@grideye/shared";
import { DataOriginBadge } from "@/components/data-origin-badge";
import { EvidenceBadge } from "@/components/evidence-badge";
import { Badge } from "@/components/ui/badge";
import { formatUtc, plural } from "@/lib/format";

// The tier belongs to the source that gave the article. An outlet that GDELT found has tier 3: nobody
// rated the outlet itself.
const TIER_LABEL: Record<number, string> = {
  1: "official",
  2: "media",
  3: "not rated",
};

const RELEVANCE_LABEL = ["none", "low", "medium", "high"] as const;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function SourceLine({ source }: { source: EventSource }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
      <span className="font-medium">{source.outlet ?? hostOf(source.url)}</span>
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        className="min-w-0 flex-1 basis-64 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {source.title}
      </a>
      <span className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span title="Reliability tier of the source: 1 official, 2 established media and trade press, 3 aggregator or unknown.">
          tier {source.sourceTier} · {TIER_LABEL[source.sourceTier] ?? "unknown"}
        </span>
        {source.language ? <span className="uppercase">{source.language}</span> : null}
        {source.isSyndicatedCopy ? (
          <span title="A syndicated copy of another article. It does not count as an independent source.">
            copy
          </span>
        ) : null}
        {source.viaGdelt ? <span title="Found through the GDELT Project.">via GDELT</span> : null}
      </span>
    </li>
  );
}

export function EventCard({ event }: { event: EventListItem }) {
  const representative =
    event.sources.find((source) => source.isRepresentative) ?? event.sources[0];
  const hiddenArticles = event.articleCount - event.sources.length;
  const place = [event.placeName, event.country].filter(Boolean).join(" · ");

  return (
    <article className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs">
      <div className="p-4 sm:p-5">
        <header className="flex flex-wrap items-center gap-2">
          <EvidenceBadge status={event.evidenceStatus} />
          <DataOriginBadge origin={event.dataOrigin} />
          {place ? <span className="text-xs text-muted-foreground">{place}</span> : null}
          <time
            dateTime={event.lastSeenAt}
            title={`First seen ${formatUtc(event.firstSeenAt)}`}
            className="ml-auto text-xs text-muted-foreground tabular-nums"
          >
            Last seen {formatUtc(event.lastSeenAt)}
          </time>
        </header>

        <h2 className="mt-3 text-base leading-snug font-semibold text-balance sm:text-lg">
          {representative ? (
            <a
              href={representative.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:underline"
            >
              {event.title}
            </a>
          ) : (
            event.title
          )}
        </h2>

        {event.summary ? (
          <p className="mt-2 text-sm leading-relaxed text-pretty">
            {event.summary}{" "}
            <span
              className="text-xs text-muted-foreground"
              title="GRIDEYE wrote this summary with Claude. It is not the text of the publisher."
            >
              (GRIDEYE summary)
            </span>
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {event.categories.map((category) => (
            <Badge key={category} variant="secondary" title={RISK_CATEGORIES[category].definition}>
              {RISK_CATEGORIES[category].label}
            </Badge>
          ))}
          <span className="text-xs text-muted-foreground">
            {event.categories.length === 0 ? "No risk category. " : null}
            {event.categoriesOrigin === "llm"
              ? `Categories from Claude (${event.classifyVersion}).`
              : "Categories from keyword rules: not yet classified by Claude."}
          </span>
        </div>

        {event.relevance !== null ? (
          <p className="mt-2 text-sm">
            <span className="font-medium">
              Relevance to Elia Group: {RELEVANCE_LABEL[event.relevance]} ({event.relevance} of 3)
            </span>
            {event.relevanceReason ? (
              <span className="text-muted-foreground"> · {event.relevanceReason}</span>
            ) : null}
          </p>
        ) : null}
      </div>

      <section
        className="bg-secondary px-4 py-3 text-secondary-foreground sm:px-5"
        aria-label="Sources"
      >
        <p className="text-xs font-medium text-muted-foreground">
          {plural(event.sourceCount, "independent publisher", "independent publishers")} ·{" "}
          {plural(event.articleCount, "article", "articles")}
        </p>
        <ul className="mt-2 space-y-1.5">
          {event.sources.map((source) => (
            <SourceLine key={source.articleId} source={source} />
          ))}
        </ul>
        {hiddenArticles > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            and {plural(hiddenArticles, "more article", "more articles")}
          </p>
        ) : null}
      </section>
    </article>
  );
}
