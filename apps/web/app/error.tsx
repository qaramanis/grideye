"use client"; // Error boundaries must be Client Components (file convention `error`).

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>This page did not load.</AlertTitle>
      <AlertDescription>
        <p>An error occurred while the page loaded its data. Try again.</p>
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => retry()}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}
