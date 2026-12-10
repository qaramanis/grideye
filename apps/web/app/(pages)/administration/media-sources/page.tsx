import type { Metadata } from "next";
import { MediaEnrichmentWorkbench } from "@/components/sources/media-enrichment-workbench";

export const metadata: Metadata = {
  title: "Media Sources",
  description:
    "Admin and executive console for configuring media enrichment APIs (X.com, Telegram, GDELT, RSS, ENTSO-E) and monitoring threat instances to Elia infrastructure.",
};

export default function MediaSourcesPage() {
  return <MediaEnrichmentWorkbench />;
}
