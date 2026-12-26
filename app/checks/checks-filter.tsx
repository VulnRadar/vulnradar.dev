"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";

import { cn } from "@/lib/ui/utils";
import {
  APP_NAME,
  APP_REPO,
  SEVERITY_ORDER,
  type SeverityName,
} from "@/lib/config/client-constants";

// Was a private copy of the same five strings under a different name. The
// canonical list documents at its own definition that this concept was once
// nine private tables under three incompatible orderings, which is how a
// comparator copied between files silently inverted.
const SEVERITIES = SEVERITY_ORDER;
type Severity = SeverityName;

/**
 * Search and severity filter over the server-rendered check index.
 *
 * The index is ~750 links across 18 collapsed <details> blocks, and until now
 * the only way to find one check by name was to expand every accordion and use
 * browser find. "Show me every critical check" was unanswerable even though a
 * severity pill is rendered on every row.
 *
 * This filters the DOM the server already sent rather than taking the check
 * list as a prop. That is deliberate: /checks is the main organic surface and
 * every one of those links has to stay in the server HTML for crawlers, so
 * shipping a second copy of the same ~750 entries as an RSC payload would
 * roughly double the page's weight to buy nothing. Instead each row carries a
 * `data-check` haystack and a `data-severity`, and this only toggles `hidden`.
 *
 * With no query and no severity selected nothing is touched at all, so the
 * page behaves exactly as it did with JavaScript off.
 */
export function ChecksFilter({ children }: { children: React.ReactNode }) {
  const t = useTranslations("checks");
  const severityLabel = useSeverityLabel();
  const [query, setQuery] = useState("");
  const [severities, setSeverities] = useState<Severity[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  // The result line is written from the same effect that does the filtering
  // rather than held in state: the count is a property of the DOM this effect
  // just mutated, and routing it back through setState would re-render the
  // whole island on every keystroke to say something it already knows.
  const statusRef = useRef<HTMLParagraphElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  const emptyTitleRef = useRef<HTMLParagraphElement>(null);
  const inputId = useId();

  const active = query.trim().length > 0 || severities.length > 0;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const rows = root.querySelectorAll<HTMLElement>("[data-check]");
    const groups = root.querySelectorAll<HTMLDetailsElement>("details");

    if (!active) {
      rows.forEach((row) => {
        row.hidden = false;
      });
      groups.forEach((group) => {
        group.hidden = false;
        group.open = group.dataset.defaultOpen === "true";
        const badge = group.querySelector<HTMLElement>("[data-count]");
        if (badge) badge.textContent = badge.dataset.count ?? "";
      });
      if (statusRef.current) statusRef.current.textContent = t("filter.idle");
      if (emptyRef.current) emptyRef.current.hidden = true;
      return;
    }

    const needle = query.trim().toLowerCase();
    let total = 0;
    rows.forEach((row) => {
      const haystack = row.dataset.check ?? "";
      const severity = row.dataset.severity ?? "";
      const matches =
        (needle === "" || haystack.includes(needle)) &&
        (severities.length === 0 || severities.includes(severity as Severity));
      row.hidden = !matches;
      if (matches) total += 1;
    });

    groups.forEach((group) => {
      const visible = group.querySelectorAll<HTMLElement>(
        "[data-check]:not([hidden])",
      ).length;
      group.hidden = visible === 0;
      // Open every surviving group: a filtered result inside a collapsed
      // accordion is the same as no result.
      group.open = visible > 0;
      const badge = group.querySelector<HTMLElement>("[data-count]");
      if (badge) badge.textContent = String(visible);
    });

    // A single surviving group is worth naming: "3 of 760 checks match
    // "cors", all in Headers."
    const openGroups = Array.from(groups).filter(
      (group) => !group.hidden && group.querySelector("[data-count]"),
    );
    const category =
      openGroups.length === 1
        ? (openGroups[0].querySelector("[data-label]")?.textContent ?? "")
        : "";
    const values = {
      total,
      all: rows.length,
      query: query.trim(),
      category,
    };
    if (statusRef.current) {
      statusRef.current.textContent =
        total === 0
          ? t(needle ? "filter.noneQuery" : "filter.none", values)
          : category
            ? t(needle ? "filter.someQueryIn" : "filter.someIn", values)
            : t(needle ? "filter.someQuery" : "filter.some", values);
    }
    // Nothing matched: a panel that says so and offers the way out, instead
    // of an accordion list that is simply empty.
    if (emptyRef.current) emptyRef.current.hidden = total !== 0;
    if (emptyTitleRef.current) {
      emptyTitleRef.current.textContent = needle
        ? t("filter.emptyQuery", { query: query.trim() })
        : t("filter.emptySeverity");
    }
  }, [query, severities, active, t]);

  const toggleSeverity = useCallback((severity: Severity) => {
    setSeverities((current) =>
      current.includes(severity)
        ? current.filter((s) => s !== severity)
        : [...current, severity],
    );
  }, []);

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:max-w-xs w-full">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <label htmlFor={inputId} className="sr-only">
            {t("filter.label")}
          </label>
          <Input
            id={inputId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("filter.placeholder")}
            className="h-10 bg-card pl-9 pr-8 text-foreground focus-visible:border-foreground/35"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("filter.clear")}
              // The after: overlay widens the tap area to 44px without growing
              // the 24px box, which has to stay inside the h-9 field. Same
              // pattern as components/scanner/inline-auth-form.tsx.
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground after:absolute after:-inset-2.5 hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Severity filters carry their own severity colour, not the brand
            blue they used to share. Five identical chips that all turned the
            same blue asked the reader to translate a word into a colour that
            every row underneath is already using, on the one control whose
            entire subject is that colour. Off, the dot alone carries it; on,
            the chip takes the full tone the matching pills use.

            Inline style rather than Tailwind classes because the severity is
            dynamic: `bg-[hsl(var(--severity-critical))]/12` built from a
            template string is invisible to the class scanner. The vars hold
            space-separated HSL triplets, so `hsl(var(--x) / 0.12)` is valid
            and stays theme-aware. Same idiom as SeverityPill in
            lib/seo/seo-ui.tsx. */}
        <div className="flex flex-wrap gap-1.5">
          {SEVERITIES.map((severity) => {
            const on = severities.includes(severity);
            const v = `var(--severity-${severity})`;
            return (
              <button
                key={severity}
                type="button"
                onClick={() => toggleSeverity(severity)}
                aria-pressed={on}
                style={
                  on
                    ? {
                        color: `hsl(${v})`,
                        backgroundColor: `hsl(${v} / 0.12)`,
                        borderColor: `hsl(${v} / 0.4)`,
                      }
                    : undefined
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 h-8 text-xs transition-colors",
                  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  !on &&
                    "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: `hsl(${v})` }}
                />
                {severityLabel(severity)}
              </button>
            );
          })}
        </div>
      </div>

      <p
        ref={statusRef}
        className="mt-3 text-sm text-muted-foreground"
        aria-live="polite"
      >
        {t("filter.idle")}
      </p>

      <div ref={rootRef} className="mt-4 space-y-2.5">
        {children}
      </div>

      <div
        ref={emptyRef}
        hidden
        className="mt-4 rounded-xl border border-border bg-card px-5 py-9 text-center"
      >
        <p ref={emptyTitleRef} className="font-semibold text-foreground" />
        <p className="mx-auto mt-1.5 max-w-[46ch] text-sm text-muted-foreground">
          {t("filter.emptyBody", { app: APP_NAME })}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery("");
              setSeverities([]);
            }}
          >
            {t("filter.clearSearch")}
          </Button>
          <Button asChild variant="outline" size="sm">
            <a
              href={`https://github.com/${APP_REPO}/issues/new?template=detector.md`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("propose")}
            </a>
          </Button>
        </div>
      </div>
    </div>
  );
}
