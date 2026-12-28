// The notifications the phone schedules for itself: no server sends them.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Notifier } from "./plan.ts";

const CHANNEL = "reminders";

export const phoneNotifier: Notifier = {
  async allow() {
    // Android asks the person only once there is a channel.
    if (Platform.OS === "android")
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "Recordatorios",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    if ((await Notifications.getPermissionsAsync()).granted) return true;
    return (await Notifications.requestPermissionsAsync()).granted;
  },
  async allowed() {
    return (await Notifications.getPermissionsAsync()).granted;
  },
  async waiting() {
    const requests = await Notifications.getAllScheduledNotificationsAsync();
    return requests.map(({ identifier }) => identifier);
  },
  async schedule({ id, at, title, body }) {
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, body },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        channelId: CHANNEL,
      },
    });
  },
  cancel: (id) => Notifications.cancelScheduledNotificationAsync(id),
  async clear() {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await Notifications.dismissAllNotificationsAsync();
  },
};
