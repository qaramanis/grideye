// Query options of the Emergency alerts (the toast of the live map, emergency-toasts.tsx).
// This module has no server-only and no client-only import.
import { type EmergencyAlertsResponse, emergencyAlertsResponseSchema } from "@grideye/shared";
import { queryOptions } from "@tanstack/react-query";
import { queryKeys } from "./keys";

async function fetchEmergencyAlerts(signal: AbortSignal): Promise<EmergencyAlertsResponse> {
  const response = await fetch("/api/alerts/emergency", { signal });
  if (!response.ok) throw new Error(`The emergency alerts answered HTTP ${response.status}.`);
  return emergencyAlertsResponseSchema.parse(await response.json());
}

export const alertQueries = {
  emergency: () =>
    queryOptions({
      queryKey: queryKeys.alerts.emergency(),
      queryFn: ({ signal }) => fetchEmergencyAlerts(signal),
      staleTime: Number.POSITIVE_INFINITY,
    }),
};
