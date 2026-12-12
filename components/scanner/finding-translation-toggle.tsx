"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Languages, Loader2 } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { API } from "@/lib/config/client-constants";
import { DEFAULT_LOCALE, LOCALE_NAMES, isLocale } from "@/lib/i18n/config";
import type { FindingTextFields } from "@/lib/i18n/finding-translation";

/**
 * Translations fetched on this page, by locale and check. Every finding of a
 * check shares the same text, so the second one shows straight away.
 */
const fetched = new Map<string, FindingTextFields>();

/** Forget what this page fetched. Tests only. */
export function _resetFindingTranslationsForTests(): void {
  fetched.clear();
}

export interface FindingTranslationToggleProps {
  checkId: string;
  /**
   * The translated fields to show in place of the English, or null for the
   * English. Mount the toggle with `key` set to the finding, so a new finding
   * starts in English.
   */
  onFieldsChange: (fields: FindingTextFields | null) => void;
  className?: string;
}

/**
 * "Show in Deutsch" beside a finding, for a reader whose language is not
 * English. The check's text is fetched once, swapped in through
 * onFieldsChange, and "Show original" puts the English back. Anything that
 * goes wrong leaves the English on screen and says so.
 */
export function FindingTranslationToggle({
  checkId,
  onFieldsChange,
  className,
}: FindingTranslationToggleProps) {
  const t = useTranslations("findingTranslation");
  const locale = useLocale();
  const [showing, setShowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!isLocale(locale) || locale === DEFAULT_LOCALE) return null;
  const cacheKey = `${locale}:${checkId}`;

  function display(fields: FindingTextFields) {
    setShowing(true);
    setFailed(false);
    onFieldsChange(fields);
  }

  async function translate() {
    const known = fetched.get(cacheKey);
    if (known) {
      display(known);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(API.FINDING_TRANSLATE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkId, locale }),
      });
      const data = (await res.json().catch(() => null)) as {
        fields?: FindingTextFields | null;
      } | null;
      if (!res.ok || !data?.fields) throw new Error("no translation");
      fetched.set(cacheKey, data.fields);
      display(data.fields);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function showOriginal() {
    setShowing(false);
    onFieldsChange(null);
  }

  const status = busy
    ? t("translating")
    : showing
      ? t("translated")
      : failed
        ? t("unavailable")
        : "";

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <button
        type="button"
        onClick={showing ? showOriginal : translate}
        disabled={busy}
        className={cn(
          "-my-1 inline-flex min-h-6 items-center gap-1 rounded-sm underline underline-offset-2 transition-colors hover:text-foreground disabled:opacity-60",
          focus.ring,
        )}
      >
        {busy ? (
          <Loader2 aria-hidden className="h-3 w-3 animate-spin" />
        ) : (
          <Languages aria-hidden className="h-3 w-3" />
        )}
        {showing
          ? t("showOriginal")
          : t("show", { language: LOCALE_NAMES[locale] })}
      </button>
      {/* Always mounted: a live region that appears with its text already
          inside is not announced, and the swap above changes the finding
          without a word otherwise. */}
      <span role="status">{status}</span>
    </div>
  );
}
