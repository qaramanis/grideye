"use client";

// The scenario picker of the live map (TASKS.md T7.15): a searchable list in two groups, the demo
// stories and the calculated scenarios (the engine runs of /operations/scenarios and of the scenario
// builder). The search reads the name and the line under it.
import type { MapScenarioItem } from "@grideye/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import { queryKeys } from "@/lib/queries/keys";

type GroupName = "Demo stories" | "Calculated scenarios";

interface ScenarioOption {
  value: string;
  label: string;
  detail: string;
  group: GroupName;
  disabled: boolean;
}

interface ScenarioOptionGroup {
  value: GroupName;
  items: ScenarioOption[];
}

const GROUPS: readonly GroupName[] = ["Demo stories", "Calculated scenarios"];

const when = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

function toOption(item: MapScenarioItem): ScenarioOption {
  const blocked =
    item.runId === null
      ? "Not calculated: the engine did not answer"
      : item.mappable
        ? null
        : "Nothing to draw on the map";
  if (item.story) {
    return {
      value: item.runId ?? `story:${item.story.key}`,
      label: `${item.story.category}: ${item.story.shortTitle}`,
      detail: blocked ?? "Demo story · synthetic posts, engine numbers",
      group: "Demo stories",
      disabled: blocked !== null,
    };
  }
  const time = item.finishedAt ? ` · ${when.format(new Date(item.finishedAt))} UTC` : "";
  return {
    value: item.runId ?? item.title,
    label: item.title,
    detail: blocked ?? `${item.typeLabel}${time}`,
    group: "Calculated scenarios",
    disabled: blocked !== null,
  };
}

function matches(option: ScenarioOption, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${option.label} ${option.detail}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function ScenarioPicker({
  scenarios,
  status,
  value,
  current,
  onSelect,
}: {
  scenarios: MapScenarioItem[];
  status: "pending" | "error" | "success";
  /** The run id of the chosen scenario. */
  value: string | null;
  /** The chosen scenario, for a run that is older than the runs of the list. */
  current: { id: string; title: string; typeLabel: string } | null;
  onSelect: (runId: string) => void;
}) {
  const queryClient = useQueryClient();
  const options = scenarios.map(toOption);
  if (current && !options.some((option) => option.value === current.id)) {
    options.push({
      value: current.id,
      label: current.title,
      detail: current.typeLabel,
      group: "Calculated scenarios",
      disabled: false,
    });
  }
  const groups: ScenarioOptionGroup[] = GROUPS.map((group) => ({
    value: group,
    items: options.filter((option) => option.group === group),
  })).filter((group) => group.items.length > 0);
  const selected = options.find((option) => option.value === value) ?? null;

  const placeholder =
    status === "pending"
      ? "Loading scenarios…"
      : status === "error"
        ? "The scenarios did not load"
        : "No scenario yet";

  return (
    <div className="flex items-center gap-1">
      <Combobox
        items={groups}
        value={selected}
        onValueChange={(option) => {
          if (option && !option.disabled) onSelect(option.value);
        }}
        isItemEqualToValue={(a, b) => a.value === b.value}
        filter={matches}
        disabled={options.length === 0}
      >
        <ComboboxTrigger
          aria-label="Scenario on the map"
          className="h-7 w-60 max-w-[60vw] rounded-md py-1 text-[11.5px] font-semibold max-sm:w-44"
        >
          <ComboboxValue placeholder={placeholder} />
        </ComboboxTrigger>
        <ComboboxContent aria-label="Scenarios" className="w-[24rem] max-w-[calc(100vw-1.5rem)]">
          <ComboboxSearch placeholder="Search scenarios" aria-label="Search scenarios" />
          <ComboboxEmpty>No scenario matches.</ComboboxEmpty>
          <ComboboxList>
            {(group: ScenarioOptionGroup) => (
              <ComboboxGroup key={group.value} items={group.items}>
                <ComboboxGroupLabel>{group.value}</ComboboxGroupLabel>
                <ComboboxCollection>
                  {(option: ScenarioOption) => (
                    <ComboboxItem key={option.value} value={option} disabled={option.disabled}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{option.label}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {option.detail}
                        </span>
                      </span>
                    </ComboboxItem>
                  )}
                </ComboboxCollection>
              </ComboboxGroup>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {status === "error" ? (
        <button
          type="button"
          onClick={() =>
            void queryClient.invalidateQueries({ queryKey: queryKeys.scenarios.mapList() })
          }
          className="cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium text-primary hover:bg-primary-subtle"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
