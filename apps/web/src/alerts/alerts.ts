// The inbox of alerts: what there is to act on today. The API works it out when
// asked, so a return, a maintenance or a closed order takes its alert away. The
// app shows the same, so how it is read and worded is in the shared package.
export {
  alertCount,
  alertSections,
  alertText,
  readAlerts,
  type StandingAlert,
} from "@fireguard/shared";
