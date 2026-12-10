"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  KeyRound,
  Plus,
  Power,
  Radio,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ELIA_THREAT_INSTANCES,
  type EnrichmentMethod,
  INITIAL_MEDIA_CONNECTORS,
  type MediaConnector,
  type ThreatSeverity,
} from "./media-enrichment";

const METHODS: EnrichmentMethod[] = [
  "Streaming API",
  "REST API",
  "Webhook",
  "RSS / Atom",
  "AIS / Weather API",
];

type RoleOption = "CEO" | "Admin · Ops" | "VP Grid Risk";

export function MediaEnrichmentWorkbench() {
  const [role, setRole] = useState<RoleOption>("CEO");
  const [connectors, setConnectors] = useState<MediaConnector[]>(INITIAL_MEDIA_CONNECTORS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingNew, setAddingNew] = useState(false);
  const [sevFilter, setSevFilter] = useState<"all" | ThreatSeverity>("all");
  const [testResult, setTestResult] = useState<Record<string, string>>({});

  // Draft form state for editing or creating a connector
  const [draftName, setDraftName] = useState("");
  const [draftProvider, setDraftProvider] = useState("");
  const [draftMethod, setDraftMethod] = useState<EnrichmentMethod>("REST API");
  const [draftEndpoint, setDraftEndpoint] = useState("");
  const [draftApiKey, setDraftApiKey] = useState("");
  const [draftPoll, setDraftPoll] = useState("5m");
  const [draftKeywords, setDraftKeywords] = useState("");

  const enabledIds = useMemo(
    () => new Set(connectors.filter((c) => c.enabled).map((c) => c.id)),
    [connectors],
  );

  // Compute live threat instances covered vs blind-spotted based on currently enabled connectors
  const threatStats = useMemo(() => {
    const annotated = ELIA_THREAT_INSTANCES.map((t) => {
      const matchedConnectors = t.connectorIds.filter((cid) => enabledIds.has(cid));
      return { ...t, matchedConnectors, detected: matchedConnectors.length > 0 };
    });
    const detected = annotated.filter((t) => t.detected);
    const criticalCount = detected.filter((t) => t.severity === "critical").length;
    const highCount = detected.filter((t) => t.severity === "high").length;
    const blindSpots = annotated.filter((t) => !t.detected).length;
    const totalSignals = detected.reduce((acc, t) => acc + t.signalCount, 0);
    return { annotated, detected, criticalCount, highCount, blindSpots, totalSignals };
  }, [enabledIds]);

  const filteredThreats = useMemo(
    () =>
      sevFilter === "all"
        ? threatStats.annotated
        : threatStats.annotated.filter((t) => t.severity === sevFilter),
    [threatStats.annotated, sevFilter],
  );

  const openEdit = (c: MediaConnector) => {
    setAddingNew(false);
    setEditingId(c.id);
    setDraftName(c.name);
    setDraftProvider(c.provider);
    setDraftMethod(c.method);
    setDraftEndpoint(c.endpoint);
    setDraftApiKey("");
    setDraftPoll(c.pollInterval);
    setDraftKeywords(c.keywords.join(", "));
  };

  const openAdd = () => {
    setEditingId(null);
    setAddingNew(true);
    setDraftName("");
    setDraftProvider("");
    setDraftMethod("REST API");
    setDraftEndpoint("https://api.");
    setDraftApiKey("");
    setDraftPoll("2m");
    setDraftKeywords("Elia, 380kV, substation");
  };

  const closeForm = () => {
    setEditingId(null);
    setAddingNew(false);
  };

  const toggleConnector = (id: string) => {
    setConnectors((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              enabled: !c.enabled,
              health: !c.enabled ? "connected" : "paused",
              latencyMs: !c.enabled ? c.latencyMs || 135 : 0,
              lastUpdatedBy: role,
            }
          : c,
      ),
    );
  };

  const runTestPing = (id: string) => {
    const ms = 85 + (id.length * 13) % 140;
    setTestResult((prev) => ({ ...prev, [id]: `${ms} ms · 200 OK` }));
    setConnectors((prev) =>
      prev.map((c) => (c.id === id ? { ...c, health: "connected", latencyMs: ms } : c)),
    );
  };

  const saveEdit = () => {
    const keywords = draftKeywords
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    const maskedNewKey =
      draftApiKey.trim().length > 0
        ? `${draftApiKey.trim().slice(0, 4)}••••${draftApiKey.trim().slice(-4)}`
        : null;

    if (addingNew) {
      if (!draftName.trim()) return;
      const newConn: MediaConnector = {
        id: `custom-${Date.now()}`,
        name: draftName.trim(),
        provider: draftProvider.trim() || "custom-api",
        method: draftMethod,
        endpoint: draftEndpoint.trim() || "https://api.example.com/v1/stream",
        apiKeyMasked: maskedNewKey ?? "key_••••new",
        pollInterval: draftPoll.trim() || "5m",
        enabled: true,
        health: "connected",
        latencyMs: 128,
        posts24h: 64,
        threatInstancesFound: 1,
        evidenceTier: "unverified",
        keywords: keywords.length > 0 ? keywords : ["Elia"],
        lastUpdatedBy: role,
      };
      setConnectors((prev) => [newConn, ...prev]);
      closeForm();
      return;
    }

    if (!editingId) return;
    setConnectors((prev) =>
      prev.map((c) =>
        c.id === editingId
          ? {
              ...c,
              name: draftName.trim() || c.name,
              provider: draftProvider.trim() || c.provider,
              method: draftMethod,
              endpoint: draftEndpoint.trim() || c.endpoint,
              apiKeyMasked: maskedNewKey ?? c.apiKeyMasked,
              pollInterval: draftPoll.trim() || c.pollInterval,
              keywords: keywords.length > 0 ? keywords : c.keywords,
              lastUpdatedBy: role,
            }
          : c,
      ),
    );
    closeForm();
  };

  const enabledCount = connectors.filter((c) => c.enabled).length;

  return (
    <div className="space-y-4">
      {/* Top Executive Access & Role Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-strong bg-card px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 font-mono text-xs font-bold text-primary-foreground">
            <ShieldCheck className="size-3.5" />
            EXECUTIVE CONSOLE
          </span>
          <h1 className="text-base font-bold tracking-tight text-foreground">
            Media Enrichment &amp; Elia Threat Register
          </h1>
          <span className="rounded border border-border bg-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold text-muted-foreground">
            SIM · CREDENTIALS MASKED
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            {(["CEO", "Admin · Ops", "VP Grid Risk"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`cursor-pointer rounded-md px-2 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                  role === r
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <Button size="sm" onClick={openAdd} className="gap-1">
            <Plus className="size-3.5" />
            Add API / Source
          </Button>
        </div>
      </div>

      {/* Executive Visual Indicator Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-critical-border bg-critical-subtle p-3.5">
          <div className="flex items-center justify-between font-mono text-[10.5px] font-bold uppercase text-critical">
            <span className="inline-flex items-center gap-1">
              <ShieldAlert className="size-3.5" />
              Elia Threat Instances
            </span>
            <span>{ELIA_THREAT_INSTANCES.length} total</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-critical">
              {threatStats.detected.length}
            </span>
            <span className="text-xs font-semibold text-foreground-soft">
              detected · {threatStats.blindSpots} blind
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-card">
            <div
              className="h-full rounded-full bg-critical transition-all"
              style={{
                width: `${Math.round((threatStats.detected.length / ELIA_THREAT_INSTANCES.length) * 100)}%`,
              }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-border-strong bg-card p-3.5">
          <div className="font-mono text-[10.5px] font-semibold uppercase text-muted-foreground">
            Severity Split
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono">
            <span className="rounded bg-critical px-2 py-0.5 text-sm font-bold text-critical-foreground">
              {threatStats.criticalCount} CRIT
            </span>
            <span className="rounded bg-warning px-2 py-0.5 text-sm font-bold text-warning-foreground">
              {threatStats.highCount} HIGH
            </span>
          </div>
          <div className="mt-2 font-mono text-[10.5px] text-muted-foreground">
            {threatStats.totalSignals} active threat signals
          </div>
        </div>

        <div className="rounded-xl border border-border-strong bg-card p-3.5">
          <div className="font-mono text-[10.5px] font-semibold uppercase text-muted-foreground">
            Enrichment Connectors
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-balanced">{enabledCount}</span>
            <span className="text-xs text-muted-foreground">/ {connectors.length} active</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-balanced transition-all"
              style={{ width: `${Math.round((enabledCount / connectors.length) * 100)}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-border-strong bg-card p-3.5">
          <div className="font-mono text-[10.5px] font-semibold uppercase text-muted-foreground">
            Verification Policy
          </div>
          <div className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-xs font-bold text-primary">
            <CheckCircle2 className="size-4 shrink-0" />
            2-Source Rule Active
          </div>
          <div className="mt-1.5 font-mono text-[10px] text-muted-foreground">
            X.com / Telegram = Early Warning Only
          </div>
        </div>
      </div>

      {/* Inline Add / Configure Connector Panel */}
      {addingNew || editingId ? (
        <section className="space-y-3 rounded-xl border-2 border-primary-border bg-primary-subtle p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
              <KeyRound className="size-4" />
              {addingNew ? "Add Media Enrichment Connector" : `Configure Connector · ${draftName}`}
            </span>
            <Button size="xs" variant="ghost" onClick={closeForm}>
              <X className="size-3.5" />
            </Button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Source Name
              </label>
              <Input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="e.g. X.com Stream / Bluesky"
                className="h-8 bg-card text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Enrichment Method
              </label>
              <select
                value={draftMethod}
                onChange={(e) => setDraftMethod(e.target.value as EnrichmentMethod)}
                className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
              >
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                API Endpoint / Feed URL
              </label>
              <Input
                value={draftEndpoint}
                onChange={(e) => setDraftEndpoint(e.target.value)}
                placeholder="https://api.x.com/2/..."
                className="h-8 bg-card font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Rotate API Key / Bearer Token
              </label>
              <Input
                type="password"
                value={draftApiKey}
                onChange={(e) => setDraftApiKey(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="h-8 bg-card font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Provider Domain
              </label>
              <Input
                value={draftProvider}
                onChange={(e) => setDraftProvider(e.target.value)}
                placeholder="x.com"
                className="h-8 bg-card font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Poll / Stream Cadence
              </label>
              <Input
                value={draftPoll}
                onChange={(e) => setDraftPoll(e.target.value)}
                placeholder="Real-time / 5m"
                className="h-8 bg-card font-mono text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="font-mono text-[10px] font-semibold uppercase text-foreground-soft">
                Elia Watchlist Keywords (comma-separated)
              </label>
              <Input
                value={draftKeywords}
                onChange={(e) => setDraftKeywords(e.target.value)}
                placeholder="#Elia, Drogenbos, Ventilus, Nemo Link"
                className="h-8 bg-card text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="outline" onClick={closeForm}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveEdit} className="gap-1">
              <Check className="size-3.5" />
              Save as {role}
            </Button>
          </div>
        </section>
      ) : null}

      {/* Configurable Media Enrichment Connectors Grid */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
            <Radio className="size-4 text-primary" />
            Configured Media Enrichment Methods ({connectors.length})
          </h2>
          <span className="font-mono text-[10.5px] text-muted-foreground">
            Toggle any API to see live Elia threat coverage impact
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {connectors.map((c) => {
            const led =
              !c.enabled
                ? "bg-muted-foreground"
                : c.health === "degraded"
                  ? "bg-warning"
                  : "bg-balanced";

            return (
              <div
                key={c.id}
                className={`flex flex-col justify-between rounded-xl border p-3.5 transition-colors ${
                  c.enabled
                    ? "border-border-strong bg-card"
                    : "border-border bg-muted text-muted-foreground"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`size-2 shrink-0 rounded-full ${led}`} />
                        <span className="truncate text-xs font-bold text-foreground">{c.name}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                        <span className="rounded bg-background px-1.5 py-0.5 font-semibold text-foreground-soft">
                          {c.method}
                        </span>
                        <span>{c.pollInterval}</span>
                        <span>· {c.apiKeyMasked}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleConnector(c.id)}
                      title={c.enabled ? "Disable connector" : "Enable connector"}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 font-mono text-[10px] font-bold transition-colors ${
                        c.enabled
                          ? "border-balanced-border bg-balanced-subtle text-balanced"
                          : "border-border bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Power className="size-3" />
                      {c.enabled ? "ON" : "OFF"}
                    </button>
                  </div>

                  {/* Connector Indicators */}
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
                    <div className="rounded border border-border bg-background py-1">
                      <div className="text-[8.5px] uppercase text-muted-foreground">Threats</div>
                      <div
                        className={`text-xs font-bold ${
                          c.enabled && c.threatInstancesFound >= 4
                            ? "text-critical"
                            : c.enabled
                              ? "text-foreground"
                              : "text-muted-foreground"
                        }`}
                      >
                        {c.enabled ? c.threatInstancesFound : 0}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-background py-1">
                      <div className="text-[8.5px] uppercase text-muted-foreground">24h Vol</div>
                      <div className="text-xs font-bold text-foreground">
                        {c.enabled ? c.posts24h : 0}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-background py-1">
                      <div className="text-[8.5px] uppercase text-muted-foreground">Latency</div>
                      <div className="text-xs font-bold text-foreground">
                        {c.enabled ? `${c.latencyMs}ms` : "—"}
                      </div>
                    </div>
                  </div>

                  {/* Watchlist Keyword Chips */}
                  <div className="mt-2 flex flex-wrap gap-1 font-mono text-[9.5px]">
                    {c.keywords.slice(0, 4).map((kw) => (
                      <span
                        key={kw}
                        className="rounded border border-border bg-background px-1.5 py-0.5 text-muted-foreground"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2">
                  <span className="truncate font-mono text-[9.5px] text-muted-foreground">
                    {testResult[c.id] ? (
                      <span className="font-bold text-balanced">{testResult[c.id]}</span>
                    ) : (
                      `By ${c.lastUpdatedBy}`
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-6 gap-1 px-1.5 text-[10px]"
                      onClick={() => runTestPing(c.id)}
                    >
                      <RefreshCw className="size-3" />
                      Test
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      className="h-6 gap-1 px-2 text-[10px]"
                      onClick={() => openEdit(c)}
                    >
                      <Settings2 className="size-3" />
                      Edit
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Elia Infrastructure Threat Instances Register */}
      <section className="overflow-hidden rounded-xl border border-border-strong bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-critical" />
            <h2 className="text-sm font-bold text-foreground">
              Elia Infrastructure Threat Instances ({threatStats.detected.length} Detected)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(["all", "critical", "high", "medium", "watch"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSevFilter(s)}
                className={`cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] font-semibold uppercase transition-colors ${
                  sevFilter === s
                    ? "border-primary-border bg-primary-subtle text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted font-mono text-[10px] uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Severity</th>
                <th className="px-3 py-2">Threat Instance</th>
                <th className="px-3 py-2">Elia Asset</th>
                <th className="px-3 py-2">Enriched Via</th>
                <th className="px-3 py-2">Signals</th>
                <th className="px-3 py-2">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredThreats.map((t) => {
                const sevPill =
                  !t.detected
                    ? "bg-muted text-muted-foreground"
                    : t.severity === "critical"
                      ? "bg-critical text-critical-foreground"
                      : t.severity === "high"
                        ? "bg-warning text-warning-foreground"
                        : t.severity === "medium"
                          ? "bg-primary-subtle text-primary"
                          : "bg-muted text-foreground-soft";

                return (
                  <tr
                    key={t.id}
                    className={t.detected ? "hover:bg-muted" : "bg-muted text-muted-foreground"}
                  >
                    <td className="px-3 py-2.5">
                      <span className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${sevPill}`}>
                        {t.detected ? t.severity : "BLIND"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-foreground">{t.title}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {t.category} · {t.region} · {t.lastSeen}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-semibold text-foreground-soft">
                      {t.eliaAsset}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1 font-mono text-[9.5px]">
                        {t.connectorIds.map((cid) => {
                          const conn = connectors.find((c) => c.id === cid);
                          const isOn = enabledIds.has(cid);
                          return (
                            <span
                              key={cid}
                              className={`rounded border px-1.5 py-0.5 ${
                                isOn
                                  ? "border-primary-border bg-primary-subtle font-semibold text-primary"
                                  : "border-border bg-background text-muted-foreground line-through"
                              }`}
                            >
                              {conn?.provider ?? cid}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs font-bold">
                      {t.detected ? t.signalCount : 0}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${
                          t.evidence === "confirmed"
                            ? "bg-critical-subtle text-critical"
                            : t.evidence === "corroborated"
                              ? "bg-warning-subtle text-warning"
                              : "bg-primary-subtle text-primary"
                        }`}
                      >
                        {t.evidence}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
