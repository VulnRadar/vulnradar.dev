"use client";

import { createContext, useCallback, useContext } from "react";
import { lookupDocsText, type DocsWords } from "@/lib/docs/translations/lookup";
import type { TocItem } from "./docs-types";

export interface DocsContextType {
  activeSection: string;
  setActiveSection: (section: string) => void;
  /** The current page's contents, straight from the registry. */
  tocItems: TocItem[];
  openSearch: () => void;
  /** The frame in the reader's language. Absent in English. */
  words?: DocsWords;
}

export const DocsContext = createContext<DocsContextType>({
  activeSection: "",
  setActiveSection: () => {},
  tocItems: [],
  openSearch: () => {},
});

export function useDocsContext() {
  return useContext(DocsContext);
}

/**
 * The words of the docs components themselves, by their English text:
 * `t("On this page")`, `t("Link to {title}", { title })`. Pass the text as a
 * literal: the extractor and the test that every language has it read it from
 * the source.
 */
export function useDocsText() {
  const { words } = useDocsContext();
  return useCallback(
    (english: string, values: Record<string, string | number> = {}) => {
      const text = english.trim();
      const translated = (words && lookupDocsText(words, text)) ?? text;
      return english
        .replace(text, () => translated)
        .replace(/\{(\w+)\}/g, (slot, name) => String(values[name] ?? slot));
    },
    [words],
  );
}
