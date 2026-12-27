// The warnings of an organization, grouped and worded as on the web.
import {
  alertCount,
  alertSections,
  alertText,
  readAlerts,
} from "@fireguard/shared";
import { assertIds } from "../asset/sheet.ts";
import type { Ask } from "../session/session.ts";

export interface Notice {
  /** Tells one warning from another. */
  key: string;
  assetId: string;
  asset: string;
  /** The maintenance plan, for a maintenance warning. */
  plan: string | null;
  said: string;
}

export interface NoticeSection {
  title: string;
  count: string;
  notices: Notice[];
}

export async function loadNotices(
  ask: Ask,
  organizationId: string | undefined,
): Promise<NoticeSection[]> {
  assertIds(organizationId);
  const alerts = await ask(
    `/organizations/${organizationId}/alerts`,
    readAlerts,
  );
  return alertSections(alerts).map(({ title, items }) => ({
    title,
    count: alertCount(items.length),
    notices: items.map((alert) => ({
      key: `${alert.kind}-${alert.subjectId}-${alert.assetId}`,
      assetId: alert.assetId,
      asset: `${alert.assetCode} — ${alert.assetName}`,
      plan: alert.planName,
      said: `${alertText(alert)}.`,
    })),
  }));
}
