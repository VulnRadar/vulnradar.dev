// lib/config/registry.ts as data, for the AI knowledge file.
//
// SETTINGS_REGISTRY is the one description of every value an operator can
// change: its tier, type, group, label, help text and bounds. /docs/config
// renders it as tables at request time, which is invisible to a compiler that
// only reads source, so the assistant could not say what a setting does or what
// range it accepts. This reads the registry text with the same scanner the docs
// compiler uses, resolves each default from the CONFIG_* constant it names, and
// leaves a default it cannot resolve marked as computed rather than invented.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  createResolver,
  evaluate,
  scanBalanced,
  splitTopLevel,
} from "./docs-source.mjs";

const MARKER = "export const SETTINGS_REGISTRY = {";

/** The group names in the order the SettingGroup type lists them, which is the admin tab order. */
function groupOrder(src) {
  const m = /export type SettingGroup =([^;]+);/.exec(src);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((g) => g[1]) : [];
}

function entryKey(part) {
  // Comments before the key are skipped by hand: one regex for "any run of
  // comments" backtracks exponentially on a run of /* */ pairs.
  let i = 0;
  for (;;) {
    while (i < part.length && /\s/.test(part[i])) i++;
    if (part.startsWith("//", i)) {
      const nl = part.indexOf("\n", i);
      if (nl === -1) return null;
      i = nl + 1;
    } else if (part.startsWith("/*", i)) {
      const close = part.indexOf("*/", i + 2);
      if (close === -1) return null;
      i = close + 2;
    } else break;
  }
  const m = /^(?:"([^"]+)"|([A-Za-z0-9_]+))\s*:\s*\{/.exec(part.slice(i));
  return m ? { key: m[1] ?? m[2], bodyStart: i + m[0].length - 1 } : null;
}

/**
 * Every registry entry: { key, tier, type, group, label, help, min?, max?,
 * options?, env?, secret?, superAdminOnly?, default, computed }.
 */
export function readSettings(root, resolver = createResolver(root)) {
  const file = join(root, "lib", "config", "registry.ts");
  const src = readFileSync(file, "utf8");
  const open = src.indexOf(MARKER) + MARKER.length - 1;
  if (open < MARKER.length)
    throw new Error("SETTINGS_REGISTRY not found in lib/config/registry.ts");
  const close = scanBalanced(src, open);
  if (close === -1) throw new Error("SETTINGS_REGISTRY is not balanced");

  const ctx = resolver.scopeFor(file);
  const settings = [];
  for (const part of splitTopLevel(src.slice(open + 1, close))) {
    const head = entryKey(part);
    if (!head) continue;
    const entry = evaluate(part.slice(head.bodyStart), ctx);
    if (!entry || typeof entry !== "object") {
      throw new Error(`SETTINGS_REGISTRY.${head.key} could not be read`);
    }
    settings.push({
      key: head.key,
      ...entry,
      computed: entry.default === undefined,
    });
  }
  return { settings, groups: groupOrder(src) };
}

function formatDefault(setting) {
  if (setting.secret) return "a secret, never shown";
  if (setting.computed) return "computed at runtime";
  if (setting.default === "") return "empty";
  return typeof setting.default === "string"
    ? `"${setting.default}"`
    : String(setting.default);
}

/** One "### Settings: <group>" section per group, as markdown lines. */
export function renderSettings(root, resolver) {
  const { settings, groups } = readSettings(root, resolver);
  const lines = [];
  const order = [...new Set([...groups, ...settings.map((s) => s.group)])];
  for (const group of order) {
    const inGroup = settings.filter((s) => s.group === group);
    if (inGroup.length === 0) continue;
    lines.push(`### Settings: ${group}`);
    for (const s of inGroup) {
      const facts = [
        `${s.tier} tier`,
        s.type,
        `default ${formatDefault(s)}`,
        s.min !== undefined ? `min ${s.min}` : null,
        s.max !== undefined ? `max ${s.max}` : null,
        s.options ? `one of ${s.options.join(", ")}` : null,
        s.env ? `env ${s.env}` : null,
        s.superAdminOnly ? "super admin only" : null,
      ].filter(Boolean);
      lines.push(`- \`${s.key}\` (${facts.join("; ")}): ${s.label}. ${s.help}`);
    }
    lines.push("");
  }
  return { lines, settings };
}
