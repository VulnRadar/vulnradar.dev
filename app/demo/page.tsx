"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { PowerOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { IssueDetail } from "@/components/scanner/issue-detail";
import {
  DemoHero,
  DemoScanning,
  DemoError,
  retriesScan,
  DemoResultsHeader,
  DemoCTA,
  DemoInfo,
  DemoKeepReport,
} from "@/components/demo";
import { ScanResultDetail } from "@/components/scanner/scan-result-detail";
import { SubdomainDiscovery } from "@/components/scanner/subdomain-discovery";
import { API, ROUTES } from "@/lib/config/client-constants";
import { readErrorEnvelope } from "@/lib/api/client";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";

export default function DemoPage() {
  const { featureDemoMode, loaded } = useClientConfig();

  // `loaded` here, unlike the landing entry points: this page already renders
  // behind a Suspense fallback, so waiting costs nothing and the disabled
  // state never flashes on a deployment that has the demo on.
  if (loaded && !featureDemoMode) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
        <EmptyState
          icon={PowerOff}
          title="Demo mode is turned off"
          description="This deployment runs with the demo disabled, so there is no no-account scan to run here. Create a free account and scan from the dashboard instead."
          action={
            <Button asChild size="lg" shape="pill" className="h-11 px-6">
              <Link href={ROUTES.SIGNUP}>Create a free account</Link>
            </Button>
          }
        />
      </div>
    );
  }

  // No fallback. It used to be <DemoScanning />, whose "Running checks"
  // heading went into the server HTML ahead of the real page, so a crawler
  // read two h1s and the first one claimed a scan was in progress. The
  // boundary resolves in the same response, so there is nothing to bridge.
  return (
    <Suspense fallback={null}>
      <DemoPageContent />
    </Suspense>
  );
}

function DemoPageContent() {
  const searchParams = useSearchParams();
  // ?url= is how another page hands this one a target. app/host/[hostname]
  // links here with the host it is reporting on, whose CTA used to say
  // "Scan example.com now" and then scan this deployment instead, because
  // handleSelfScan had no target and fell back to window.location.origin.
  const requestedTarget = searchParams.get("url");
  const autoScanned = useRef(false);
  const [status, setStatus] = useState<"idle" | "scanning" | "done" | "error">(
    "idle",
  );
  const [result, setResult] = useState<ScanResult | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<Vulnerability | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>();
  const [errorRemaining, setErrorRemaining] = useState<number | null>(null);
  const lastTarget = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);
  const [scanTarget, setScanTarget] = useState("");
  const [scansRemaining, setScansRemaining] = useState<number | null>(null);

  async function handleSelfScan(requestedUrl?: string) {
    setStatus("scanning");
    setResult(null);
    setError(null);
    setErrorDetails(null);
    setErrorStatus(null);
    setErrorCode(undefined);
    setErrorRemaining(null);
    setSelectedIssue(null);
    lastTarget.current = requestedUrl;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // No argument keeps the original behaviour: scan this deployment, which
      // is the page's opening pitch. A supplied value is the visitor's own
      // site. The scheme is prepended the same way the scan API documents it,
      // so "example.com" works rather than failing URL parsing server-side.
      const trimmed = requestedUrl?.trim();
      const siteUrl = trimmed
        ? /^https?:\/\//i.test(trimmed)
          ? trimmed
          : `https://${trimmed}`
        : window.location.origin;
      setScanTarget(siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""));
      const res = await fetch(API.DEMO_SCAN, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: siteUrl }),
      });

      const data = await res.json();

      if (!res.ok) {
        // The v4 envelope: the sentence in error, the reason a target is
        // refused and the demo budget left on this connection in details.
        const envelope = readErrorEnvelope(data);
        const reason = envelope.details?.reason;
        const remaining = envelope.details?.remaining;
        setError(envelope.error || "Scan failed");
        setErrorDetails(typeof reason === "string" ? reason : null);
        setErrorStatus(res.status);
        setErrorCode(envelope.code);
        setErrorRemaining(typeof remaining === "number" ? remaining : null);
        if (typeof remaining === "number") setScansRemaining(remaining);
        setStatus("error");
        return;
      }

      setResult(data);
      if (typeof data.remaining === "number") setScansRemaining(data.remaining);
      setStatus("done");
    } catch {
      // Cancel aborts the request on purpose and has already put the page
      // back on the form: that is not an error to report.
      if (controller.signal.aborted) return;
      setError("Check your connection and try again.");
      setStatus("error");
    }
  }

  useEffect(() => {
    if (autoScanned.current) return;
    const target = requestedTarget?.trim();
    if (!target) return;
    autoScanned.current = true;
    // oxlint-disable-next-line react/set-state-in-effect -- runs the scan the arriving link asked for; setStatus fires inside handleSelfScan, not synchronously here, and the ref guard makes it run once
    handleSelfScan(target);
  }, [requestedTarget]);

  return (
    <>
      {/* Idle, scanning and failed share one hero: the title, the Target,
          Checks and Account panel and the "why we let you scan us" band stay
          put, and only what sits under the lede changes. */}
      {(status === "idle" || status === "scanning" || status === "error") && (
        <>
          <DemoHero
            scansRemaining={scansRemaining}
            onScan={handleSelfScan}
            isLoading={status === "scanning"}
            hideForm={status === "scanning"}
            panel={
              status === "scanning" ? (
                <DemoScanning
                  target={scanTarget}
                  onCancel={() => {
                    abortRef.current?.abort();
                    setStatus("idle");
                  }}
                />
              ) : status === "error" ? (
                <DemoError
                  error={error || "An error occurred"}
                  details={errorDetails || undefined}
                  statusCode={errorStatus}
                  code={errorCode}
                  remaining={errorRemaining}
                  onRetry={() =>
                    retriesScan(errorStatus)
                      ? handleSelfScan(lastTarget.current)
                      : setStatus("idle")
                  }
                />
              ) : undefined
            }
          />
          <DemoInfo />
        </>
      )}

      {/* Results */}
      {status === "done" && result && (
        <>
          {selectedIssue ? (
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
              <IssueDetail
                issue={selectedIssue}
                onBack={() => setSelectedIssue(null)}
              />
            </div>
          ) : (
            <>
              <DemoResultsHeader
                result={result}
                onScanAgain={() => {
                  setStatus("idle");
                  setResult(null);
                }}
              />

              {/* pt was missing, so the verdict card sat flush against the
                  header's bottom rule with no breathing room at all: the one
                  spacing bug on this page that reads instantly as unfinished. */}
              <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pb-8 pt-6 sm:px-6 sm:pt-8">
                {/* Same unified renderer every scan surface uses, so the demo
                    shows the full modern result (verdict, SSL/DNS/ports/
                    software inventory panels when present, findings) instead of
                    the stale ad-hoc layout it used to. Subdomains are rendered
                    read-only from the cache the demo scan warmed: they were
                    fetched server-side if not already cached, and there is no
                    refresh control -- exactly one fetch per host. */}
                <ScanResultDetail
                  result={result}
                  onSelectIssue={setSelectedIssue}
                  subdomain={
                    <SubdomainDiscovery
                      url={result.url}
                      readOnly
                      cachedResult={result.subdomains ?? null}
                    />
                  }
                />
              </div>

              <div className="mx-auto max-w-6xl px-4 pb-6 sm:px-6">
                <DemoKeepReport
                  scanned={result.url}
                  scansRemaining={scansRemaining}
                />
              </div>

              <DemoCTA
                scanned={result.url}
                onScanAgain={() => {
                  setStatus("idle");
                  setResult(null);
                }}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
