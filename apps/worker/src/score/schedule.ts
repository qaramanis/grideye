// Schedules of the alert bot (TASKS.md T6.2): the daily digest at 07:00 Europe/Brussels (decision D3),
// and the alert scan on an interval, for events that alert after the merge wait. Neither one contacts a
// third party in sandbox mode. Safe to call at each start-up.
import { ALERT, DIGEST } from "../config";
import type { Logger } from "../logger";
import type { Queues } from "../queues";

const DIGEST_SCHEDULER = "digest-daily";
const ALERT_SCHEDULER = "alerts-scan";

export async function syncNotifySchedules(queues: Queues, logger: Logger): Promise<void> {
  await queues.score.upsertJobScheduler(
    DIGEST_SCHEDULER,
    { pattern: DIGEST.cron, tz: DIGEST.timeZone },
    { name: "digest", data: { kind: "digest" } },
  );
  await queues.score.upsertJobScheduler(
    ALERT_SCHEDULER,
    { every: ALERT.scanEveryMs },
    { name: "alerts", data: { kind: "alerts" } },
  );
  logger.info(
    { digest: `${DIGEST.cron} ${DIGEST.timeZone}`, alertScanMs: ALERT.scanEveryMs },
    "notify schedules synced",
  );
}
