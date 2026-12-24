"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ExternalLink, Check, ShieldCheck, Loader2 } from "lucide-react";
import {
  APP_NAME,
  API,
  OPERATOR_MESSAGE_VALUES,
} from "@/lib/config/client-constants";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { useFormatters } from "@/lib/i18n/hooks";
import { useModalA11y } from "@/lib/hooks/use-modal-a11y";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { modalBand, modalPanel } from "@/components/ui/modal-grammar";
import { InlineAlert } from "@/components/shared/inline-alert";

interface TosModalProps {
  onAccept: () => void;
  isUpdate?: boolean;
  /** Resolved server-side through the runtime config, not this build's
   *  shipped default, so an admin's edit shows up without a rebuild. */
  termsUpdatedAt?: string;
  /** Short "what changed" note; the callout is hidden when this is empty. */
  termsChangeSummary?: string;
}

// Links inside the agreement sentence. The padding grows the tappable box to
// 24px and the matching negative margin keeps the sentence on its own lines.
const LEGAL_LINK = `-my-1.5 inline-flex items-center gap-1 rounded-sm py-1.5 text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:text-primary/80 hover:decoration-primary ${focus.ring}`;

// The wording of each row is a message with tags in it, so the links and the
// bold phrase land where the sentence needs them in every language.
const CHECKBOXES = [
  { key: "terms" as const, title: "tosLegalTitle", label: "tosLegalLabel" },
  {
    key: "authorization" as const,
    title: "tosAuthTitle",
    label: "tosAuthLabel",
  },
  {
    key: "research" as const,
    title: "tosPurposeTitle",
    label: "tosPurposeLabel",
  },
  {
    key: "datadeletion" as const,
    title: "tosDeleteTitle",
    label: "tosDeleteLabel",
  },
  {
    key: "liability" as const,
    title: "tosLiabilityTitle",
    label: "tosLiabilityLabel",
  },
];

function legalLink(href: string) {
  return function LegalLink(chunks: React.ReactNode) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={LEGAL_LINK}
      >
        {chunks} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
      </a>
    );
  };
}

const LABEL_TAGS = {
  terms: legalLink("/legal/terms"),
  privacy: legalLink("/legal/privacy"),
  aup: legalLink("/legal/acceptable-use"),
  disclaimer: legalLink("/legal/disclaimer"),
  strong: (chunks: React.ReactNode) => (
    <strong className="text-foreground font-semibold">{chunks}</strong>
  ),
};

export function TosModal({
  onAccept,
  isUpdate = false,
  termsUpdatedAt,
  termsChangeSummary,
}: TosModalProps) {
  const t = useTranslations("modals");
  const fmt = useFormatters();
  const updatedOn = fmt.date(termsUpdatedAt ?? null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [checked, setChecked] = useState({
    terms: false,
    authorization: false,
    research: false,
    datadeletion: false,
    liability: false,
  });

  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 16);
    return () => clearTimeout(timer);
  }, []);

  // Accepting the terms is mandatory, so this modal deliberately has no close
  // button and no backdrop-click dismissal. `onClose` is a no-op rather than
  // omitted so Escape is inert instead of silently doing nothing unhandled.
  const { dialogProps, titleProps } = useModalA11y({
    open: true,
    onClose: () => {},
  });

  const allChecked = Object.values(checked).every(Boolean);
  const checkedCount = Object.values(checked).filter(Boolean).length;

  async function handleAccept() {
    if (!allChecked) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const res = await fetch(API.AUTH.ACCEPT_TOS, { method: "POST" });
      if (res.ok) {
        // tosAcceptedAt is part of MeResponse -- keep the app-wide
        // useAuth() cache in sync too, defensively, even though TosGate
        // currently re-checks via its own direct fetch rather than that
        // cache (see the matching note in app/profile/page.tsx).
        refreshAuthCache();
        onAccept();
        return;
      }
      // This modal blocks every logged-in user until they get through it
      // (no close button, no backdrop dismissal) -- a failure here must
      // never leave them stuck with zero feedback and no way forward.
      setAcceptError(t("tosSaveFailed"));
    } catch {
      setAcceptError(t("tosOffline"));
    } finally {
      setAccepting(false);
    }
  }

  return (
    <>
      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(20px) scale(0.99); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes checkPop {
          0%   { transform: scale(0.6); opacity: 0; }
          60%  { transform: scale(1.15); }
          100% { transform: scale(1); opacity: 1; }
        }
        .tos-backdrop { animation: fadeIn 0.25s ease forwards; }
        .tos-modal   { animation: fadeUp 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .tos-item-1  { animation: fadeUp 0.38s 0.13s cubic-bezier(0.16,1,0.3,1) both; }
        .tos-item-2  { animation: fadeUp 0.38s 0.20s cubic-bezier(0.16,1,0.3,1) both; }
        .tos-item-3  { animation: fadeUp 0.38s 0.27s cubic-bezier(0.16,1,0.3,1) both; }
        .tos-item-4  { animation: fadeUp 0.38s 0.34s cubic-bezier(0.16,1,0.3,1) both; }
        .tos-item-5  { animation: fadeUp 0.38s 0.41s cubic-bezier(0.16,1,0.3,1) both; }
        .check-pop   { animation: checkPop 0.25s cubic-bezier(0.34,1.56,0.64,1) forwards; }
      `}</style>

      {/* ── Backdrop ──
          Deliberately NOT ModalShell and deliberately not the shared scrim.
          Accepting the terms is mandatory, so this is the one modal in the
          product that must not close on a scrim click or on Escape, and
          ModalShell does both. It also lands at z-100 (over the header and any
          banner) and slides up from the bottom edge on mobile
          (`items-end sm:items-center`, no padding below 640px), which is why
          the panel keeps square lower corners there. The heavier
          `bg-background/65 backdrop-blur-xl` is kept over the grammar's lighter
          scrim for the same reason: the page behind is genuinely unusable
          until this is answered, and it should look it. Everything else about
          the panel now comes from modal-grammar. */}
      <div
        className={`fixed inset-0 z-100 flex items-end sm:items-center justify-center sm:p-4 ${mounted ? "tos-backdrop" : "opacity-0"}`}
      >
        <div className="absolute inset-0 bg-background/65 backdrop-blur-xl" />

        {/* ── Modal card ── */}
        <div
          {...dialogProps}
          className={cn(
            modalPanel,
            // rounded-none before rounded-t-lg: modalPanel rounds all four
            // corners and the bottom two have to stay square against the
            // viewport edge on mobile. tailwind-merge only lets a later
            // `rounded-*` clear an earlier `rounded-t-*`, never the reverse,
            // so the reset is spelled out rather than implied.
            "rounded-none rounded-t-lg sm:max-w-[432px] sm:rounded-lg",
            "flex flex-col overflow-hidden outline-hidden",
            mounted ? "tos-modal" : "opacity-0",
          )}
        >
          {/* ── Header ──
              The band's rhythm (px-5 py-4, border-border/50) without
              modalBand.header itself: that constant is a `flex-col space-y-1.5`
              stack, and this header is a progress meter row over a title block
              with its own spacing. */}
          <div className="px-5 py-4 border-b border-border/50 shrink-0">
            <div className="flex items-center justify-between gap-3">
              <span
                className={cn(
                  "font-mono text-[10px] font-semibold uppercase tracking-[0.14em]",
                  isUpdate ? "text-[hsl(var(--warning))]" : "text-primary/70",
                )}
              >
                {isUpdate ? t("tosEyebrowUpdated") : t("tosEyebrow")}
              </span>
              {/* Five discrete ticks, one per checkbox below -- not an
                  abstract percentage, exactly what's left to confirm. */}
              <div
                className="flex items-center gap-1"
                role="img"
                aria-label={t("tosConfirmed", {
                  count: checkedCount,
                  total: CHECKBOXES.length,
                })}
              >
                {CHECKBOXES.map(({ key }) => (
                  <span
                    key={key}
                    className={cn(
                      "h-1 w-4 rounded-full transition-colors duration-200",
                      checked[key] ? "bg-primary" : "bg-border/50",
                    )}
                  />
                ))}
              </div>
            </div>

            <h2
              {...titleProps}
              className="text-base font-semibold tracking-tight text-foreground mt-2"
            >
              {isUpdate ? t("tosTitleUpdated") : t("tosTitle")}
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              {isUpdate
                ? updatedOn
                  ? t("tosUpdatedOn", { date: updatedOn })
                  : t("tosReview")
                : t("tosIntro", { count: CHECKBOXES.length })}
            </p>

            {/* Update callout - the only genuinely new information here,
                so it's the only callout kept. The non-update case used to
                repeat "authorized security testing only" in a floating box
                right above a checkbox that says the same thing -- that
                checkbox (below) now carries the weight instead. */}
            {isUpdate && termsChangeSummary && (
              <InlineAlert
                tone="warning"
                title={t("tosWhatChanged")}
                live="off"
                className="mt-4"
              >
                <p className="text-xs text-muted-foreground">
                  {termsChangeSummary}
                </p>
              </InlineAlert>
            )}
          </div>

          {/* ── Checkboxes ── */}
          <div className={cn(modalBand.body, "space-y-2 overscroll-contain")}>
            {CHECKBOXES.map(({ key, title, label }, i) => {
              // The one item with actual legal teeth (unauthorized scanning
              // can be a federal crime) was previously styled identically
              // to "we might delete your data for maintenance" -- same
              // eyebrow, same checkbox, same row. It gets real emphasis
              // here instead; the other four stay quiet by comparison.
              const critical = key === "authorization";
              return (
                <label
                  key={key}
                  htmlFor={`tos-${key}`}
                  className={cn(
                    `tos-item-${i + 1} flex items-start gap-3 cursor-pointer rounded-lg pl-3 pr-3 py-3 -mx-3 border-l-2 transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-ring`,
                    critical
                      ? checked[key]
                        ? "border-l-[hsl(var(--warning))] bg-[hsl(var(--warning))]/5"
                        : "border-l-[hsl(var(--warning))]/40 bg-[hsl(var(--warning))]/5 hover:bg-[hsl(var(--warning))]/10"
                      : checked[key]
                        ? "border-l-transparent bg-muted/50"
                        : "border-l-transparent hover:bg-muted/30",
                  )}
                  style={{ opacity: 0 }}
                >
                  {/* A real, focusable checkbox drives the state so this row
                      works from the keyboard and announces correctly to a
                      screen reader. The div below is its purely decorative
                      visual; the label's click-forwarding to the native input
                      already makes the whole row clickable, so no manual
                      onClick is needed here. */}
                  <input
                    id={`tos-${key}`}
                    type="checkbox"
                    checked={checked[key]}
                    onChange={() =>
                      setChecked((p) => ({ ...p, [key]: !p[key] }))
                    }
                    className="sr-only"
                  />

                  {/* Checkbox */}
                  <div
                    aria-hidden="true"
                    className={cn(
                      "mt-0.5 rounded-md flex items-center justify-center shrink-0 transition-all duration-200",
                      checked[key]
                        ? critical
                          ? "bg-[hsl(var(--warning))] border-[hsl(var(--warning))]"
                          : "bg-primary border-primary"
                        : "border border-border/50 bg-background",
                    )}
                    style={{ width: 18, height: 18, minWidth: 18 }}
                  >
                    {checked[key] && (
                      <span className="check-pop">
                        <Check
                          strokeWidth={3}
                          className={
                            critical
                              ? "text-[hsl(var(--warning-foreground))]"
                              : "text-primary-foreground"
                          }
                          style={{ width: 10, height: 10 }}
                        />
                      </span>
                    )}
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <p
                        className={cn(
                          "text-xs font-semibold uppercase tracking-wide transition-colors",
                          critical
                            ? "text-[hsl(var(--warning))]"
                            : checked[key]
                              ? "text-primary"
                              : "text-muted-foreground",
                        )}
                      >
                        {t(title)}
                      </p>
                    </div>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {t.rich(label, {
                        ...LABEL_TAGS,
                        ...OPERATOR_MESSAGE_VALUES,
                        app: APP_NAME,
                      })}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          {/* ── Footer ──
              Same rhythm as modalBand.footer but not that constant either: it
              is a `flex-col-reverse ... sm:flex-row` button row, and this
              footer stacks an error line, a full-width accept button and a
              legal note that must stay in that order. */}
          <div className="px-5 py-4 border-t border-border/50 shrink-0 space-y-3">
            {acceptError && (
              <p role="alert" className="text-sm text-destructive text-center">
                {acceptError}
              </p>
            )}
            <Button
              onClick={handleAccept}
              disabled={!allChecked || accepting}
              className="h-auto min-h-10 w-full whitespace-normal py-2 text-sm font-semibold"
            >
              {accepting ? (
                <span className="flex items-center gap-2">
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  {t("tosProcessing")}
                </span>
              ) : allChecked ? (
                <span className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  {isUpdate ? t("tosAcceptUpdated") : t("tosAccept")}
                </span>
              ) : (
                t("tosConfirmed", {
                  count: checkedCount,
                  total: CHECKBOXES.length,
                })
              )}
            </Button>

            {/* The Terms of Service, which is what "full terms" promises. It
                pointed at the disclaimer page. */}
            <p className="text-center text-xs text-muted-foreground">
              {t.rich("tosByContinuing", {
                link: (chunks) => (
                  <a
                    href="/legal/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`-my-1.5 rounded-sm py-1.5 text-xs text-primary hover:text-primary/80 underline underline-offset-2 transition-colors ${focus.ring}`}
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
