"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  Loader2,
  Search,
  ArrowRight,
  Zap,
  Globe,
  ListChecks,
  Check,
  X,
  ListFilter,
  Crosshair,
  Lock,
  Camera,
  Network,
  FileJson,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { InfoHint } from "@/components/shared/info-hint";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import {
  ACTIVE_PROBE_OPTIONS,
  parseActiveProbeIds,
  type ActiveProbeId,
} from "@/lib/scanner/active-probe-catalog";
import {
  getQueryParam,
  setQueryParams,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import { buildScanFormQuery } from "@/components/scanner/scan-form-query";
import { parsePrefillUrl } from "@/components/scanner/scan-form-prefill";
import {
  InlineAuthForm,
  type InlineAuthFormHandle,
  type InlineAuthValue,
} from "@/components/scanner/inline-auth-form";
import {
  API,
  BULK_SCAN_CLIENT_URL_LIMIT,
  COMMON_PORT_COUNT,
  ROUTES,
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
  const tc = useTranslations("common");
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
  // Which of the nine active probes are selected. Opt-in and off by default,
  // so the seed is empty unless the URL names some.
  const [selectedActiveProbes, setSelectedActiveProbes] = useQuerySeededState<
    Set<ActiveProbeId>
  >(
    () => new Set(parseActiveProbeIds(getQueryParam("active_probes"))),
    new Set(),
  );
  const [scannersOpen, setScannersOpen] = useState(false);
  const [activeProbesOpen, setActiveProbesOpen] = useState(false);

  // Close-on-page-scroll (the iOS momentum-scroll hitch fix these two panels
  // originally needed) now lives in the shared Popover wrapper
  // (components/ui/popover.tsx via lib/ui/use-close-on-scroll.ts), so every
  // popover in the app behaves this way and this no longer needs a bespoke
  // effect here.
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
  const totalActiveProbes = ACTIVE_PROBE_OPTIONS.length;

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
      setTargetWarning(classification.reason ?? tf("warnFallback"));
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
        setBulkError(data?.error || tf("specFailed"));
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

  const allFamiliesSelected = effectiveFamilies === totalFamilies;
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
  const modeName =
    mode === "quick"
      ? t("modeQuick")
      : mode === "deep"
        ? t("modeDeep")
        : t("modeBulk");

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

  return (
    <div className="w-full">
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {/* Mode strip */}
        <div
          {...tourAnchor("scanModes")}
          className="flex items-center gap-1 border-b border-border bg-muted/30 px-2 py-1.5"
        >
          {[
            { id: "quick" as const, label: t("modeQuick"), icon: Zap },
            { id: "deep" as const, label: t("modeDeep"), icon: Globe },
            ...(featureBulkScans
              ? [
                  {
                    id: "bulk" as const,
                    label: t("modeBulk"),
                    icon: ListChecks,
                  },
                ]
              : []),
          ].map(({ id, label, icon: Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                disabled={isScanning}
                aria-pressed={active}
                className={cn(
                  `inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium ${toggles.control}`,
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                  isScanning && "cursor-not-allowed opacity-50",
                  FOCUS_RING,
                )}
              >
                <Icon aria-hidden className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
          <span className="ml-auto hidden pr-1 text-[11px] text-muted-foreground sm:block">
            {modeHint}
          </span>
          {/* The line above is hidden below sm; a phone gets the same words
              behind a button instead of losing them. */}
          <InfoHint
            label={tc("aboutLabel", { topic: modeName })}
            align="end"
            className="ml-auto sm:hidden"
          >
            {modeHint}
          </InfoHint>
        </div>

        {/* Privacy toggle -- applies to whichever mode is active (quick,
            deep, or bulk), so it lives outside the two mode-specific forms
            below rather than being duplicated in each. Seeded from the
            account's "scans are private by default" setting (Profile ->
            Privacy) via the defaultPrivate prop. */}
        <div
          {...tourAnchor("scanPrivacy")}
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border bg-muted/10 px-3 py-2"
        >
          <Lock
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
          />
          <label
            htmlFor="scan-keep-private"
            className="text-xs font-medium text-foreground"
          >
            {t("keepPrivate")}
          </label>
          {/* Three states, not two. Saying "Findings go to the public host
              page" before the account default has loaded is a claim about
              where this scan's results end up, and it was the wrong one for
              every private-by-default account. */}
          <span className="hidden text-[11px] text-muted-foreground sm:block">
            {privacyHint}
          </span>
          <InfoHint
            label={tc("aboutLabel", { topic: t("keepPrivate") })}
            className="sm:hidden"
          >
            {privacyHint}
          </InfoHint>
          <Switch
            id="scan-keep-private"
            checked={privacy.keepPrivate ?? false}
            onCheckedChange={setPrivacyChoice}
            disabled={isScanning || isBulkScanning || privacyPending}
            aria-label={t("keepPrivate")}
            className={cn("ml-auto", privacyPending && "opacity-50")}
          />
          {/* The hint above is hidden on a phone to keep the row on one
              line, but "this will be public" is the one state nobody should
              have to discover afterwards, so it gets its own line there. */}
          {privacy.forcedByLogin && (
            <p className="basis-full text-[11px] text-muted-foreground sm:hidden">
              {tf("privacyLogin")}
            </p>
          )}
          {privacy.keepPrivate === false && (
            <p className="basis-full text-[11px] text-muted-foreground sm:hidden">
              {t("keepPrivateHint")}
            </p>
          )}
        </div>

        {/* Single-target form */}
        <form
          onSubmit={handleSubmit}
          className={cn("flex flex-col", mode === "bulk" && "hidden")}
        >
          <label htmlFor="scan-url-input" className="sr-only">
            {t("urlLabel")}
          </label>
          <div className="flex flex-col gap-2 p-2 sm:flex-row sm:p-2.5">
            <div className="relative flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="scan-url-input"
                {...tourAnchor("scanUrlInput")}
                type="text"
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

            <div className="flex items-center gap-2">
              <Popover open={scannersOpen} onOpenChange={setScannersOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isScanning}
                    {...tourAnchor("scanFamilies")}
                    className={cn(
                      "h-11 shrink-0 gap-1.5 bg-transparent px-3 text-sm",
                      !allFamiliesSelected && "border-primary/40 text-primary",
                      FOCUS_RING,
                    )}
                    aria-label={tf("familiesAria", {
                      enabled: effectiveFamilies,
                      total: totalFamilies,
                    })}
                  >
                    <ListFilter aria-hidden className="h-4 w-4" />
                    <span className="font-mono tabular-nums">
                      {effectiveFamilies}/{totalFamilies}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={6}
                  className="w-72 overflow-hidden p-0"
                >
                  <div className="border-b border-border bg-muted/30 px-3 pb-2 pt-3">
                    <div className="mb-0.5 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        {tf("familiesHeading")}
                      </h3>
                      <button
                        type="button"
                        onClick={
                          effectiveFamilies === 0
                            ? enableAllFamilies
                            : resetAllFamilies
                        }
                        className={cn(
                          "min-h-6 rounded-md px-2 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10",
                          FOCUS_RING,
                        )}
                      >
                        {effectiveFamilies === 0
                          ? tf("enableAll")
                          : tf("disableAll")}
                      </button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {tf("familiesCount", {
                        enabled: effectiveFamilies,
                        total: totalFamilies,
                      })}
                      {probeOnly && `. ${tf("familiesRawIp")}`}
                    </p>
                  </div>
                  <div className="max-h-72 space-y-0.5 overflow-y-auto p-1">
                    {CHECK_FAMILIES.map(
                      ({ id, shortLabel, group, requiresTls }, i) => {
                        const autoOff = requiresTls && autoDisabled.has(id);
                        const active = !autoOff && enabledFamilies.has(id);
                        const blurb = CATEGORY_META[id]?.blurb ?? "";
                        const newGroup =
                          i === 0 || CHECK_FAMILIES[i - 1].group !== group;
                        return (
                          <Fragment key={id}>
                            {newGroup && (
                              <p
                                className={cn(
                                  "px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground",
                                  i > 0 && "pt-2",
                                )}
                              >
                                {group}
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleFamily(id)}
                              disabled={isScanning || autoOff}
                              aria-pressed={active}
                              className={cn(
                                `group relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${toggles.control}`,
                                active && "bg-primary/5 hover:bg-primary/10",
                                !active && !autoOff && "hover:bg-muted/60",
                                autoOff && "cursor-not-allowed opacity-40",
                                isScanning && "cursor-not-allowed opacity-50",
                                FOCUS_RING,
                              )}
                            >
                              <span className="flex min-w-0 flex-col gap-0.5">
                                <span
                                  className={cn(
                                    "text-xs font-medium",
                                    active
                                      ? "text-foreground"
                                      : "text-muted-foreground",
                                    autoOff && "line-through",
                                  )}
                                >
                                  {shortLabel}
                                </span>
                                {blurb && (
                                  <span className="text-[11px] font-normal leading-snug text-muted-foreground">
                                    {blurb}
                                  </span>
                                )}
                              </span>
                              <span
                                aria-hidden
                                className={cn(
                                  `ml-auto flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-md border ${toggles.control}`,
                                  active
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-transparent group-hover:border-muted-foreground/50",
                                  autoOff && "opacity-30",
                                )}
                              >
                                {active && (
                                  <Check
                                    className="h-2.5 w-2.5"
                                    strokeWidth={3}
                                  />
                                )}
                              </span>
                            </button>
                          </Fragment>
                        );
                      },
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              <Popover
                open={activeProbesOpen}
                onOpenChange={setActiveProbesOpen}
              >
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isScanning}
                    className={cn(
                      "h-11 shrink-0 gap-1.5 bg-transparent px-3 text-sm",
                      activeProbeCount > 0 && "border-primary/40 text-primary",
                      FOCUS_RING,
                    )}
                    aria-label={tf("probesAria", {
                      enabled: activeProbeCount,
                      total: totalActiveProbes,
                    })}
                  >
                    <Crosshair aria-hidden className="h-4 w-4" />
                    <span className="font-mono tabular-nums">
                      {activeProbeCount}/{totalActiveProbes}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={6}
                  className="w-72 overflow-hidden p-0"
                >
                  <div className="border-b border-border bg-muted/30 px-3 pb-2 pt-3">
                    <div className="mb-0.5 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        {tf("probesHeading")}
                      </h3>
                      <span className="font-mono text-[11px] tabular-nums text-primary">
                        {activeProbeCount}/{totalActiveProbes}
                      </span>
                    </div>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {tf("probesNote")}
                    </p>
                  </div>
                  <div className="max-h-72 space-y-0.5 overflow-y-auto p-1">
                    {ACTIVE_PROBE_OPTIONS.map(({ id, label, description }) => {
                      const active = selectedActiveProbes.has(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => toggleActiveProbe(id)}
                          disabled={isScanning}
                          aria-pressed={active}
                          className={cn(
                            `group relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${toggles.control}`,
                            active && "bg-primary/5 hover:bg-primary/10",
                            !active && "hover:bg-muted/60",
                            isScanning && "cursor-not-allowed opacity-50",
                            FOCUS_RING,
                          )}
                        >
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span
                              className={cn(
                                "text-xs font-medium",
                                active
                                  ? "text-foreground"
                                  : "text-muted-foreground",
                              )}
                            >
                              {label}
                            </span>
                            <span className="text-[11px] font-normal leading-snug text-muted-foreground">
                              {description}
                            </span>
                          </span>
                          <span
                            aria-hidden
                            className={cn(
                              "ml-auto flex h-3.5 w-3.5 shrink-0 items-center justify-center self-start rounded-md border",
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-transparent group-hover:border-muted-foreground/50",
                            )}
                          >
                            {active && (
                              <Check className="h-2.5 w-2.5" strokeWidth={3} />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              <Button
                ref={submitRef}
                type="submit"
                size="lg"
                disabled={isScanning}
                {...tourAnchor("scanSubmit")}
                className={cn(
                  "h-11 flex-1 gap-2 px-6 sm:flex-none",
                  FOCUS_RING,
                )}
              >
                {isScanning ? (
                  <>
                    <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                    <span className="max-w-[14rem] truncate">
                      {t("scanning", { host: portScanHost ?? "" })}
                    </span>
                  </>
                ) : (
                  <>
                    {t("submit")}
                    <ArrowRight aria-hidden className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          </div>

          <InlineAuthForm
            ref={authFormRef}
            disabled={isScanning}
            onChange={setAuthValue}
          />

          {/* Opt-in page screenshot. Its own row (not in either popover)
              because it's a single boolean, not a set of families/probes.
              Off by default: a capture opens a real, metered live-browser
              session, so the helper text says so plainly. */}
          <div className="flex items-center gap-2.5 border-t border-border px-3 py-2">
            <Camera
              aria-hidden
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            />
            <label
              htmlFor="scan-capture-screenshot"
              className="text-xs font-medium text-foreground"
            >
              {t("captureScreenshot")}
            </label>
            <span
              id="scan-capture-screenshot-reason"
              className="hidden text-[11px] text-muted-foreground sm:block"
            >
              {authScanDropsExtras
                ? tf("notWithLogin")
                : t("captureScreenshotHint")}
            </span>
            {/* The cost disclosure stays printed from sm up; below it the same
                sentence is behind a button. The disabled reason is plain text
                under the row instead, because it is why the switch is dead. */}
            {!authScanDropsExtras && (
              <InfoHint
                label={tc("aboutLabel", { topic: t("captureScreenshot") })}
                className="sm:hidden"
              >
                {t("captureScreenshotHint")}
              </InfoHint>
            )}
            <Switch
              id="scan-capture-screenshot"
              checked={captureScreenshot && !authScanDropsExtras}
              onCheckedChange={setCaptureScreenshot}
              disabled={isScanning || authScanDropsExtras}
              aria-label={t("captureScreenshot")}
              aria-describedby={
                authScanDropsExtras
                  ? "scan-capture-screenshot-reason"
                  : undefined
              }
              className="ml-auto"
            />
          </div>

          {authScanDropsExtras && (
            <p className="border-t border-border px-3 py-2 text-[11px] leading-snug text-muted-foreground sm:hidden">
              {tf("notWithLogin")}
            </p>
          )}

          {/* Opt-in port sweep. Its own row like the screenshot toggle. A port
              sweep makes the server a scan source, so it needs a verified
              domain, and the API refuses the whole scan without one. The row
              works that out here rather than letting the submit discover it:
              the switch goes unavailable and says which host it could not
              match, with a link to the page that fixes it. */}
          <div className="flex items-center gap-2.5 border-t border-border px-3 py-2">
            <Network
              aria-hidden
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            />
            <label
              htmlFor="scan-port-scan"
              className={cn(
                "text-xs font-medium",
                portScanBlocked ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {t("scanPorts")}
            </label>
            <span className="hidden min-w-0 text-[11px] text-muted-foreground sm:block">
              {authScanDropsExtras ? (
                // Two different reasons the switch is off, and telling
                // somebody to verify a domain when the real problem is the
                // login would send them to do work that changes nothing.
                <>{tf("notWithLogin")}</>
              ) : portScanBlocked ? (
                <>
                  {tf.rich("portBlocked", {
                    host: (chunks) => (
                      <span className="font-mono">{chunks}</span>
                    ),
                    name: portScanHost ?? "",
                  })}{" "}
                  <Link
                    href={ROUTES.ATTACK_SURFACE}
                    className={cn(
                      "rounded-sm underline underline-offset-2 hover:text-foreground",
                      FOCUS_RING,
                    )}
                  >
                    {tf("portVerify")}
                  </Link>
                </>
              ) : (
                tf("portSweepHint", { count: COMMON_PORT_COUNT })
              )}
            </span>
            {/* Only the default sentence: the two blocked states carry a link
                or a reason, and have their own phone paragraph below. */}
            {!authScanDropsExtras && !portScanBlocked && (
              <InfoHint
                label={tc("aboutLabel", { topic: t("scanPorts") })}
                className="sm:hidden"
              >
                {tf("portSweepHint", { count: COMMON_PORT_COUNT })}
              </InfoHint>
            )}
            <Switch
              id="scan-port-scan"
              checked={portScan && !portScanBlocked}
              onCheckedChange={setPortScan}
              disabled={isScanning || portScanBlocked}
              aria-label={t("scanPorts")}
              aria-describedby={
                portScanBlocked ? "scan-port-scan-blocked" : undefined
              }
              className="ml-auto"
            />
          </div>
          {/* The desktop note above is `hidden sm:block`, so on a phone the
              switch would simply be unavailable with nothing saying why. */}
          {portScanBlocked && (
            <p
              id="scan-port-scan-blocked"
              className="border-t border-border px-3 py-2 text-[11px] leading-snug text-muted-foreground sm:hidden"
            >
              {authScanDropsExtras ? (
                // Same two-reason split as the desktop copy above: a scan
                // that signs in first is not fixed by verifying a domain.
                <>{tf("notWithLogin")}</>
              ) : (
                <>
                  {tf.rich("portBlockedLong", {
                    host: (chunks) => (
                      <span className="font-mono">{chunks}</span>
                    ),
                    name: portScanHost ?? "",
                  })}{" "}
                  <Link
                    href={ROUTES.ATTACK_SURFACE}
                    className={cn(
                      "rounded-sm underline underline-offset-2 hover:text-foreground",
                      FOCUS_RING,
                    )}
                  >
                    {tf("portVerify")}
                  </Link>
                </>
              )}
            </p>
          )}

          {targetWarning && (
            <div className="border-t border-border px-3 py-2.5">
              <InlineAlert tone="warning">
                <p>{targetWarning}</p>
                <div className="mt-2 flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={dispatchScan}
                  >
                    {tf("scanAnyway")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => setTargetWarning(null)}
                  >
                    {tf("cancel")}
                  </Button>
                </div>
              </InlineAlert>
            </div>
          )}

          {(error || targetNote) && (
            <div className="border-t border-border px-3 py-2">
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
        </form>

        {/* Bulk form */}
        <form
          onSubmit={handleBulkSubmit}
          className={cn("flex flex-col", mode !== "bulk" && "hidden")}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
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
            placeholder={
              "https://example.com\nhttps://another-site.com\nhttps://third-site.com"
            }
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
              "w-full resize-y bg-transparent px-3 py-2.5 font-mono text-base sm:text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-50",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            )}
            aria-label={tf("bulkAria")}
            aria-invalid={!!bulkError}
            aria-describedby={bulkError ? "bulk-error" : undefined}
          />

          {specNote && !bulkError && (
            <p
              role="status"
              className="border-t border-border px-3 py-2 text-xs text-muted-foreground"
            >
              {specNote}
            </p>
          )}

          {isBulkScanning && bulkProgress && (
            <div className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5">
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
              className="flex items-start gap-1.5 border-t border-border px-3 py-2 text-xs text-destructive"
            >
              <LeadingIcon icon={X} line="xs" size="sm" />
              {bulkError}
            </p>
          )}

          {/* The summary sits in the footer rather than above the button so the
              bar has a subject: this row used to be a full-width rule with one
              right-aligned control and nothing else on it. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border p-2 sm:p-2.5">
            <p className="min-w-0 pl-1 text-xs text-muted-foreground">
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
            <Button
              type="submit"
              size="lg"
              disabled={isBulkScanning || !bulkUrls.trim()}
              className={cn("h-11 gap-2 px-6", FOCUS_RING)}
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
          </div>
        </form>
      </div>
    </div>
  );
}
