"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useApiErrorMessage } from "./use-api-error-message";
import {
  Loader2,
  Search,
  ListChecks,
  X,
  FileJson,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import { cn } from "@/lib/ui/utils";
import { useIsomorphicLayoutEffect } from "@/lib/ui/use-isomorphic-layout-effect";
import { toggles } from "@/lib/ui/animations";
import { tourAnchor } from "@/lib/tour/anchors";
import type { Category, ScanStatus } from "@/lib/scanner/types";
import {
  CHECK_FAMILIES,
  autoDisableFamilies,
  buildScanSelection,
  isProbeOnlyTarget,
  looksLikeDomain,
  looksLikeIp,
} from "@/components/scanner/scan-target";
import {
  parseActiveProbeIds,
  type ActiveProbeId,
} from "@/lib/scanner/active-probe-catalog";
import {
  getQueryParam,
  setQueryParams,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import { buildScanFormQuery } from "@/components/scanner/scan-form-query";
import {
  TARGET_TYPES,
  isTargetType,
  type TargetType,
} from "@/components/scanner/target-type";
import { useTargetTypeName } from "@/components/scanner/use-target-type-name";
import { parsePrefillUrl } from "@/components/scanner/scan-form-prefill";
import {
  InlineAuthForm,
  type InlineAuthFormHandle,
  type InlineAuthValue,
} from "@/components/scanner/inline-auth-form";
import {
  changedOptions,
  type ChangedOptionId,
} from "@/components/scanner/scan-options";
import { ScanOptionsPanel } from "@/components/scanner/scan-options-panel";
import {
  PHONE_QUERY,
  useMediaQuery,
} from "@/components/shared/use-media-query";
import {
  API,
  BULK_SCAN_CLIENT_URL_LIMIT,
  SCAN_AUTH,
} from "@/lib/config/client-constants";
import { classifyScanTarget } from "@/lib/scanner/scan-target-classify";
import { scanFormPrivacy } from "@/lib/scanner/scan-form-privacy";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { resolveScanMode } from "@/lib/config/feature-surfaces";
import { useVerifiedDomains } from "@/lib/hooks/use-verified-domains";
import { hostFromScanTarget } from "@/lib/domains/covering";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InlineAlert } from "@/components/shared/inline-alert";
export type ScanMode = "quick" | "deep" | "bulk";
export type { InlineAuthValue };

export interface ScanFormPayload {
  /** As typed, minus any scheme the scanner does not speak. An explicit
   *  http:// or https:// is kept: it decides which one the scan uses. */
  url: string;
  mode: ScanMode;
  /** Selected check-family category ids plus any `active-probes:<id>` probe
   *  selectors (see lib/scanner/active-probe-catalog.ts). String-typed rather
   *  than `Category[]` because the probe selectors are not categories. */
  scanners?: string[];
  /** Ephemeral login material for this one scan, present only when the
   *  "Sign in first" section is open and filled in. See
   *  components/scanner/inline-auth-form.tsx. */
  auth?: InlineAuthValue;
  /** From the "Keep this scan private" toggle below. A real submit through
   *  this form always sets this (the toggle's current value, itself seeded
   *  from the account default) -- it's optional here only so a caller that
   *  re-triggers a scan without going through the form (resuming a
   *  ?scan=id URL, "scan this subdomain") can omit it and let the API's
   *  own account-default fallback decide. See lib/scanner/scan-privacy.ts. */
  isPublic?: boolean;
  /** From the "Capture page screenshot" toggle. Opt-in and off by default:
   *  a screenshot spins up a real, metered BrowserBase session, so it is
   *  only ever sent when the user turned it on. Single-target scans only
   *  (quick/deep) -- bulk runs never request one. */
  captureScreenshot?: boolean;
  /** From the "Scan common ports" toggle. Opt-in and off by default: a port
   *  sweep turns the server into a scan source, so the API holds it to the
   *  same verified-domain-ownership gate as active probing. Single-target
   *  scans only (quick/deep). */
  portScan?: boolean;
  /** From the "Target type" choice. Only present when the person picked a
   *  type: Auto-detect (the default) sends nothing, so the scanner classifies
   *  the target itself. Quick and deep scans only; a bulk run never has one. */
  targetType?: TargetType;
}

interface ScanFormProps {
  onScan: (payload: ScanFormPayload) => void;
  /** A target to put in the box when the form mounts, from a /dashboard?scan=
   *  link. Only fills it in: the person still presses Scan. */
  initialUrl?: string;
  /** `isPublic` is omitted while the account's privacy default is still
   *  loading, so the server applies it instead of the client guessing. */
  onBulkScan?: (urls: string[], isPublic?: boolean) => void;
  bulkStatus?: "idle" | "scanning" | "done";
  bulkProgress?: { current: number; total: number };
  status: ScanStatus;
  /** Account-level "scans are private by default" setting (Profile ->
   *  Privacy, see components/profile/tabs/profile-privacy-tab.tsx). Seeds
   *  the toggle below; once someone clicks it by hand, a later change to
   *  this prop (e.g. auth finishing its fetch after this form already
   *  mounted) stops overwriting their choice.
   *
   *  `undefined` means the account default has not been read yet, and is NOT
   *  the same as `false`. The toggle reads as unknown until it resolves. */
  defaultPrivate?: boolean;
}

/**
 * Absolute fallback cap on a bulk run, used only until the caller's real
 * plan limit (me.bulkScanUrls) has loaded, or for a plan with no cap at
 * all (billing disabled). Deliberately independent of the server-enforced
 * MAX_URLS_BULK setting because this form fans out one request per URL
 * instead of hitting the batch endpoint.
 */
const BULK_URL_FALLBACK_LIMIT = BULK_SCAN_CLIENT_URL_LIMIT;
/** Sane ceiling for an "unlimited" (-1) plan -- this form still fans out
 *  one sequential request per URL, so an actually-unbounded paste would
 *  let a single submission run for a very long time and hang the tab. */
const BULK_URL_UNLIMITED_CEILING = 500;

/** Example hosts a reader replaces: the same in every language, like the
 *  documentation domain, so not a message. */
const BULK_PLACEHOLDER = [
  "https://example.com",
  "https://another-site.com",
  "https://third-site.com",
].join("\n");

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** Ceiling on a spec file the bulk tab will parse in the browser. An OpenAPI
 *  or Postman document is text and lands far under this; anything bigger is
 *  not a spec, and JSON.parse on it would lock the tab up. */
const SPEC_MAX_BYTES = 5 * 1024 * 1024;

function parseModeFromQuery(raw: string | null): ScanMode {
  if (raw === "deep" || raw === "bulk") return raw;
  return "quick";
}

export function ScanForm({
  onScan,
  onBulkScan,
  bulkStatus = "idle",
  bulkProgress,
  status,
  defaultPrivate,
  initialUrl,
}: ScanFormProps) {
  const { me, isLoading: authLoading } = useAuth();
  // The caller's real, admin-configurable bulk-scan cap (see
  // app/api/internal/auth/me/route.ts), not a flat constant -- this is exactly
  // the number the pricing page advertises per plan (5/10/25/100), so it
  // must be the one the UI actually enforces.
  // Whether that real cap has actually arrived. The fallback below is a safe
  // number to VALIDATE against, but it is the wrong number to PRINT: the plans
  // are 5/10/25/100 and the fallback is 10, so a free account was told 10 (and
  // then had an 8-URL paste rejected) while an elite account was told 10
  // instead of 100. Nothing is stated as the cap until it is known.
  const bulkLimitKnown = me?.bulkScanUrls !== undefined;
  const bulkUrlLimit = !bulkLimitKnown
    ? BULK_URL_FALLBACK_LIMIT
    : me.bulkScanUrls === -1
      ? BULK_URL_UNLIMITED_CEILING
      : me.bulkScanUrls;
  const t = useTranslations("scan");
  const tf = useTranslations("scanForm");
  const apiErrorText = useApiErrorMessage();
  // ?scan= (initialUrl) wins; otherwise ?url=, which the demo's sign-up link
  // carries. Read after mount like the params below, so hydration matches.
  const [url, setUrl] = useQuerySeededState<string>(
    () => initialUrl ?? parsePrefillUrl(getQueryParam("url")) ?? "",
    initialUrl ?? "",
  );
  const submitRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // A target handed over by link puts the next action under the cursor
    // instead of starting it.
    if (!initialUrl && parsePrefillUrl(getQueryParam("url"))) {
      submitRef.current?.focus();
    }
  }, [initialUrl]);
  const [error, setError] = useState("");
  // Set when the entered URL isn't a useful target (a search engine / results
  // page). We don't block -- the user can scan anyway -- we just warn first.
  const [targetWarning, setTargetWarning] = useState<string | null>(null);
  // Seeded after the first render, not during it. These three read the query
  // string, which does not exist on the server, so a useState initializer made
  // the server render one console and the client's first render another. React
  // answers that by regenerating the tree, which replays the route skeleton
  // over the page: /dashboard?mode=quick got it, plain /dashboard did not.
  const [rawMode, setMode] = useQuerySeededState<ScanMode>(
    () => parseModeFromQuery(getQueryParam("mode")),
    parseModeFromQuery(null),
  );
  // POST /api/v4/scan/bulk refuses every request when FEATURE_BULK_SCANS is
  // off, so the Bulk tab was a mode you could select, paste a hundred URLs
  // into, and only then be told about. The flag stands in at its compiled
  // build-time default until the live config lands, which is the value the
  // deployment was built with, so the mode strip does not reflow after paint.
  // ?mode=bulk on a deployment without it falls back to Quick rather than
  // selecting a tab that is not in the strip.
  const clientConfig = useClientConfig();
  const featureBulkScans = clientConfig.featureBulkScans;
  const mode: ScanMode = resolveScanMode(rawMode, clientConfig, "quick");
  const [enabledFamilies, setEnabledFamilies] = useQuerySeededState<
    Set<Category>
  >(
    () =>
      new Set(
        CHECK_FAMILIES.map((f) => f.id).filter(
          (id) => getQueryParam(`family_${id}`) !== "0",
        ),
      ),
    // Every family on: what the URL means is "all of these minus the ones
    // switched off", so with no params the fallback already is the answer.
    new Set(CHECK_FAMILIES.map((f) => f.id)),
  );
  // Which of the active probes are selected. Opt-in and off by default,
  // so the seed is empty unless the URL names some.
  const [selectedActiveProbes, setSelectedActiveProbes] = useQuerySeededState<
    Set<ActiveProbeId>
  >(
    () => new Set(parseActiveProbeIds(getQueryParam("active_probes"))),
    new Set(),
  );
  // The Options panel: inline under the form from sm up, a bottom sheet on a
  // phone. One flag drives whichever one this screen shows.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [bulkUrls, setBulkUrls] = useState("");
  const [bulkError, setBulkError] = useState("");
  // POST /api/internal/scan/import-spec turns an OpenAPI 3, Swagger 2, or Postman
  // document into a list of scan targets. It shipped with no caller at all, so
  // the only way to reach it was curl (AUDIT-011#drift-21). The bulk tab is
  // where its output belongs: it produces exactly the one-URL-per-line list
  // this textarea takes.
  const [specImporting, setSpecImporting] = useState(false);
  const [specNote, setSpecNote] = useState("");
  const specInputRef = useRef<HTMLInputElement>(null);
  const [authValue, setAuthValue] = useState<InlineAuthValue | null>(null);
  /**
   * A single-page scan with a login goes to a different endpoint, and that
   * endpoint's schema does not take a screenshot or a port sweep.
   *
   * app/dashboard/scan-request.ts already knows this and correctly omits both
   * from that payload. What it could not do is tell the person looking at the
   * form: the two switches rendered exactly as usual, flipped on, wrote
   * themselves into the shareable URL, and were then dropped in silence. The
   * port one was worse than useless, because it also sent people off to
   * verify a domain for a sweep that was never going to run. A metered
   * feature that appears to be on and is not is the kind of thing a user
   * discovers by checking their bill.
   */
  const authScanDropsExtras = !!authValue && mode !== "deep";
  const authFormRef = useRef<InlineAuthFormHandle>(null);

  // "Keep this scan private" -- seeded from the account default, but once
  // someone actually clicks it, their choice sticks even if `defaultPrivate`
  // changes underneath (e.g. auth finishes loading a beat after mount).
  //
  // null means "we have not read the account default yet", and it is a real
  // third state, not a stand-in for false. This used to be `useState(!!default
  // Private)`: AuthProvider has no fallbackData, so `me` is null on the first
  // client render and `!!undefined` is false, which painted the switch OFF and
  // asserted "Findings go to the public host page when this finishes" to a
  // user whose account says the opposite. Submitting inside that window sent
  // isPublic: true and genuinely published the scan. While the value is
  // unknown the request now omits isPublic entirely, which is exactly what the
  // server wants: resolveScanIsPublic (lib/scanner/scan-privacy.ts) falls back
  // to users.scans_private_by_default when the field is absent.
  const [privacyChoice, setPrivacyChoice] = useState<boolean | null>(null);
  const keepPrivate =
    privacyChoice ?? (defaultPrivate === undefined ? null : defaultPrivate);
  // Known once the account default has arrived OR the user has chosen for
  // themselves. Only the first of those is worth waiting on, so the control is
  // disabled only while auth is genuinely in flight: if /auth/me fails outright
  // the switch still works, and an untouched null keeps omitting isPublic so
  // the server applies the account setting either way.
  const privacyKnown = keepPrivate !== null;
  const privacyPending = authLoading && !privacyKnown;
  const privacy = scanFormPrivacy({
    hasLogin: !!authValue,
    chosen: privacyChoice !== null,
    keepPrivate,
  });

  // "Capture page screenshot" -- opt-in, off by default. A screenshot spins
  // up a real, metered live-browser session, so it is never on unless the
  // user turns it on. Seeded from the URL so a shared ?screenshot=1 link
  // pre-selects it.
  const [captureScreenshot, setCaptureScreenshot] = useQuerySeededState(
    () => getQueryParam("screenshot") === "1",
    false,
  );

  // "Scan common ports" -- opt-in, off by default. A port sweep makes the
  // server a scan source against the target, so the API requires a verified
  // domain (the same gate active probing uses). Seeded from the URL so a
  // shared ?port_scan=1 link pre-selects it.
  const [portScan, setPortScan] = useQuerySeededState(
    () => getQueryParam("port_scan") === "1",
    false,
  );

  // "Target type": null is Auto-detect. Seeded from ?type= so "Scan again as
  // <type>" on a result lands here with the type already picked. Not mirrored
  // back into the URL like the options above: it is a one-off hand-over.
  const [targetType, setTargetType] = useQuerySeededState<TargetType | null>(
    () => {
      const raw = getQueryParam("type");
      return isTargetType(raw) ? raw : null;
    },
    null,
  );
  const typeName = useTargetTypeName();

  // Whether the target typed above is covered by a domain this account has
  // verified. A hint, not a gate: the API re-checks against the database and
  // that is what actually refuses the work. It exists because the refusal
  // rejects the WHOLE scan, not just the sweep. Ticking this against an
  // unverified domain did not get you a scan without ports, it got you no scan
  // at all, and only after you had chosen your options and pressed the button.
  // The same sweep offered from a finished result says so before you press
  // anything and costs you nothing when refused.
  const verified = useVerifiedDomains(!!me?.userId);
  const portScanHost = hostFromScanTarget(url);
  const portScanAllowed = verified.covers(portScanHost);
  // Only claim the target is NOT covered once there is something to be sure
  // about: a domain list that has arrived, and a host to test it against.
  const portScanBlocked =
    (!!me?.userId && verified.loaded && !!portScanHost && !portScanAllowed) ||
    // A single-page scan that signs in first goes to an endpoint whose schema
    // has no port sweep, so the switch was not just inert there: it also sent
    // people off to verify a domain for a sweep that could never run.
    authScanDropsExtras;

  // Turning the switch on and then editing the URL to an unverified host would
  // otherwise leave it armed, and the submit would be refused for a reason the
  // form had already worked out. Drop it instead of failing the scan.
  useEffect(() => {
    if (portScan && portScanBlocked) setPortScan(false);
  }, [portScan, portScanBlocked, setPortScan]);

  // The five values above render their server-safe default first and take
  // their real value from the URL in a layout effect, so hydration matches
  // (see useQuerySeededState). The mirror further down writes this form's
  // state back into the URL, and on the first pass it would therefore write
  // the defaults over the very params that were about to be read: landing on
  // ?mode=deep would briefly rewrite the URL to ?mode=quick before the seed
  // corrected it. Nothing is lost, because the seed reads first, but the
  // write is wrong while it stands and it fires the location bridge. This
  // marker holds the mirror until the seeds have landed.
  const seededRef = useRef(false);
  useIsomorphicLayoutEffect(() => {
    seededRef.current = true;
  }, []);

  const isScanning = status === "scanning";
  const isBulk = mode === "bulk";
  const isBulkScanning = bulkStatus === "scanning";

  useEffect(() => {
    // Authenticated scanning is single-URL only (see
    // app/api/v4/scan/authenticated/route.ts), so it has no business
    // living on past a switch to bulk mode. Collapsing wipes every field,
    // not just the parent's copy of the built payload.
    if (mode === "bulk") authFormRef.current?.reset();
  }, [mode]);

  const autoDisabled = useMemo(() => autoDisableFamilies(url), [url]);
  const probeOnly = useMemo(() => isProbeOnlyTarget(url), [url]);
  const effectiveFamilies = useMemo(
    () =>
      CHECK_FAMILIES.filter(
        (f) => enabledFamilies.has(f.id) && !autoDisabled.has(f.id),
      ).length,
    [enabledFamilies, autoDisabled],
  );
  const totalFamilies = CHECK_FAMILIES.length;
  const activeProbeCount = selectedActiveProbes.size;

  useEffect(() => {
    // scanner: always set ?mode=... so the URL reflects the current
    // scan mode. Previously we omitted the param when mode === "quick"
    // (the default), but the user wants the URL to be self-describing:
    // even the default state should be explicit in the URL.
    //
    // replace, not push: this is an effect mirroring form state into the
    // URL, so every toggle of a check family, the screenshot switch or the
    // port-scan switch used to add its own history entry. Configuring a
    // deep scan could leave a dozen entries behind, and the back button then
    // walked back through them one checkbox at a time instead of leaving the
    // page. Toggling a setting is not a navigation.
    if (!seededRef.current) return;
    setQueryParams(
      buildScanFormQuery({
        mode,
        familyIds: CHECK_FAMILIES.map((f) => f.id),
        enabledFamilies,
        selectedActiveProbes,
        captureScreenshot,
        portScan,
      }),
      { replace: true },
    );
  }, [
    mode,
    enabledFamilies,
    selectedActiveProbes,
    captureScreenshot,
    portScan,
  ]);

  function toggleFamily(id: Category) {
    setEnabledFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleActiveProbe(id: ActiveProbeId) {
    setSelectedActiveProbes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function enableAllFamilies() {
    setEnabledFamilies(new Set(CHECK_FAMILIES.map((f) => f.id)));
  }

  function resetAllFamilies() {
    setEnabledFamilies(new Set());
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!looksLikeDomain(url) && !looksLikeIp(url)) {
      setError(tf("errInvalidTarget"));
      return;
    }
    // Warn (but don't block) before scanning a non-target like a search engine
    // results page. "Scan anyway" in the warning banner calls dispatchScan()
    // directly, so reaching here with a warning already showing still proceeds.
    const classification = classifyScanTarget(url);
    if (!classification.scannable && targetWarning === null) {
      setTargetWarning(
        classification.category === "search-results"
          ? tf("warnSearchResults")
          : tf("warnSearchEngine"),
      );
      return;
    }
    dispatchScan();
  }

  function dispatchScan() {
    setTargetWarning(null);
    const { url: target, scanners } = buildScanSelection({
      rawUrl: url,
      enabledFamilies,
      selectedActiveProbes,
    });
    onScan({
      url: target,
      mode,
      scanners,
      auth: authValue ?? undefined,
      // Omitted while the account default is still unknown, so the server
      // resolves it rather than the client guessing "public".
      isPublic: privacy.isPublic,
      captureScreenshot,
      portScan,
      ...(targetType && !authScanDropsExtras ? { targetType } : {}),
    });
    // The one request this login material was for has just been built and
    // handed off above. Wipe it immediately: nothing here survives a
    // submit, successful or not.
    authFormRef.current?.reset();
  }

  function handleBulkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBulkError("");
    const lines = bulkUrls
      .split("\n")
      .map((u) => u.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setBulkError(tf("bulkErrNone"));
      return;
    }
    if (lines.length > bulkUrlLimit) {
      setBulkError(
        tf("bulkErrTooMany", { count: lines.length, limit: bulkUrlLimit }),
      );
      return;
    }
    const invalid = lines.filter(
      (u) => !u.match(/^https?:\/\//i) || !looksLikeDomain(u),
    );
    if (invalid.length > 0) {
      setBulkError(
        tf(invalid.length > 2 ? "bulkErrFormatMore" : "bulkErrFormat", {
          examples: invalid.slice(0, 2).join(", "),
        }),
      );
      return;
    }
    onBulkScan?.(lines, privacyKnown ? !keepPrivate : undefined);
  }

  /**
   * Read a spec file the user picked, hand the parsed document to
   * /api/internal/scan/import-spec, and merge the URLs it finds into the bulk list.
   *
   * The document is parsed here and POSTed as JSON rather than sending a URL
   * for the server to fetch: that is the route's own reason for taking the
   * document directly, and it keeps spec import off the SSRF surface.
   */
  async function handleSpecFile(file: File) {
    setBulkError("");
    setSpecNote("");
    // A spec is a text document; anything this size is not one, and parsing it
    // would just freeze the tab.
    if (file.size > SPEC_MAX_BYTES) {
      setBulkError(tf("specTooLarge"));
      return;
    }
    setSpecImporting(true);
    try {
      let spec: unknown;
      try {
        spec = JSON.parse(await file.text());
      } catch {
        setBulkError(tf("specNotJson"));
        return;
      }
      const res = await fetch(API.SCAN_IMPORT_SPEC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spec }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkError(apiErrorText(data, tf("specFailed")));
        return;
      }
      const targets: string[] = Array.isArray(data.targets) ? data.targets : [];
      if (targets.length === 0) {
        setBulkError(tf("specEmpty"));
        return;
      }
      // Merged, not replaced: someone importing a second spec, or adding one
      // to URLs they already typed, should not silently lose the first set.
      const existing = bulkUrls
        .split("\n")
        .map((u) => u.trim())
        .filter(Boolean);
      const merged = Array.from(new Set([...existing, ...targets]));
      setBulkUrls(merged.join("\n"));
      const added = merged.length - existing.length;
      setSpecNote(
        added === 0
          ? tf("specAllListed", { format: data.format })
          : tf("specAdded", { added, format: data.format }),
      );
      if (merged.length > bulkUrlLimit) {
        setBulkError(
          tf("specTooMany", { count: merged.length, limit: bulkUrlLimit }),
        );
      }
    } catch {
      setBulkError(tf("specNetwork"));
    } finally {
      setSpecImporting(false);
      // Clear the input so picking the SAME file again still fires a change.
      if (specInputRef.current) specInputRef.current.value = "";
    }
  }

  const trimmedUrl = url.trim();
  const isHttpScheme = /^http:\/\//i.test(trimmedUrl);
  const bulkCount = bulkUrls.split("\n").filter((u) => u.trim()).length;

  const privacyHint = privacy.forcedByLogin
    ? tf("privacyLogin")
    : privacyPending
      ? tf("privacyPending")
      : privacy.keepPrivate === null
        ? tf("privacyDefault")
        : privacy.keepPrivate
          ? tf("privacyPrivate")
          : t("keepPrivateHint");

  const modeHint =
    mode === "quick"
      ? t("modeQuickHint")
      : mode === "deep"
        ? t("modeDeepHint")
        : bulkLimitKnown
          ? tf("bulkHintLimit", { limit: bulkUrlLimit })
          : tf("bulkHintNoLimit");

  let targetNote: string | null = null;
  if (probeOnly) {
    targetNote = tf("noteIp");
  } else if (isHttpScheme) {
    targetNote = tf("noteHttp");
  } else if (trimmedUrl && looksLikeDomain(trimmedUrl)) {
    targetNote =
      activeProbeCount > 0
        ? tf("noteFamiliesProbes", {
            enabled: effectiveFamilies,
            total: totalFamilies,
            probes: activeProbeCount,
          })
        : tf("noteFamilies", {
            enabled: effectiveFamilies,
            total: totalFamilies,
          });
  }

  // A bulk run takes the privacy choice and nothing else (no screenshot, no
  // port sweep, no family list, no login), so only that one can be "changed"
  // while Bulk is selected.
  const optionState = {
    keepPrivate: privacy.keepPrivate,
    defaultPrivate,
    forcedByLogin: privacy.forcedByLogin,
    screenshot: !isBulk && captureScreenshot && !authScanDropsExtras,
    ports: !isBulk && portScan && !portScanBlocked,
    enabledFamilies: isBulk ? totalFamilies : enabledFamilies.size,
    totalFamilies,
    activeProbes: isBulk ? 0 : activeProbeCount,
    signedIn: !isBulk && !!authValue,
  };
  const changed = changedOptions(optionState, tf);
  const resetOption = (id: ChangedOptionId) => {
    if (id === "privacy") setPrivacyChoice(null);
    else if (id === "screenshot") setCaptureScreenshot(false);
    else if (id === "ports") setPortScan(false);
    else if (id === "families") enableAllFamilies();
    else if (id === "probes") setSelectedActiveProbes(new Set());
    else authFormRef.current?.reset();
  };

  const optionsPanel = (
    <ScanOptionsPanel
      bulk={isBulk}
      disabled={isScanning || isBulkScanning}
      keepPrivate={privacy.keepPrivate ?? false}
      onKeepPrivate={setPrivacyChoice}
      privacyDisabled={privacyPending}
      privacyHint={privacyHint}
      screenshot={captureScreenshot}
      onScreenshot={setCaptureScreenshot}
      authDropsExtras={authScanDropsExtras}
      ports={portScan}
      onPorts={setPortScan}
      portsBlocked={portScanBlocked}
      portsHost={portScanHost}
      enabledFamilies={enabledFamilies}
      autoDisabledFamilies={autoDisabled}
      effectiveFamilies={effectiveFamilies}
      probeOnly={probeOnly}
      onToggleFamily={toggleFamily}
      onEnableAllFamilies={enableAllFamilies}
      onDisableAllFamilies={resetAllFamilies}
      selectedProbes={selectedActiveProbes}
      onToggleProbe={toggleActiveProbe}
    />
  );

  const bulkSubmit = (className: string) => (
    <Button
      type="submit"
      form="scan-form-bulk"
      size="lg"
      disabled={isBulkScanning || !bulkUrls.trim()}
      className={cn("h-11 gap-2 px-6", FOCUS_RING, className)}
    >
      {isBulkScanning ? (
        <>
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          {tf("bulkQueuingButton", {
            progress: bulkProgress
              ? `${bulkProgress.current}/${bulkProgress.total}`
              : "",
          })}
        </>
      ) : (
        <>
          <ListChecks aria-hidden className="h-4 w-4" />
          {tf("bulkStart")}
        </>
      )}
    </Button>
  );

  return (
    <div className="w-full">
      <div
        data-skeleton-section="scan-form"
        className="rounded-xl border border-border bg-card p-3 sm:p-4"
      >
        {/* Single-target form: the field and the one action, nothing else. */}
        <form
          id="scan-form-single"
          onSubmit={handleSubmit}
          className={cn(isBulk && "hidden")}
        >
          <label htmlFor="scan-url-input" className="sr-only">
            {t("urlLabel")}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="scan-url-input"
                {...tourAnchor("scanUrlInput")}
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={t("urlPlaceholder")}
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (error) setError("");
                  if (targetWarning) setTargetWarning(null);
                }}
                disabled={isScanning}
                className={cn(
                  "h-11 border-border bg-background pl-9 font-mono text-base sm:text-sm",
                  FOCUS_RING,
                )}
                aria-label={t("urlLabel")}
                aria-invalid={!!error}
                aria-describedby={error ? "url-error" : undefined}
              />
            </div>
            <Button
              ref={submitRef}
              type="submit"
              size="lg"
              disabled={isScanning}
              {...tourAnchor("scanSubmit")}
              className={cn("h-11 gap-2 px-6", FOCUS_RING)}
            >
              {isScanning ? (
                <>
                  <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                  <span className="max-w-[14rem] truncate">
                    {t("scanning", { host: portScanHost ?? "" })}
                  </span>
                </>
              ) : (
                t("submit")
              )}
            </Button>
          </div>
        </form>

        {!isBulk && targetWarning && (
          <div className="mt-3">
            <InlineAlert tone="warning">
              <p>{targetWarning}</p>
              <div className="mt-2 flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={dispatchScan}
                >
                  {tf("scanAnyway")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs"
                  onClick={() => setTargetWarning(null)}
                >
                  {tf("cancel")}
                </Button>
              </div>
            </InlineAlert>
          </div>
        )}

        {!isBulk && (error || targetNote) && (
          <div className="mt-2">
            {error ? (
              <p
                id="url-error"
                role="alert"
                className="flex items-center gap-1.5 text-xs text-destructive"
              >
                <X aria-hidden className="h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            ) : (
              <p className="text-xs leading-snug text-muted-foreground">
                {targetNote}
              </p>
            )}
          </div>
        )}

        {/* Not offered where it is not sent: the single-page scan that signs
            in first goes to an endpoint that takes no target type, the same
            gap authScanDropsExtras covers for the screenshot and ports. */}
        {!isBulk && !authScanDropsExtras && (
          <div data-target-type-choice className="mt-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <label
                htmlFor="scan-target-type"
                className="text-xs text-muted-foreground"
              >
                {tf("targetTypeLabel")}
              </label>
              <select
                id="scan-target-type"
                value={targetType ?? ""}
                disabled={isScanning}
                onChange={(e) =>
                  setTargetType(
                    isTargetType(e.target.value) ? e.target.value : null,
                  )
                }
                aria-describedby="scan-target-type-hint"
                className="h-11 min-w-[11rem] rounded-md border border-input bg-background px-2 text-base text-foreground sm:text-sm outline-hidden focus-visible:border-foreground/35 disabled:cursor-not-allowed disabled:opacity-50 sm:h-9"
              >
                <option value="">{tf("targetTypeAuto")}</option>
                {TARGET_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {typeName(type)}
                  </option>
                ))}
              </select>
            </div>
            <p
              id="scan-target-type-hint"
              className="mt-1 text-xs leading-snug text-muted-foreground"
            >
              {tf("targetTypeHint")}
            </p>
          </div>
        )}

        {/* Bulk form: the list, its status line, and on a phone its action. */}
        <form
          id="scan-form-bulk"
          onSubmit={handleBulkSubmit}
          className={cn(!isBulk && "hidden")}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <label
              htmlFor="bulk-urls-input"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <ListChecks aria-hidden className="h-3.5 w-3.5" />
              {tf("bulkLabel")}
            </label>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "font-mono text-xs tabular-nums",
                  bulkLimitKnown && bulkCount > bulkUrlLimit
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {/* The denominator is only shown once it is this account's
                    real cap. Printing the fallback here read as a plan
                    allowance and was wrong for every plan but core. */}
                {bulkLimitKnown ? `${bulkCount}/${bulkUrlLimit}` : bulkCount}
              </span>
              <input
                ref={specInputRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSpecFile(file);
                }}
              />
              <button
                type="button"
                onClick={() => specInputRef.current?.click()}
                disabled={isBulkScanning || specImporting}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-6",
                  FOCUS_RING,
                )}
              >
                <FileJson aria-hidden className="h-3 w-3" />
                {specImporting ? tf("readingSpec") : tf("importSpec")}
              </button>
              {bulkUrls && (
                <button
                  type="button"
                  onClick={() => {
                    setBulkUrls("");
                    setSpecNote("");
                  }}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-6",
                    FOCUS_RING,
                  )}
                >
                  <X aria-hidden className="h-3 w-3" />
                  {tf("clear")}
                </button>
              )}
            </div>
          </div>
          <textarea
            id="bulk-urls-input"
            placeholder={BULK_PLACEHOLDER}
            value={bulkUrls}
            onChange={(e) => {
              setBulkUrls(e.target.value);
              if (bulkError) setBulkError("");
              if (specNote) setSpecNote("");
            }}
            // Four, not six: six was sized to fit the three-line placeholder
            // and left the panel looking empty on arrival. Still resize-y, and
            // it grows when a list is pasted.
            rows={4}
            disabled={isBulkScanning}
            className={cn(
              "w-full resize-y rounded-md border border-border bg-background px-3 py-2.5 font-mono text-base sm:text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-50",
              FOCUS_RING,
            )}
            aria-label={tf("bulkAria")}
            aria-invalid={!!bulkError}
            aria-describedby={bulkError ? "bulk-error" : undefined}
          />

          {specNote && !bulkError && (
            <p role="status" className="mt-2 text-xs text-muted-foreground">
              {specNote}
            </p>
          )}

          {isBulkScanning && bulkProgress && (
            <div className="mt-2 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-foreground">
                  {tf("bulkQueuing", {
                    current: bulkProgress.current,
                    total: bulkProgress.total,
                  })}
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {Math.round(
                    (bulkProgress.current / bulkProgress.total) * 100,
                  )}
                  %
                </span>
              </div>
              <div
                className="h-1 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={bulkProgress.total}
                aria-valuenow={bulkProgress.current}
                aria-label={tf("bulkProgressAria")}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                  style={{
                    width: `${(bulkProgress.current / bulkProgress.total) * 100}%`,
                  }}
                />
              </div>
            </div>
          )}

          {bulkError && (
            <p
              id="bulk-error"
              role="alert"
              className="mt-2 flex items-start gap-1.5 text-xs text-destructive"
            >
              <LeadingIcon icon={X} line="xs" size="sm" />
              {bulkError}
            </p>
          )}

          {/* The summary has a subject on desktop too, where the action sits in
              the row under it; on a phone the action follows it here. */}
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 text-xs text-muted-foreground">
              {bulkCount === 0 ? (
                tf("bulkEmpty")
              ) : bulkLimitKnown && bulkCount > bulkUrlLimit ? (
                <span className="text-destructive">
                  {tf("bulkOver", {
                    count: bulkCount,
                    limit: bulkUrlLimit,
                    excess: bulkCount - bulkUrlLimit,
                  })}
                </span>
              ) : (
                tf("bulkReady", { count: bulkCount })
              )}
            </p>
            {bulkSubmit("w-full sm:hidden")}
          </div>
        </form>

        {/* One row for the mode and the options. The mode names what runs;
            the button says how many of the rest were changed. */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div
            {...tourAnchor("scanModes")}
            role="group"
            aria-label={t("heading")}
            className="inline-flex items-center gap-0.5 rounded-lg bg-muted/70 p-[3px]"
          >
            {[
              { id: "quick" as const, label: t("modeQuick") },
              { id: "deep" as const, label: t("modeDeep") },
              ...(featureBulkScans
                ? [{ id: "bulk" as const, label: t("modeBulk") }]
                : []),
            ].map(({ id, label }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  disabled={isScanning}
                  aria-pressed={active}
                  className={cn(
                    `inline-flex h-10 items-center rounded-md px-3.5 text-sm font-medium sm:h-8 sm:px-3 ${toggles.control}`,
                    active
                      ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                      : "text-muted-foreground hover:text-foreground",
                    isScanning && "cursor-not-allowed opacity-50",
                    FOCUS_RING,
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOptionsOpen((open) => !open)}
              aria-expanded={optionsOpen}
              aria-controls={isPhone ? undefined : "scan-options-panel"}
              aria-haspopup={isPhone ? "dialog" : undefined}
              {...tourAnchor("scanPrivacy")}
              className={cn(
                "h-11 gap-2 bg-transparent px-3.5 sm:h-9",
                optionsOpen && !isPhone && "bg-muted",
                FOCUS_RING,
              )}
            >
              <SlidersHorizontal aria-hidden className="h-4 w-4" />
              {changed.length > 0
                ? tf("optChanged", { count: changed.length })
                : tf("optButton")}
            </Button>
            {isBulk && bulkSubmit("hidden sm:inline-flex h-9 px-5")}
          </div>
        </div>
        <p className="mt-2.5 text-sm text-muted-foreground">{modeHint}</p>

        {changed.length > 0 && (
          <ul
            aria-label={tf("optChipsLabel")}
            className="mt-2.5 flex flex-wrap gap-1.5"
          >
            {changed.map(({ id, label }) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => resetOption(id)}
                  aria-label={tf("optReset", { label })}
                  disabled={isScanning || isBulkScanning}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 pl-2.5 pr-2 text-xs text-foreground transition-colors hover:bg-primary/15 disabled:opacity-50",
                    FOCUS_RING,
                  )}
                >
                  {label}
                  <X aria-hidden className="h-3 w-3 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {!isPhone && optionsOpen && (
          <div
            id="scan-options-panel"
            className="mt-3 overflow-hidden rounded-xl border border-border/50 bg-card/50"
          >
            {optionsPanel}
          </div>
        )}

        {SCAN_AUTH.ENABLED && (
          <div
            className={cn(
              "mt-3 overflow-hidden rounded-xl border border-border/50 bg-card/50 [&>div]:border-t-0",
              isBulk && "hidden",
            )}
          >
            <InlineAuthForm
              ref={authFormRef}
              disabled={isScanning}
              onChange={setAuthValue}
            />
          </div>
        )}
      </div>

      {isPhone && (
        <BottomSheet
          open={optionsOpen}
          onOpenChange={setOptionsOpen}
          title={tf("optTitle")}
          description={modeHint}
        >
          {optionsPanel}
          <Button
            type="button"
            data-primary-action
            className="mt-2 h-11 w-full"
            onClick={() => setOptionsOpen(false)}
          >
            {tf("optDone")}
          </Button>
        </BottomSheet>
      )}
    </div>
  );
}
