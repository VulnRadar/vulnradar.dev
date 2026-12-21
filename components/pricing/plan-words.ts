type Translate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/**
 * How often a plan's monitored sites are checked, from the shortest interval
 * its limits allow (PlanLimits.scheduleMinIntervalHours). The words are the
 * `pricing` messages, so the cards, the table and the upgrade modal say the
 * same thing in every language.
 */
export function cadenceLabel(minIntervalHours: number, t: Translate): string {
  if (minIntervalHours >= 168) return t("cadenceWeekly");
  if (minIntervalHours >= 24) return t("cadenceDaily");
  if (minIntervalHours <= 1) return t("cadenceHourly");
  return t("cadenceEvery", { hours: minIntervalHours });
}

/**
 * A history window in the unit people think in: 183 days is "6 months", 730 is
 * "2 years". -1 is how a deployment says "never delete" and is kept for it,
 * though no shipped plan uses it.
 */
export function historyLabel(days: number, t: Translate): string {
  if (days === -1) return t("unlimited");
  if (days >= 365) return t("historyYears", { count: Math.round(days / 365) });
  return t("historyMonths", { count: Math.max(1, Math.round(days / 30.4)) });
}
