"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import {
  ScamVerdict,
  ScamVerdictSkeleton,
} from "@/components/scanner/scam-verdict";
import { InlineAlert } from "@/components/shared/inline-alert";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API, TURNSTILE_ENABLED } from "@/lib/config/client-constants";
import type { LinkCheck } from "@/lib/scanner/scam/check";
import { LOOKUP_SERVICES } from "@/lib/scanner/third-party-lookups";

const SECOND_OPINIONS = LOOKUP_SERVICES.filter((s) =>
  ["urlvoid", "gridinsoft"].includes(s.id),
);

type Problem = "invalid" | "limited" | "captcha" | "failed";

function problemFor(status: number, code: unknown): Problem {
  if (status === 429) return "limited";
  if (code === "INVALID_REQUEST") return "invalid";
  // The bot check is the only other thing this route answers 400 for.
  return status === 400 ? "captcha" : "failed";
}

/** Paste a link, see where it goes and which scam signs it shows. */
export function LinkCheckBox() {
  const t = useTranslations("scamCheck");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState<string | null>(null);
  // A bot-check token works once, so every answer mounts a new widget.
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [result, setResult] = useState<LinkCheck | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      const res = await fetch(API.LINK_CHECK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, turnstileToken: token }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) setResult(body as LinkCheck);
      else {
        setProblem(
          problemFor(res.status, (body as { code?: unknown } | null)?.code),
        );
      }
    } catch {
      setProblem("failed");
    } finally {
      setBusy(false);
      setToken(null);
      setAttempt((n) => n + 1);
    }
  }

  return (
    <div className="mt-8 flex flex-col gap-4">
      <form
        onSubmit={onSubmit}
        className="rounded-xl border border-border bg-card p-4 sm:p-5"
      >
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("form.heading")}
        </h2>
        <Label htmlFor="link-check-url" className="mt-3 block">
          {t("form.label")}
        </Label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Input
            id="link-check-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={4096}
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t("form.placeholder")}
            aria-invalid={problem === "invalid"}
            aria-describedby="link-check-privacy"
          />
          <Button
            type="submit"
            className="h-11 shrink-0 sm:h-10"
            disabled={busy || (TURNSTILE_ENABLED && !token)}
          >
            {busy ? t("form.checking") : t("form.submit")}
          </Button>
        </div>
        {TURNSTILE_ENABLED && (
          <TurnstileWidget
            key={attempt}
            onVerify={setToken}
            onExpire={() => setToken(null)}
            className="mt-3"
          />
        )}
        <p
          id="link-check-privacy"
          className="mt-3 text-sm leading-relaxed text-muted-foreground"
        >
          {t("form.privacy")}
        </p>
        {problem && (
          <InlineAlert tone="error" className="mt-3">
            {t(`form.${problem}`)}
          </InlineAlert>
        )}
      </form>

      {busy && <ScamVerdictSkeleton />}
      {result && (
        <ScamVerdict check={result} live="assertive">
          <h3 className="mt-5 text-sm font-medium text-foreground">
            {t("chain.heading")}
          </h3>
          {/* Text on purpose: a link here would be one click into the very
              page the verdict may be warning about. */}
          <ol className="mt-1 divide-y divide-border/50 font-mono text-xs">
            {result.chain.map((hop, i) => (
              <li key={i} className="flex items-baseline gap-3 py-1.5">
                <span className="min-w-0 flex-1 wrap-anywhere text-foreground">
                  {hop.address}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {hop.status ?? t("chain.noAnswer")}
                </span>
              </li>
            ))}
          </ol>
          {result.stopped && (
            <p className="mt-1 text-sm text-muted-foreground">
              {t(`chain.${result.stopped}`)}
            </p>
          )}
          {result.domain && (
            <>
              <h3 className="mt-5 text-sm font-medium text-foreground">
                {t("second.heading")}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {t("second.body", { domain: result.domain })}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {SECOND_OPINIONS.map((service) => (
                  <Button
                    key={service.id}
                    asChild
                    variant="outline"
                    size="sm"
                    className="h-11 gap-1.5 sm:h-8"
                  >
                    <a
                      href={service.build(result.domain!)}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                    >
                      {t("second.open", { service: service.name })}
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  </Button>
                ))}
              </div>
            </>
          )}
        </ScamVerdict>
      )}
    </div>
  );
}
