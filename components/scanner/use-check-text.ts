"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import {
  checkText,
  loadCheckWords,
  type CheckWords,
} from "@/lib/i18n/check-text/load";

/** What this page has fetched, so the second list is right from the start. */
const fetched = new Map<string, CheckWords>();
const NONE: CheckWords = {};

/**
 * Puts a check's title or description into the reader's language. English
 * until the words are here, and for a text nobody has translated.
 */
export function useCheckText(): (english: string) => string {
  const locale = useLocale();
  const [, arrived] = useState("");
  const words = fetched.get(locale) ?? NONE;

  useEffect(() => {
    if (fetched.has(locale)) return;
    let current = true;
    loadCheckWords(locale)
      .then((loaded) => {
        fetched.set(locale, loaded);
        if (current) arrived(locale);
      })
      .catch((error) => console.error("Check words did not load:", error));
    return () => {
      current = false;
    };
  }, [locale]);

  return useCallback((english) => checkText(words, english), [words]);
}
