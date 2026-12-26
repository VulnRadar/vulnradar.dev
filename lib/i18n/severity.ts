import type { SeverityName } from "@/lib/config/client-constants";

/**
 * Which `severity` message holds the word for each severity.
 *
 * The word a reader sees is translated; the value stored in a scan and sent
 * over the API ("high") is not (lib/i18n/README.md). SEVERITY_LABELS in
 * lib/config/client-constants.ts is the English side of the same table and is
 * what an untranslated surface still prints.
 *
 * Written out rather than built as `severity${Capitalised}`, so a search for
 * "severityHigh" finds its user and tests/lib/i18n/key-parity.test.ts can see
 * the key is in use. The Record type makes a sixth severity a compile error
 * here instead of a missing label there.
 */
export const SEVERITY_LABEL_KEYS = {
  critical: "severityCritical",
  high: "severityHigh",
  medium: "severityMedium",
  low: "severityLow",
  info: "severityInfo",
} as const satisfies Record<SeverityName, string>;

export type SeverityLabelKey =
  (typeof SEVERITY_LABEL_KEYS)[keyof typeof SEVERITY_LABEL_KEYS];

/** A translator scoped to the `severity` namespace. */
export type SeverityTranslator = (key: SeverityLabelKey) => string;

const SEVERITY_WORD_KEYS = {
  critical: "severityWordCritical",
  high: "severityWordHigh",
  medium: "severityWordMedium",
  low: "severityWordLow",
  info: "severityWordInfo",
} as const satisfies Record<SeverityName, string>;

/**
 * The severity as the word after a number: "3 medias", not "3 media". The
 * label above is a heading and stays singular; this one agrees with the count.
 */
export function severityCounter(
  t: (
    key: (typeof SEVERITY_WORD_KEYS)[SeverityName],
    values: { count: number },
  ) => string,
): (severity: SeverityName, count: number) => string {
  return (severity, count) =>
    Object.hasOwn(SEVERITY_WORD_KEYS, severity)
      ? t(SEVERITY_WORD_KEYS[severity], { count })
      : String(severity);
}

/**
 * The function that turns a severity into its word, for a translator already
 * scoped to `severity`. The hook, the server component and the email sender
 * each get that translator their own way and share this.
 *
 * A value outside the five (a row from an older engine) is printed as it is,
 * not as a dotted key. The own-property check is what makes that hold for
 * every string: a plain lookup finds `constructor` and `toString` on the
 * table's prototype and hands the translator a function.
 */
export function severityLabeller(
  t: SeverityTranslator,
): (severity: SeverityName) => string {
  return (severity) => {
    const key = Object.hasOwn(SEVERITY_LABEL_KEYS, severity)
      ? SEVERITY_LABEL_KEYS[severity]
      : undefined;
    return key ? t(key) : String(severity);
  };
}
