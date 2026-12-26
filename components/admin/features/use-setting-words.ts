"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import {
  SETTINGS_REGISTRY,
  type SettingDefinition,
  type SettingKey,
} from "@/lib/config/registry";
import {
  translateDocsText,
  type DocsWords,
} from "@/lib/docs/translations/lookup";

/**
 * /docs/config lists every setting with its label and help, so its translation
 * is the settings page's too. Named one by one: importing the docs catalog
 * would give the admin panel every docs page in every language.
 */
const FILES: Record<string, () => Promise<{ default: DocsWords }>> = {
  de: () => import("@/lib/docs/translations/de/config.json"),
  es: () => import("@/lib/docs/translations/es/config.json"),
  fr: () => import("@/lib/docs/translations/fr/config.json"),
  ja: () => import("@/lib/docs/translations/ja/config.json"),
  "pt-BR": () => import("@/lib/docs/translations/pt-BR/config.json"),
};

const loaded = new Map<string, DocsWords>();

/** One setting's label and help in a language; English where it has none. */
export function translateSetting(
  key: SettingKey,
  words: DocsWords | undefined,
  locale: string,
): SettingDefinition {
  const def = SETTINGS_REGISTRY[key] as SettingDefinition;
  if (!words) return def;
  const word = (text: string) => translateDocsText(words, locale, text);
  // The docs name a runtime setting's variable after its help. The page shows
  // it under the label, so that last sentence goes.
  const help =
    def.tier === "runtime"
      ? word(`${def.help} Env var: ${key}.`)?.replace(
          new RegExp(`[^.。!?)」]*${key}[.。]$`),
          "",
        )
      : word(def.help);
  return {
    ...def,
    label: word(def.label) ?? def.label,
    help: help ?? def.help,
  };
}

/** Looks a setting up with its words in the reader's language. */
export function useSettingDef(): (key: SettingKey) => SettingDefinition {
  const locale = useLocale();
  const [, setReady] = useState(0);
  const words = loaded.get(locale);

  useEffect(() => {
    if (!FILES[locale] || loaded.has(locale)) return;
    let live = true;
    void FILES[locale]().then(
      (file) => {
        loaded.set(locale, file.default);
        if (live) setReady((n) => n + 1);
      },
      // The labels stay English, which is what they were.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [locale]);

  return useCallback(
    (key) => translateSetting(key, words, locale),
    [words, locale],
  );
}
