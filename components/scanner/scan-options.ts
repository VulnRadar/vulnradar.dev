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

/** The `scanForm` translator, narrowed to the messages the chips read. */
export type OptionsTranslator = (
  key:
    | "optPrivate"
    | "optPublic"
    | "optScreenshot"
    | "optPorts"
    | "optFamilies"
    | "optProbes"
    | "optSignedIn",
  values?: { enabled?: number; total?: number; count?: number },
) => string;

export function changedOptions(
  state: ScanOptionsState,
  t: OptionsTranslator,
): ChangedOption[] {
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
      label: state.keepPrivate ? t("optPrivate") : t("optPublic"),
    });
  }
  if (state.screenshot) {
    out.push({ id: "screenshot", label: t("optScreenshot") });
  }
  if (state.ports) out.push({ id: "ports", label: t("optPorts") });
  if (state.enabledFamilies !== state.totalFamilies) {
    out.push({
      id: "families",
      label: t("optFamilies", {
        enabled: state.enabledFamilies,
        total: state.totalFamilies,
      }),
    });
  }
  if (state.activeProbes > 0) {
    out.push({
      id: "probes",
      label: t("optProbes", { count: state.activeProbes }),
    });
  }
  if (state.signedIn) {
    out.push({ id: "signin", label: t("optSignedIn") });
  }
  return out;
}
