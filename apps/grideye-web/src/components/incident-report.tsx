"use client";

/**
 * Incident report PDF (incident-report-v1): "Preview PDF" opens the generated PDF in a dialog, "Download PDF" saves it.
 * The API draws the PDF (apps/api/app/reports); this component only fetches it through the /api/gx proxy.
 *
 *   <IncidentReportButtons source={{ kind: "alert", id: alert.id, demo }} />
 *   <IncidentReportButtons source={{ kind: "scenario", id: 42 }} />           saved scenario
 *   <IncidentReportButtons source={{ kind: "card", card: resultCard }} />     unsaved scenario result
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, ExternalLink, FileText } from "lucide-react";
import { Button, Modal } from "./ui";

export type ReportSource =
  | { kind: "alert"; id: string; demo?: boolean }
  | { kind: "scenario"; id: number | string }
  | { kind: "card"; card: unknown };

type Pdf = { url: string; filename: string };

function request(src: ReportSource, download: boolean): { path: string; init: RequestInit } {
  const q = `format=pdf&download=${download}`;
  if (src.kind === "alert") return { path: `incident-reports/alert/${encodeURIComponent(src.id)}?${q}&demo=${src.demo ?? true}`, init: { method: "GET" } };
  if (src.kind === "scenario") return { path: `incident-reports/scenario/${encodeURIComponent(String(src.id))}?${q}`, init: { method: "GET" } };
  return { path: `incident-reports/scenario?${q}`, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(src.card) } };
}

async function fetchPdf(src: ReportSource, download = false): Promise<Pdf> {
  const { path, init } = request(src, download);
  const res = await fetch(`/api/gx/${path}`, { ...init, credentials: "same-origin" });
  if (!res.ok) {
    let msg = `The report could not be generated (HTTP ${res.status}).`;
    try {
      const d = (await res.json()).detail;
      if (typeof d === "string") msg = d;
    } catch {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? "GridEye_incident_report.pdf";
  return { url: URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), filename };
}

function save(p: Pdf) {
  const a = document.createElement("a");
  a.href = p.url;
  a.download = p.filename;
  a.click();
}

/** A source that can only be read when the scenario is saved (local-* ids) is sent as a card. */
export function scenarioSource(r: { id?: number | string | null }): ReportSource {
  return r.id != null && !String(r.id).startsWith("local-") ? { kind: "scenario", id: r.id } : { kind: "card", card: r };
}

export function IncidentReportButtons({ source, size = "sm" }: { source: ReportSource; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const preview = useMutation({ mutationFn: () => fetchPdf(source) });
  const download = useMutation({ mutationFn: () => fetchPdf(source, true), onSuccess: (p) => { save(p); setTimeout(() => URL.revokeObjectURL(p.url), 10_000); } });
  const close = () => {
    setOpen(false);
    if (preview.data) URL.revokeObjectURL(preview.data.url);
    preview.reset();
  };
  const err = (preview.error ?? download.error) as Error | null;
  return (
    <>
      <Button size={size} onClick={() => { setOpen(true); preview.mutate(); }} loading={preview.isPending} title="Generate the 2-page incident report (PDF) and preview it here">
        <FileText size={14} /> Preview PDF
      </Button>
      <Button size={size} variant="ghost" onClick={() => download.mutate()} loading={download.isPending} title="Generate and download the incident report PDF">
        <Download size={14} /> PDF
      </Button>
      {err && !open && <span className="self-center text-[11px] text-crit">{err.message}</span>}
      <Modal open={open} onClose={close} title="Incident report (PDF preview)" xl>
        {preview.isPending && <p className="py-16 text-center text-[13px] text-muted">Generating the report: grid model, escalation rules and SOP…</p>}
        {preview.error && <p className="py-8 text-center text-[13px] text-crit">{(preview.error as Error).message}</p>}
        {preview.data && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
              <span>{preview.data.filename} · rule-based, every number from the GridEye rules and models</span>
              <span className="flex gap-2">
                <a className="inline-flex items-center gap-1 text-accent hover:underline" href={preview.data.url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open in a tab</a>
                <Button size="sm" variant="primary" onClick={() => save(preview.data!)}><Download size={14} /> Download PDF</Button>
              </span>
            </div>
            <iframe title="Incident report PDF" src={`${preview.data.url}#view=FitH&navpanes=0`} className="h-[66vh] w-full rounded border border-line bg-white" />
            <p className="text-[11px] text-faint">If the preview stays empty (some phone browsers do not show PDFs inline), use Download PDF.</p>
          </div>
        )}
      </Modal>
    </>
  );
}
