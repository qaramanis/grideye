// The on/off switches of the alert-bot channels (the block "Notifications" of the Settings page, user
// request of 2026-12-11). The web writes them in `system_settings`; the worker reads them for each
// message, so a change counts from the next message, with no restart.
import { type Db, systemSettings } from "@grideye/db";
import {
  NOTIFY_CHANNELS_SETTING,
  type NotifyChannelSwitches,
  notifyChannelSwitches,
} from "@grideye/shared";
import { eq } from "drizzle-orm";

export async function loadChannelSwitches(db: Db): Promise<NotifyChannelSwitches> {
  const [row] = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, NOTIFY_CHANNELS_SETTING))
    .limit(1);
  return notifyChannelSwitches(row?.value);
}
