/**
 * Where Admin Settings prints a row's help: under the label, or behind an
 * InfoHint beside it.
 *
 * The page printed all 238 rendered help blocks (34,018 characters) as
 * paragraphs. The rule moves the long ones that only explain a number or a
 * string behind a hint, and keeps the incident switches and every switch's
 * consequence on the page.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import en from "@/lib/i18n/messages/en/adminSystem.json";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import {
  FIELDS_BY_GROUP,
  SETTINGS_TABS,
  SETTING_HELP_INLINE_MAX,
  buildSettingBlocks,
  settingHelpPlacement,
  type HelpPlacement,
} from "@/components/admin/features/settings-registry-utils";
import type { SettingDefinition, SettingKey } from "@/lib/config/registry";

const help = (n: number) => "x".repeat(n);

describe("settingHelpPlacement", () => {
  it("keeps help of exactly 110 characters inline and hints 111", () => {
    expect(SETTING_HELP_INLINE_MAX).toBe(110);
    const base = { group: "Scanning", type: "int" };
    expect(settingHelpPlacement({ ...base, help: help(110) })).toBe("inline");
    expect(settingHelpPlacement({ ...base, help: help(111) })).toBe("hint");
    expect(settingHelpPlacement({ ...base, help: "" })).toBe("inline");
  });

  it("keeps Operations help inline at any length", () => {
    expect(
      settingHelpPlacement({
        group: "Operations",
        type: "string",
        help: help(600),
      }),
    ).toBe("inline");
  });

  it("keeps a switch's help inline at any length", () => {
    expect(
      settingHelpPlacement({ group: "Billing", type: "bool", help: help(600) }),
    ).toBe("inline");
  });
});

interface RenderedHelp {
  tab: string;
  text: string;
  placement: HelpPlacement;
}

/** The help strings each tab renders, the way the page builds them. */
function renderedHelp(): RenderedHelp[] {
  const out: RenderedHelp[] = [];
  for (const tab of SETTINGS_TABS) {
    const keys = FIELDS_BY_GROUP[tab].map(([k]) => k);
    const entry = (k: SettingKey) => SETTINGS_REGISTRY[k] as SettingDefinition;
    for (const block of buildSettingBlocks(keys)) {
      if (block.kind === "field") {
        const def = entry(block.key);
        out.push({
          tab,
          text: def.help,
          placement: settingHelpPlacement(def),
        });
      } else if (block.kind === "rate") {
        const def = entry(block.limit);
        out.push({
          tab,
          text: def.help,
          placement: settingHelpPlacement(def),
        });
      } else {
        for (const metric of block.metrics) {
          out.push({
            tab,
            text: metric.help,
            placement: settingHelpPlacement({
              ...entry(metric.keys.FREE),
              help: metric.help,
            }),
          });
        }
      }
    }
  }
  return out;
}

describe("rendered help across the registry", () => {
  const rendered = renderedHelp();
  const inline = rendered.filter((r) => r.placement === "inline");
  const hinted = rendered.filter((r) => r.placement === "hint");

  it("puts every help string in exactly one place", () => {
    expect(inline.length + hinted.length).toBe(rendered.length);
    expect(rendered.length).toBeGreaterThan(0);
    for (const r of rendered) expect(["inline", "hint"]).toContain(r.placement);
  });

  it("never hints an Operations row or a short one", () => {
    for (const tab of SETTINGS_TABS) {
      if (tab !== "Operations") continue;
      expect(
        rendered.filter((r) => r.tab === tab && r.placement === "hint"),
      ).toEqual([]);
    }
    for (const r of hinted) {
      expect(r.text.length).toBeGreaterThan(SETTING_HELP_INLINE_MAX);
    }
  });

  // Headroom over today (12,940 and 21) for the entries config-runtime and
  // v4-projection-core add. A long help that lands inline pushes this up.
  it("keeps the printed help under its budget", () => {
    const chars = inline.reduce((n, r) => n + r.text.length, 0);
    expect(chars).toBeLessThanOrEqual(16_000);
  });

  it("keeps any one tab from carrying more than 40 hints", () => {
    for (const tab of SETTINGS_TABS) {
      const n = hinted.filter((r) => r.tab === tab).length;
      expect(n, tab).toBeLessThanOrEqual(40);
    }
  });
});

describe("the row components", () => {
  const read = (f: string) =>
    readFileSync(`components/admin/features/${f}`, "utf8");

  it("ask settingHelpPlacement instead of deciding on their own", () => {
    expect(read("settings-field.tsx")).toContain("settingHelpPlacement(");
    expect(read("settings-blocks.tsx")).toContain("settingHelpPlacement(");
  });

  it("render each help text in both places, so none is dropped", () => {
    const field = read("settings-field.tsx");
    expect(field.match(/\{def\.help\}/g)).toHaveLength(2);
    const blocks = read("settings-blocks.tsx");
    expect(blocks.match(/\{limitDef\.help\}/g)).toHaveLength(2);
    expect(blocks.match(/\{metric\.help\}/g)).toHaveLength(2);
  });

  it("names the subject in each hint's label", () => {
    expect(en.settings.about).toBe("About {name}");
    expect(read("settings-field.tsx")).toContain(
      't("about", { name: def.label })',
    );
    expect(read("settings-blocks.tsx")).toContain(
      't("about", { name: title })',
    );
    expect(read("settings-blocks.tsx")).toContain(
      't("about", { name: metric.label })',
    );
  });

  it("moves the Database Cleanup paragraph into the panel header hint", () => {
    const manager = read("system-settings-manager.tsx");
    expect(manager).toContain('label={t("cleanupAbout")}');
    expect(manager.match(/t\("cleanupHint"\)/g)).toHaveLength(1);
    expect(en.settings.cleanupAbout).toBe("About database cleanup");
    expect(en.settings.cleanupHint).toMatch(/^Cleans up expired reset tokens/);
  });
});
