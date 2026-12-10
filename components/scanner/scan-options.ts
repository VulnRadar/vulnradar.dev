import { pluralize } from "@/lib/ui/plural";

/**
 * Which scan-form options sit away from their defaults.
 *
 * The form folds screenshot, ports, privacy, the check families, the active
 * probes and the sign-in section behind one Options button. That button says
 * how many of them were changed, and each change is also drawn as a chip under
 * the field that can be removed on its own, so nobody has to open the panel to
 * find out why a scan is about to cost browser minutes or skip a family.
 *
 * Kept as a pure function so the count and the chip list cannot disagree: both
 * are read off the one list this returns.
 */
export type ChangedOptionId =
  "privacy" | "screenshot" | "ports" | "families" | "probes" | "signin";

export interface ChangedOption {
  id: ChangedOptionId;
  label: string;
}

export interface ScanOptionsState {
  /** What the privacy switch shows, or null while the account default is unknown. */
  keepPrivate: boolean | null;
  /** The account's own default, or undefined while it is unknown. */
  defaultPrivate: boolean | undefined;
  /** True when the switch reads as on only because a login is attached. */
  forcedByLogin: boolean;
  screenshot: boolean;
  ports: boolean;
  enabledFamilies: number;
  totalFamilies: number;
  activeProbes: number;
  signedIn: boolean;
}

/**
 * English wording for the new Options control. These strings are not in the
 * message files yet (lib/i18n/messages belongs to the shell cluster in this
 * wave), so they live together here until the integrator moves them into the
 * scanForm namespace in all six locales. Nothing else in the form is
 * hard-coded: every older string still comes from t().
 */
export const OPTIONS_COPY = {
  button: "Options",
  changed: (count: number) => `Options (${count} changed)`,
  title: "Scan options",
  done: "Done",
  chipsLabel: "Options changed from the defaults",
  reset: (label: string) => `Reset ${label}`,
  private: "Private",
  public: "Public",
  screenshot: "Screenshot",
  ports: "Ports",
  families: (enabled: number, total: number) =>
    `${enabled} of ${total} families`,
  probes: (count: number) => pluralize(count, "active probe"),
  signedIn: "Signed in first",
  familiesBlurb: "Turn a family off to skip its checks.",
  familiesOf: (enabled: number, total: number) => `${enabled} of ${total}`,
  probesOf: (enabled: number, total: number) => `${enabled} of ${total}`,
} as const;

export function changedOptions(state: ScanOptionsState): ChangedOption[] {
  const out: ChangedOption[] = [];
  // A login forces the switch on whatever the account says, so that case is a
  // consequence of signing in, not a choice, and the panel already explains it.
  if (
    !state.forcedByLogin &&
    state.keepPrivate !== null &&
    state.defaultPrivate !== undefined &&
    state.keepPrivate !== state.defaultPrivate
  ) {
    out.push({
      id: "privacy",
      label: state.keepPrivate ? OPTIONS_COPY.private : OPTIONS_COPY.public,
    });
  }
  if (state.screenshot) {
    out.push({ id: "screenshot", label: OPTIONS_COPY.screenshot });
  }
  if (state.ports) out.push({ id: "ports", label: OPTIONS_COPY.ports });
  if (state.enabledFamilies !== state.totalFamilies) {
    out.push({
      id: "families",
      label: OPTIONS_COPY.families(state.enabledFamilies, state.totalFamilies),
    });
  }
  if (state.activeProbes > 0) {
    out.push({ id: "probes", label: OPTIONS_COPY.probes(state.activeProbes) });
  }
  if (state.signedIn) {
    out.push({ id: "signin", label: OPTIONS_COPY.signedIn });
  }
  return out;
}
