"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/api";
import { ago, eurM, num } from "@/lib/format";
import { useShell } from "@/components/shell-context";
import type { Bounds, Focus, Layers, Toggle } from "@/components/intel-map";
import { WX_SHOW } from "@/components/intel-map";
import { IncidentReportButtons } from "@/components/incident-report";
import { WeatherIcon } from "@/components/weather-icons";
import { Badge, ErrorState, OriginBadge, PriorityBadge, Select, StatusBadge } from "@/components/ui";

const IntelMap = dynamic(() => import("@/components/intel-map").then((m) => m.IntelMap), { ssr: false, loading: () => <div className="flex h-full items-center justify-center text-[12px] text-faint">Loading map…</div> });

const LAYERS: { key: keyof Toggle; label: string; swatch: string; note: string }[] = [
  { key: "events", label: "Events (real sources)", swatch: "bg-crit", note: "Colour = priority, size = severity. Large faint circles = country/region-level location only; several events in one country are fanned out around its centre so each can be clicked, and their spot inside the country means nothing. Nearby events cluster when zoomed out." },
  { key: "companies", label: "Companies", swatch: "bg-blue", note: "Headquarters. Colour = relationship to us." },
  { key: "relationships", label: "Company relationships", swatch: "bg-accent", note: "Dashed lines between related companies' HQs." },
  { key: "projects", label: "Our projects", swatch: "bg-warn", note: "Ring colour = risk level (synthetic)." },
  { key: "assets", label: "Grid assets", swatch: "bg-cyan", note: "Synthetic substations, storage and generation." },
  { key: "lines", label: "Transmission lines", swatch: "bg-cyan", note: "Synthetic 380 kV model lines, not real routes." },
  { key: "weather", label: "Extreme weather forecast", swatch: "bg-warn", note: "Next 7 days in BE, NL, DE, FR and DK. Icon = hazard (wind storm, snowflake icing, thermometer cold or heat, flame wildfire, cloud snow or rain, waves river flood). Size = ensemble probability (ECMWF ENS, ICON-EPS, GloFAS). Colour = SOP rulebook level: red pops up, amber is on the map, grey is noise. Model output, refreshed daily." },
  { key: "plants", label: "Power plants (real)", swatch: "bg-warn", note: "Plants ≥ 50 MW in BE, DE and neighbours. WRI Global Power Plant Database, CC BY 4.0, data to 2021. Colour = fuel, size = capacity." },
];

type EventProps = { id: number; title: string; priority: string; status: string; event_type: string; geo_precision: string; data_origin: string; country?: string | null;
  place?: string | null; published_at?: string | null; publisher?: string | null; url?: string | null; sources?: number };
type WxModel = { members: number; over: number; pct: number; severe_pct: number; median: number; p10: number; p90: number; extreme: number; q2?: number; q5?: number };
export type WxItem = { id: string; kind: string; label: string; place: string; country: string; lat: number; lon: number; day: string; days_over: string[]; pct: number;
  severe_pct: number; ics: number; validation: string; agree: boolean; persistent: boolean; rule: string; unit: string; hours_to_event: number;
  models: Record<string, WxModel>; show: "popup" | "map" | "noise"; noise_reason: string | null;
  sop: { level: string; rule_id: string | null; rule: string | null; fit: string | null; who: string; channel: string; first_actions: string[]; steps: { rule: string; effect: string }[] } };
type Wx = { status: string; generated_at?: string; age_hours?: number; note?: string; counts: { popup: number; map: number; noise: number; total: number }; items: WxItem[];
  policy?: Record<string, string>; coverage?: { ensembles: Record<string, { points: number }>; rivers: string }; errors?: string[] };
type MapData = { [k: string]: GeoJSON.FeatureCollection | EventProps[] | undefined; events: GeoJSON.FeatureCollection; unlocated_events?: EventProps[] };

const VIEWS: { label: string; center: [number, number]; zoom: number }[] = [
  { label: "World", center: [15, 25], zoom: 0.9 },
  { label: "Europe", center: [10, 51], zoom: 3.4 },
  { label: "Belgium", center: [4.6, 50.6], zoom: 6.8 },
];

/** Events that share one coordinate (country centroids) are fanned out on a small sunflower spiral so each stays
 * clickable. Only vague (country/region) points move; city-level points move by at most a few hundred metres. */
function spread(fc?: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection | undefined {
  if (!fc) return fc;
  const seen = new Map<string, number>();
  return { ...fc, features: fc.features.map((f) => {
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    const k = `${lon.toFixed(3)},${lat.toFixed(3)}`;
    const i = seen.get(k) ?? 0;
    seen.set(k, i + 1);
    if (i === 0) return f;
    const vague = ["country", "region"].includes(String(f.properties?.geo_precision));
    const r = (vague ? 0.45 : 0.02) * Math.sqrt(i);
    const a = i * 2.39996; // golden angle
    return { ...f, geometry: { type: "Point", coordinates: [lon + (r * Math.cos(a)) / Math.cos((lat * Math.PI) / 180), lat + r * Math.sin(a)] } };
  }) };
}

export default function MapPage() {
  const { filters } = useShell();
  // Synthetic layers (model grid assets, lines, demo projects) start switched off: the map opens on real data only.
  const [show, setShow] = useState<Toggle>({ events: true, companies: true, relationships: false, assets: false, lines: false, projects: false, plants: false, weather: true });
  const [wxNoise, setWxNoise] = useState(false);
  const wx = useApi<Wx>("risk/weather-forecast", { refetchInterval: 30 * 60_000 });
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const [sel, setSel] = useState<{ kind: string; p: Record<string, unknown> } | null>(null);
  const [focus, setFocus] = useState<Focus | undefined>();
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [inView, setInView] = useState(false);
  const [category, setCategory] = useState("");
  const params = new URLSearchParams({ layers: "events,companies,relationships,assets,lines,projects", days: String(filters.days) });
  if (priority) params.set("priority", priority);
  if (status) params.set("status", status);
  const layers = useApi<MapData>(`map/layers?${params}`);
  const plants = useApi<GeoJSON.FeatureCollection & { attribution: string }>(show.plants ? "reference/power-plants" : null, { staleTime: Infinity });
  const data: Layers | undefined = useMemo(() => {
    if (!layers.data) return undefined;
    const events = category ? { ...layers.data.events, features: layers.data.events.features.filter((f) => f.properties?.event_type === category) } : layers.data.events;
    const geo = Object.fromEntries(Object.entries(layers.data).filter(([k]) => k !== "unlocated_events")) as Layers;
    const weather: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: (wx.data?.items ?? []).filter((i) => wxNoise || i.show !== "noise").map((i) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [i.lon, i.lat] },
      properties: { id: i.id, kind: i.kind, label: i.label, place: i.place, day: i.day, pct: i.pct, ics: i.ics, show: i.show, level: i.sop.level, validation: i.validation } })) };
    return { ...geo, events: spread(events)!, plants: plants.data ?? { type: "FeatureCollection", features: [] }, weather };
  }, [layers.data, plants.data, category, wx.data, wxNoise]);
  const q = { ...layers, data };
  const nEvents = q.data?.events?.features.length ?? 0;
  const categories = useMemo(() => [...new Set((layers.data?.events?.features ?? []).map((f) => String(f.properties?.event_type)))].sort(), [layers.data]);
  const countries = new Set((q.data?.events?.features ?? []).map((f) => f.properties?.country).filter(Boolean)).size;
  const rows = useMemo(() => (q.data?.events?.features ?? []).filter((f) => {
    if (!inView || !bounds) return true;
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    return lat >= bounds.south && lat <= bounds.north && (bounds.west <= bounds.east ? lon >= bounds.west && lon <= bounds.east : lon >= bounds.west || lon <= bounds.east);
  }), [q.data, inView, bounds]);
  const unlocated = (layers.data?.unlocated_events ?? []).filter((e) => !category || e.event_type === category);
  const pick = (f: GeoJSON.Feature) => {
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    const vague = ["country", "region"].includes(String(f.properties?.geo_precision));
    setFocus({ center: [lon, lat], zoom: vague ? 4.5 : 6.5, key: Date.now() });
    setSel({ kind: "events", p: f.properties as Record<string, unknown> });
  };
  const selectedEvent = sel?.kind === "events" ? Number(sel.p.id) : null;

  return (
    <div className="flex flex-col md:h-[calc(100vh-76px)] md:flex-row">
      <div className="order-2 w-full shrink-0 border-b border-line bg-panel p-3.5 md:order-none md:w-[300px] md:overflow-y-auto md:border-b-0 md:border-r">
        <h1 className="text-[15px] font-semibold">Global Intelligence Map</h1>
        <p className="mt-0.5 text-[11.5px] text-muted">{nEvents} events in {countries} countries in the last {filters.days} days, from live sources only (news via GDELT, regulators, TSOs, ENTSO-E). Synthetic demo items and hidden noise are left out. Locations are only as precise as the source; nothing is placed more exactly than reported.</p>
        <div className="mt-3 flex flex-wrap gap-1">
          {VIEWS.map((v) => <button key={v.label} onClick={() => setFocus({ center: v.center, zoom: v.zoom, key: Date.now() })} className="rounded border border-line-strong px-2 py-0.5 text-[11.5px] max-md:py-1.5 text-muted hover:text-fg">{v.label}</button>)}
        </div>
        <div className="mt-3"><Select label="Event type" value={category} onChange={setCategory} options={[{ value: "", label: "All types" }, ...categories.map((c) => ({ value: c, label: c.replaceAll("_", " ") }))]} /></div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Select label="Priority" value={priority} onChange={setPriority} options={[{ value: "", label: "Any priority" }, ...["P0", "P1", "P2", "P3"].map((p) => ({ value: p, label: p }))]} />
          <Select label="Evidence" value={status} onChange={setStatus} options={[{ value: "", label: "Any evidence" }, ...["confirmed", "corroborated", "unverified", "disputed"].map((p) => ({ value: p, label: p }))]} />
        </div>
        <h2 className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-faint">Layers</h2>
        <ul className="space-y-2">
          {LAYERS.map((l) => (
            <li key={l.key}>
              <label className="flex items-center gap-2 text-[12.5px]">
                <input type="checkbox" checked={show[l.key]} onChange={(e) => setShow({ ...show, [l.key]: e.target.checked })} />
                <span className={`h-2 w-2 rounded-full ${l.swatch}`} />{l.label}
                <span className="ml-auto tabular-nums text-faint">{q.data?.[l.key]?.features.length ?? 0}</span>
              </label>
              <p className="ml-6 text-[11px] text-faint">{l.note}</p>
            </li>
          ))}
        </ul>
        {q.error && <div className="mt-3"><ErrorState error={q.error} retry={q.refetch} /></div>}
        {sel && sel.kind === "weather" ? <WeatherDetail item={wx.data?.items.find((i) => i.id === sel.p.id)} onClose={() => setSel(null)} />
          : sel && <Selected sel={sel} onClose={() => setSel(null)} />}
        <WeatherPanel wx={wx} noise={wxNoise} setNoise={setWxNoise} selected={sel?.kind === "weather" ? String(sel.p.id) : null}
          onPick={(i) => { setShow((s) => ({ ...s, weather: true })); setFocus({ center: [i.lon, i.lat], zoom: 6, key: Date.now() }); setSel({ kind: "weather", p: { id: i.id } }); }} />
      </div>
      <div className="relative order-1 h-[58vh] min-w-0 flex-none md:order-none md:h-auto md:flex-1">
        <IntelMap data={q.data} show={show} onSelect={(kind, p) => setSel({ kind, p })} focus={focus} highlight={selectedEvent} onBounds={setBounds} />
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border max-md:bottom-auto max-md:left-2 max-md:top-2 border-line bg-panel/90 px-2.5 py-1.5 text-[11px] text-muted">
          {show.weather && <span className="mr-3 border-r border-line pr-3">Weather: {Object.entries(WX_SHOW).filter(([k]) => wxNoise || k !== "noise").map(([k, v]) => <span key={k} className="ml-2"><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: v.color }} />{k === "popup" ? "pop-up" : k}</span>)}</span>}
          <span className="mr-3"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-crit" />P0</span><span className="mr-3"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-warn" />P1</span><span className="mr-3"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-blue" />P2</span><span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-muted" />P3</span>
        </div>
      </div>
      <EventList rows={rows} unlocated={unlocated} loading={layers.isLoading} inView={inView} setInView={setInView} selected={selectedEvent} onPick={pick} />
    </div>
  );
}

/** The event feed beside the map: one row per event, newest first; a click flies the map to it and opens it. */
function EventList({ rows, unlocated, loading, inView, setInView, selected, onPick }: {
  rows: GeoJSON.Feature[]; unlocated: EventProps[]; loading: boolean; inView: boolean; setInView: (v: boolean) => void; selected: number | null; onPick: (f: GeoJSON.Feature) => void;
}) {
  return (
    <div className="order-3 flex w-full shrink-0 flex-col border-line bg-panel max-md:max-h-[80vh] md:order-none md:w-[340px] md:border-l">
      <div className="border-b border-line p-3">
        <div className="flex items-baseline justify-between"><h2 className="text-[13px] font-semibold">Events</h2><span className="text-[11px] tabular-nums text-faint">{rows.length} on map · {unlocated.length} without a place</span></div>
        <label className="mt-1.5 flex items-center gap-2 text-[11.5px] text-muted"><input type="checkbox" checked={inView} onChange={(e) => setInView(e.target.checked)} />Only events in the current map view</label>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {loading && <li className="p-3 text-[12px] text-faint">Loading events…</li>}
        {!loading && rows.length === 0 && <li className="p-3 text-[12px] text-faint">No events match. Widen the time window in the top bar, clear the filters, or zoom out.</li>}
        {rows.map((f) => <EventRow key={String(f.properties?.id)} e={f.properties as EventProps} active={selected === f.properties?.id} onClick={() => onPick(f)} />)}
        {unlocated.length > 0 && (
          <li className="border-t border-line bg-panel-2 px-3 py-2">
            <details>
              <summary className="cursor-pointer text-[11.5px] text-muted">{unlocated.length} events name no place in their headline, so they are not on the map</summary>
              <ul className="mt-1">{unlocated.map((e) => <EventRow key={e.id} e={e} active={false} />)}</ul>
            </details>
          </li>
        )}
      </ul>
    </div>
  );
}

function EventRow({ e, active, onClick }: { e: EventProps; active: boolean; onClick?: () => void }) {
  const where = e.place ? `${e.place}${e.geo_precision === "country" ? " (country)" : e.geo_precision === "region" ? " (region)" : ""}` : "no place";
  return (
    <li onClick={onClick} className={`border-b border-line px-3 py-2 ${onClick ? "cursor-pointer hover:bg-panel-2" : ""} ${active ? "bg-panel-2" : ""}`}>
      <div className="flex flex-wrap items-center gap-1"><PriorityBadge p={e.priority} /><StatusBadge s={e.status} /><Badge>{e.event_type.replaceAll("_", " ")}</Badge>{e.data_origin !== "live" && <OriginBadge o={e.data_origin} />}</div>
      <Link href={`/events/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="mt-1 block text-[12.5px] font-medium leading-snug hover:text-blue">{e.title}</Link>
      <p className="mt-0.5 text-[11px] text-faint">
        {where} · {ago(e.published_at)}{e.publisher ? <> · {e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()} className="hover:text-blue">{e.publisher}</a> : e.publisher}</> : null}
        {(e.sources ?? 0) > 1 ? ` · ${e.sources} independent sources` : ""}
      </p>
    </li>
  );
}

function Selected({ sel, onClose }: { sel: { kind: string; p: Record<string, unknown> }; onClose: () => void }) {
  const p = sel.p as Record<string, string | number | boolean | null>;
  return (
    <div className="mt-4 rounded-md border border-line-strong bg-panel-2 p-3 text-[12.5px] max-md:fixed max-md:inset-x-2 max-md:bottom-20 max-md:z-[45] max-md:mt-0 max-md:max-h-[45vh] max-md:overflow-y-auto max-md:shadow-2xl">
      <div className="mb-1 flex items-center justify-between"><span className="text-[11px] uppercase tracking-wide text-faint">{sel.kind}</span><button onClick={onClose} className="text-[11px] text-faint hover:text-fg max-md:px-2 max-md:py-1 max-md:text-[13px]">close</button></div>
      {sel.kind === "events" && (<>
        <div className="flex flex-wrap gap-1"><PriorityBadge p={String(p.priority)} /><StatusBadge s={String(p.status)} /><Badge>{String(p.event_type)}</Badge><OriginBadge o={String(p.data_origin)} /></div>
        <Link href={`/events/${p.id}`} className="mt-1 block font-medium hover:text-blue">{String(p.title)}</Link>
        <p className="mt-1 text-[11.5px] text-faint">Location precision: {String(p.geo_precision)} · relevance {String(p.relevance)}</p>
        <Link href={`/scenario-builder?event=${p.id}`} className="mt-1.5 inline-block text-[12px] text-accent hover:underline">Build scenario from this event →</Link>
      </>)}
      {sel.kind === "companies" && (<><span className="font-medium ">{String(p.name)}</span><p className="text-[11.5px] text-muted">{String(p.company_type)} · relationship: {String(p.relationship)}</p><OriginBadge o={String(p.data_origin)} /></>)}
      {sel.kind === "projects" && (<><span className="font-medium ">{String(p.name)}</span><p className="text-[11.5px] text-muted">{String(p.status)} · {String(p.risk_level)} risk · CAPEX {eurM(Number(p.capex_m_eur))}</p><OriginBadge o={String(p.data_origin)} /></>)}
      {sel.kind === "plants" && (<>
        <div className="font-medium">{String(p.name)}</div>
        <p className="text-[11.5px] text-muted">{String(p.fuel)} · {num(Number(p.capacity_mw))} MW · {String(p.country)}{p.commissioning_year ? ` · since ${p.commissioning_year}` : ""}</p>
        <p className="text-[11.5px] text-muted">Owner: {p.company_id ? <span className="">{String(p.company)}</span> : String(p.owner ?? "not reported")}</p>
        <OriginBadge o="public_reference" /><p className="mt-1 text-[10.5px] text-faint">WRI Global Power Plant Database (2021), CC BY 4.0</p>
      </>)}
      {(sel.kind === "assets" || sel.kind === "lines") && (<><div className="font-medium">{String(p.name)}</div><p className="text-[11.5px] text-muted">{String(p.asset_type)}{p.voltage_kv ? ` · ${num(Number(p.voltage_kv))} kV` : ""}{p.capacity_mw ? ` · ${num(Number(p.capacity_mw))} MW` : ""} · {String(p.status)}</p><OriginBadge o={String(p.data_origin)} /></>)}
      {sel.kind === "relationships" && <p>{String(p.from)} → {String(p.to)} <span className="text-faint">({String(p.relation)})</span></p>}
    </div>
  );
}

const pctTone = (show: string) => (show === "popup" ? "crit" : show === "map" ? "warn" : "neutral") as "crit" | "warn" | "neutral";
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** The daily ensemble forecast beside the map: what pops up, what is on the map, and how much was set aside as noise (SOP Watch). */
function WeatherPanel({ wx, noise, setNoise, selected, onPick }: {
  wx: ReturnType<typeof useApi<Wx>>; noise: boolean; setNoise: (v: boolean) => void; selected: string | null; onPick: (i: WxItem) => void;
}) {
  const d = wx.data;
  const rows = (d?.items ?? []).filter((i) => noise || i.show !== "noise");
  return (
    <div className="mt-4 border-t border-line pt-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-faint">Extreme weather, next 7 days</h2>
      {wx.isLoading && <p className="mt-1 text-[11.5px] text-faint">Loading forecast…</p>}
      {wx.error && <ErrorState error={wx.error} retry={wx.refetch} />}
      {d && d.status === "not_run" && <p className="mt-1 text-[11.5px] text-faint">{d.note}</p>}
      {d && d.status !== "not_run" && (<>
        <p className="mt-1 text-[11.5px] text-muted">
          Ensemble run {ago(d.generated_at)}{d.status === "stale" ? " (stale: the daily job has not run since)" : ""}. BE, NL, DE, FR, DK.{" "}
          <b className="text-crit">{d.counts.popup}</b> pop-up, <b className="text-warn">{d.counts.map}</b> on the map, {d.counts.noise} noise.
        </p>
        <label className="mt-1 flex items-center gap-2 text-[11.5px] text-muted"><input type="checkbox" checked={noise} onChange={(e) => setNoise(e.target.checked)} />Show noise (SOP Watch)</label>
        {rows.length === 0 && <p className="mt-2 text-[11.5px] text-faint">No extreme weather passes the consistency check and the SOP rules for the next 7 days.</p>}
        <ul className="mt-2 space-y-1">
          {rows.map((i) => (
            <li key={i.id}>
              <button onClick={() => onPick(i)} className={`w-full rounded border px-2 py-1.5 text-left text-[12px] hover:bg-panel-2 ${selected === i.id ? "border-line-strong bg-panel-2" : "border-line"}`}>
                <div className="flex items-center gap-1.5"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-white" style={{ background: WX_SHOW[i.show].color }}><WeatherIcon kind={i.kind} className="h-3 w-3" /></span><Badge tone={pctTone(i.show)}>{i.pct} %</Badge><span className="font-medium">{i.label}</span></div>
                <div className="mt-0.5 text-[11px] text-faint">{i.place} ({i.country}) · {dayLabel(i.day)} · SOP {i.sop.level} · {i.validation}</div>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[10.5px] text-faint">Probability = share of ensemble members (ECMWF ENS, DWD ICON-EPS; GloFAS for rivers) over the threshold: a forecast probability, not a damage probability. Model output.</p>
      </>)}
    </div>
  );
}

/** One forecast item: the probability per ensemble, the SOP decision, then the workflow: scenario, grid impact, actions and report. */
function WeatherDetail({ item, onClose }: { item?: WxItem; onClose: () => void }) {
  if (!item) return null;
  const q = `${item.label} in ${item.place} (${item.country}) on ${item.day}: ensemble probability ${item.pct} % (${item.rule}). What does it do to the grid and what should we do?`;
  return (
    <div className="mt-4 rounded-md border border-line-strong bg-panel-2 p-3 text-[12.5px] max-md:fixed max-md:inset-x-2 max-md:bottom-20 max-md:z-[45] max-md:mt-0 max-md:max-h-[55vh] max-md:overflow-y-auto max-md:shadow-2xl">
      <div className="mb-1 flex items-center justify-between"><span className="text-[11px] uppercase tracking-wide text-faint">Weather forecast</span><button onClick={onClose} className="text-[11px] text-faint hover:text-fg">close</button></div>
      <div className="flex flex-wrap gap-1"><Badge tone={pctTone(item.show)}>{item.show === "popup" ? "POP-UP" : item.show === "map" ? "ON MAP" : "NOISE"}</Badge><Badge>SOP {item.sop.level}</Badge>
        <Badge tone={item.validation === "reported" ? "blue" : "warn"}>{item.validation.toUpperCase()}</Badge><Badge>ICS {item.ics}</Badge><OriginBadge o="model" /></div>
      <div className="mt-1.5 flex items-center gap-1.5 font-medium"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white" style={{ background: WX_SHOW[item.show].color }}><WeatherIcon kind={item.kind} /></span>{item.label}: {item.pct} % · {item.place}</div>
      <p className="text-[11.5px] text-muted">{dayLabel(item.day)}{item.days_over.length > 1 ? ` (also ${item.days_over.filter((d) => d !== item.day).map(dayLabel).join(", ")})` : ""} · in {Math.round(item.hours_to_event)} h · severe level {item.severe_pct} %</p>
      <p className="mt-1 text-[11px] text-faint">Rule: {item.rule}</p>
      <table className="mt-1.5 w-full text-[11px]">
        <thead><tr className="text-left text-faint"><th className="font-normal">Ensemble</th><th className="font-normal">Members over</th><th className="font-normal">Median / p90 ({item.unit})</th></tr></thead>
        <tbody>{Object.entries(item.models).map(([k, m]) => <tr key={k}><td>{k}</td><td>{m.over} of {m.members} ({m.pct} %)</td><td>{m.median} / {m.p90}{m.q2 ? ` (2-yr ${m.q2}, 5-yr ${m.q5})` : ""}</td></tr>)}</tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted">{item.validation === "disputed" ? "The ensembles disagree (one below 5 %): set aside as noise." : item.agree ? "Both ensembles agree." : item.persistent ? "The previous daily run had it too." : "Only one source or a new signal: unconfirmed."}</p>
      <div className="mt-2 border-t border-line pt-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-faint">SOP rulebook</div>
        <p className="text-[11.5px]">{item.sop.level}{item.sop.rule_id ? ` · ${item.sop.rule_id}: ${item.sop.rule}` : ""}</p>
        <p className="text-[11px] text-muted">Who: {item.sop.who}. Channel: {item.sop.channel}.</p>
        {item.sop.first_actions.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11.5px]">{item.sop.first_actions.map((a) => <li key={a}>{a}</li>)}</ul>}
        {item.noise_reason && <p className="mt-1 text-[11px] text-faint">Why noise: {item.noise_reason}</p>}
      </div>
      <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-2">
        <Link href={`/scenario-builder?q=${encodeURIComponent(q)}&run=1`} className="text-[12px] text-accent hover:underline">1. Build the scenario →</Link>
        {item.show !== "noise" ? (<>
          <Link href={`/event-alerts?pick=${encodeURIComponent(item.id)}`} className="text-[12px] text-accent hover:underline">2. Grid impact, actions and team reports →</Link>
          <div className="flex items-center gap-2 text-[12px]"><span className="text-muted">3. Incident report with SOP:</span><IncidentReportButtons source={{ kind: "alert", id: item.id }} /></div>
        </>) : <p className="text-[11px] text-faint">Noise items do not become alerts. Build a what-if scenario if you still want to check it.</p>}
      </div>
    </div>
  );
}
