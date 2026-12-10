"use client";

// The PDF report of one scenario run (scenario-report-v1), in the title card of the scenario column.
// No report yet: "PDF report" makes it (the engine builds the content and the PDF, Claude writes two
// short texts that code checks), with a status line while it works. Then "Open report" opens the stored
// PDF in a new tab. The report is stored once for the run, so every chat that shows the run has it.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { queryKeys } from "@/lib/queries/keys";
import { scenarioReportApi, scenarioReportQueries } from "@/lib/queries/scenario-reports";
import { cn } from "@/lib/utils";
import { Thinking } from "./thinking";

export function ReportButton({ runId, disabled }: { runId: string; disabled: boolean }) {
  const queryClient = useQueryClient();
  const stored = useQuery(scenarioReportQueries.report(runId));
  const create = useMutation({
    mutationFn: () => scenarioReportApi.create(runId),
    onSuccess: (state) => queryClient.setQueryData(queryKeys.scenarios.report(runId), state),
  });
  const report = create.data?.report ?? stored.data?.report ?? null;

  if (report && !disabled) {
    return (
      <>
        {/* A plain link, not next/link: the target is a file of a route handler, not a page. */}
        <a
          href={report.pdfUrl}
          target="_blank"
          rel="noopener"
          className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
        >
          <FileText data-icon="inline-start" aria-hidden="true" />
          Open report
        </a>
        <p className="basis-full text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
          Report {report.reportId}, {report.pages} pages. Every number comes from the engine;{" "}
          {report.textsBy === "claude"
            ? "Claude wrote two short texts, and code checked their numbers."
            : "the rules of the report wrote the texts."}
        </p>
      </>
    );
  }

  const busy = create.isPending;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        disabled={disabled || busy || stored.isPending}
        onClick={() => create.mutate()}
      >
        <FileText data-icon="inline-start" aria-hidden="true" />
        PDF report
      </Button>
      {busy ? <Thinking label="Writing the report" /> : null}
      {create.isError && !busy ? (
        <p role="alert" className="basis-full text-[0.8125rem] leading-5 text-pretty text-critical">
          The report was not made. {create.error.message}
        </p>
      ) : null}
    </>
  );
}
