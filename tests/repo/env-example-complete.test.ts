import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY, isSettingKey } from "@/lib/config/registry";

// .env.example lists what the admin panel cannot change, and nothing else.
const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const named = new Set(
  Array.from(
    read(".env.example").matchAll(/^(?:# )?([A-Z0-9][A-Z0-9_]+)=/gm),
    (m) => m[1],
  ),
);

// Editable in the panel, but the environment is still needed.
const KEPT = [
  // Break glass: middleware.ts reads it when the database is down.
  "MAINTENANCE_MODE",
  // The saved row never reaches links that carry a token.
  "APP_URL",
];

const editable = (key: string) =>
  isSettingKey(key) &&
  SETTINGS_REGISTRY[key].tier === "runtime" &&
  !KEPT.includes(key);

// Still read from an older .env: an old name for the support address, which is
// set in the panel, and one that nothing uses.
const RETIRED = new Set(["NEXT_PUBLIC_SUPPORT_EMAIL", "CONTACT_EMAIL"]);

// Set by a host or a tool, not by an operator.
const PLATFORM = new Set(
  (
    "NODE_ENV NEXT_RUNTIME NEXT_PHASE NEXT_MANUAL_SIG_HANDLE VERCEL NETLIFY " +
    "AWS_LAMBDA_FUNCTION_NAME PGHOST CI FORCE_COLOR NO_COLOR GITHUB_STEP_SUMMARY " +
    "HOSTNAME CHECKS_COMPILE_ROOT NODE_OPTIONS"
  ).split(" "),
);

function sources(entry: string): string[] {
  if (/\.(tsx?|mjs|js)$/.test(entry)) return [entry];
  return readdirSync(path.join(ROOT, entry), { withFileTypes: true }).flatMap(
    (child) => {
      const rel = `${entry}/${child.name}`;
      // Scanner packs and docs pages print sample code for other people's apps.
      if (rel === "lib/scanner/packs" || rel === "app/docs") return [];
      if (child.isDirectory()) return sources(rel);
      return /\.(tsx?|mjs|js)$/.test(child.name) ? [rel] : [];
    },
  );
}

/** Every variable the code reads by name, plus the ones read through a table. */
function readByTheCode(): Set<string> {
  const keys = new Set<string>();
  const roots = [
    "app",
    "components",
    "lib",
    "scripts",
    "instrumentation.ts",
    "middleware.ts",
    "server.mjs",
    "next.config.mjs",
  ];
  for (const file of roots.flatMap(sources)) {
    for (const m of read(file).matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) {
      if (!m[1].endsWith("_")) keys.add(m[1]);
    }
  }
  for (const m of read("lib/config/env.ts").matchAll(
    /^ {2}([A-Z][A-Z0-9_]+):/gm,
  )) {
    keys.add(m[1]);
  }
  for (const setting of Object.values(SETTINGS_REGISTRY)) {
    if ("env" in setting) keys.add(setting.env);
  }
  return keys;
}

describe(".env.example", () => {
  it("names nothing the admin panel can change", () => {
    expect([...named].filter(editable)).toEqual([]);
  });

  it("names every other variable the code reads", () => {
    const keys = readByTheCode();
    expect(keys).toContain("DATABASE_URL");
    expect(
      [...keys].filter(
        (key) =>
          !named.has(key) &&
          !editable(key) &&
          !PLATFORM.has(key) &&
          !RETIRED.has(key) &&
          // Fallback spellings of the two tokens, described in prose.
          !/^NEXT_PUBLIC_(GOOGLE|BING)_SITE_VERIFICATION$/.test(key),
      ),
    ).toEqual([]);
  });

  it("points everything else at the admin panel", () => {
    expect(read(".env.example")).toContain(
      "Everything else is under Admin > Settings",
    );
  });
});
