import { describe, expect, it } from "vitest";
import { translateSetting } from "@/components/admin/features/use-setting-words";
import { SETTINGS_REGISTRY, type SettingKey } from "@/lib/config/registry";
import de from "@/lib/docs/translations/de/config.json";
import es from "@/lib/docs/translations/es/config.json";
import fr from "@/lib/docs/translations/fr/config.json";
import ja from "@/lib/docs/translations/ja/config.json";
import ptBR from "@/lib/docs/translations/pt-BR/config.json";

/**
 * The admin settings page takes its words from the translation of /docs/config.
 * A setting added without translating that page shows English among the rest.
 */
const KEYS = Object.keys(SETTINGS_REGISTRY) as SettingKey[];

describe.each(Object.entries({ de, es, fr, ja, "pt-BR": ptBR }))(
  "settings in %s",
  (locale, words) => {
    const shown = KEYS.map((key) => ({
      key,
      english: SETTINGS_REGISTRY[key],
      def: translateSetting(key, words, locale),
    }));

    it("have a translated help", () => {
      expect(
        shown.filter((s) => s.def.help === s.english.help).map((s) => s.key),
      ).toEqual([]);
    });

    it("do not end in the docs' line about the variable", () => {
      expect(
        shown
          .filter(
            (s) =>
              s.def.help.trim() === "" ||
              (s.def.help.includes(s.key) && !s.english.help.includes(s.key)),
          )
          .map((s) => s.key),
      ).toEqual([]);
    });
  },
);

it("a language with no file keeps the English", () => {
  expect(translateSetting(KEYS[0], undefined, "de")).toBe(
    SETTINGS_REGISTRY[KEYS[0]],
  );
});
