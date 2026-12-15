// The PDF reports of the stored scenario runs (`scenario-report-v1`), on the demo snapshot. GRIDEYE made
// each report before the snapshot was taken: the engine gave its content and PDF, Claude wrote its two
// texts and code checked them. The demo makes no new report: a run with no stored report has none.
import "server-only";
import type { ScenarioReportMeta } from "@grideye/shared";
import { readRunSnapshot } from "./scenarios";
import { readSnapshotBytes } from "./snapshot";

/** The report of a run, or null when the run has none. */
export async function getReportMeta(runId: string): Promise<ScenarioReportMeta | null> {
  return (await readRunSnapshot(runId))?.report ?? null;
}

/** The PDF of the report of a run. */
export async function getReportPdf(
  runId: string,
): Promise<{ pdf: Buffer; filename: string } | null> {
  const report = await getReportMeta(runId);
  if (!report) return null;
  const pdf = await readSnapshotBytes(`reports/${report.runId.toLowerCase()}.pdf`);
  return pdf ? { pdf, filename: report.filename } : null;
}
