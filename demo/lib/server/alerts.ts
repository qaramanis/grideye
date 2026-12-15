// Read model of the Emergency alerts, on the demo snapshot: the alerts that the toast of the live map
// knows when it opens (components/map/emergency-toasts.tsx). The worker made them with the rule
// `alert-v1` before the snapshot was taken. A demo trigger adds its alert in the browser
// (components/demo/demo-stage.tsx), not here: the server keeps no state.
import "server-only";
import { type EmergencyAlertsResponse, emergencyAlertsResponseSchema } from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

export async function listEmergencyAlerts(): Promise<EmergencyAlertsResponse> {
  return emergencyAlertsResponseSchema.parse(
    await requireSnapshotJson<EmergencyAlertsResponse>("alerts-emergency.json"),
  );
}
