// The on/off switches of the alert-bot channels (the block "Notifications" of the Settings page, user
// request of 2026-12-11). They are one JSON object in `system_settings` (`notify_channels`); the worker
// reads it for each message (apps/worker/src/notify/settings.ts). A channel with no value is on.
import "server-only";
import { systemSettings } from "@grideye/db";
import {
  NOTIFY_CHANNELS,
  NOTIFY_CHANNELS_SETTING,
  type NotifyChannelSettings,
  type NotifyChannelUpdate,
  notifyChannelSwitches,
} from "@grideye/shared";
import { eq, sql } from "drizzle-orm";
import { getDb } from "./db";

function toSettings(stored: unknown): NotifyChannelSettings {
  const switches = notifyChannelSwitches(stored);
  return {
    channels: NOTIFY_CHANNELS.map(({ id, label }) => ({ id, label, enabled: switches[id] })),
  };
}

export async function getNotifyChannelSettings(): Promise<NotifyChannelSettings> {
  const [row] = await getDb()
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, NOTIFY_CHANNELS_SETTING))
    .limit(1);
  return toSettings(row?.value);
}

/** Turns one channel on or off, and gives all switches after the change. */
export async function setNotifyChannel({
  channel,
  enabled,
}: NotifyChannelUpdate): Promise<NotifyChannelSettings> {
  const [row] = await getDb()
    .insert(systemSettings)
    .values({ key: NOTIFY_CHANNELS_SETTING, value: { [channel]: enabled } })
    .onConflictDoUpdate({
      target: systemSettings.key,
      // One statement that adds the change to the stored object, so two changes at the same time both
      // stay. A stored value that is not an object is replaced.
      set: {
        value: sql`(case when jsonb_typeof(${systemSettings.value}) = 'object' then ${systemSettings.value} else '{}'::jsonb end) || excluded.value`,
        updatedAt: new Date(),
      },
    })
    .returning({ value: systemSettings.value });
  return toSettings(row?.value);
}
