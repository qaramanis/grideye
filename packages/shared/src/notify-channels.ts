// The channels of the alert bot (CLAUDE.md §4 `notify`, decision D1) and their on/off switches (the block
// "Notifications" of the Settings page, user request of 2026-12-11). The switches are one JSON object in
// `system_settings` under the key `notify_channels`. A channel that is not in it is on, so a new
// database sends to every channel that is set, as before. The worker sends a message only to the
// channels that are on; the web writes the switches.
import { z } from "zod";

export const NOTIFY_CHANNEL_IDS = ["slack", "teams", "email"] as const;
export const notifyChannelIdSchema = z.enum(NOTIFY_CHANNEL_IDS);
export type NotifyChannelId = z.infer<typeof notifyChannelIdSchema>;

/** Each channel with its name on the page and its kind in the rules heatmap ("message": chat). */
export const NOTIFY_CHANNELS: ReadonlyArray<{
  id: NotifyChannelId;
  label: string;
  kind: "chat" | "email";
}> = [
  { id: "slack", label: "Slack", kind: "chat" },
  { id: "teams", label: "Microsoft Teams", kind: "chat" },
  { id: "email", label: "Email", kind: "email" },
];

/** The key of the switches in `system_settings`. */
export const NOTIFY_CHANNELS_SETTING = "notify_channels";

export type NotifyChannelSwitches = Record<NotifyChannelId, boolean>;

/**
 * The switches from the stored value. A channel with no boolean in it is on. A value that is not an
 * object (no row yet) gives every channel on.
 */
export function notifyChannelSwitches(stored: unknown): NotifyChannelSwitches {
  const value = z.record(z.string(), z.unknown()).safeParse(stored);
  const raw = value.success ? value.data : {};
  return Object.fromEntries(
    NOTIFY_CHANNEL_IDS.map((id) => [id, raw[id] !== false]),
  ) as NotifyChannelSwitches;
}

/** Answer of GET and PATCH /api/settings/notifications: every channel, in the order of the page. */
export const notifyChannelSettingsSchema = z.object({
  channels: z.array(
    z.object({ id: notifyChannelIdSchema, label: z.string(), enabled: z.boolean() }),
  ),
});
export type NotifyChannelSettings = z.infer<typeof notifyChannelSettingsSchema>;

/** Body of PATCH /api/settings/notifications: one switch. */
export const notifyChannelUpdateSchema = z
  .object({ channel: notifyChannelIdSchema, enabled: z.boolean() })
  .strict();
export type NotifyChannelUpdate = z.infer<typeof notifyChannelUpdateSchema>;
