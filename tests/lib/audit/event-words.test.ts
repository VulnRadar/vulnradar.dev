import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KNOWN_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";
import { BACKGROUND_WORKERS } from "@/lib/admin/worker-registry";
import { PLATFORM_AUDIT_EVENTS } from "@/lib/audit/registry";
import adminSystem from "@/lib/i18n/messages/en/adminSystem.json";

/**
 * The audit log shows each event in the reader's language, from the adminEvents
 * messages. The registries stay the source of the English, so the English
 * messages are written from them: after adding or renaming an event, run this
 * file with UPDATE_AUDIT_WORDS=1 and translate what is new.
 */
const FILE = "lib/i18n/messages/en/adminEvents.json";

/** "boot.started" sits at boot > started, as next-intl reads a key. */
function nested(entries: [string, string][]) {
  const out: Record<string, unknown> = {};
  for (const [name, text] of entries) {
    const path = name.split(".");
    const last = path.pop()!;
    let at = out;
    for (const step of path) {
      at = (at[step] ??= {}) as Record<string, unknown>;
      if (typeof at !== "object") throw new Error(`${name} is under an event`);
    }
    if (last in at) throw new Error(`${name} is there twice`);
    at[last] = text;
  }
  return out;
}

const platform = Object.entries(PLATFORM_AUDIT_EVENTS);

describe("the audit log's words", () => {
  it("hold every event's name and sentence, in English as registered", () => {
    const words = JSON.parse(readFileSync(FILE, "utf8"));
    const wanted = {
      ...words,
      labels: nested([
        ...Object.entries(KNOWN_AUDIT_ACTIONS).map(
          ([name, def]) => [name, def.label] as [string, string],
        ),
        ...platform.map(([name, def]) => [name, def.label] as [string, string]),
      ]),
      sentences: nested(
        platform.map(([name, def]) => [name, def.sentence] as [string, string]),
      ),
    };
    if (process.env.UPDATE_AUDIT_WORDS) {
      writeFileSync(FILE, `${JSON.stringify(wanted, null, 2)}\n`);
      return;
    }
    expect(words).toEqual(wanted);
  });

  it("name every background worker", () => {
    expect(Object.values(adminSystem.health.workerNames).sort()).toEqual(
      BACKGROUND_WORKERS.map((w) => w.label).sort(),
    );
  });
});
