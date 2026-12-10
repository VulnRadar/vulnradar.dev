import { describe, expect, it } from "vitest";

import { TARGET_TYPES as UI_TARGET_TYPES } from "@/components/scanner/target-type";
import { TARGET_TYPES } from "@/lib/scanner/target-type";

import {
  CHOOSABLE_TARGET_TYPES,
  isChoosableTargetType,
  parseTargetTypeChoice,
} from "@/lib/scanner/target-type-choice";

describe("parseTargetTypeChoice", () => {
  it.each([[undefined], [null], ["auto"]])("reads %j as auto", (value) => {
    expect(parseTargetTypeChoice(value)).toEqual({
      ok: true,
      targetType: null,
    });
  });

  it.each(CHOOSABLE_TARGET_TYPES)("takes %s", (type) => {
    expect(parseTargetTypeChoice(type)).toEqual({ ok: true, targetType: type });
  });

  it.each([["unknown"], ["Website"], [""], ["toString"], [1], [{}]])(
    "refuses %j and lists what it takes",
    (value) => {
      const parsed = parseTargetTypeChoice(value);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toContain("auto");
        for (const type of CHOOSABLE_TARGET_TYPES) {
          expect(parsed.error).toContain(type);
        }
      }
    },
  );
});

describe("the type lists", () => {
  it("lets no one choose unknown, and the history filter still knows it", () => {
    expect(CHOOSABLE_TARGET_TYPES).not.toContain("unknown");
    expect(isChoosableTargetType("unknown")).toBe(false);
    expect(TARGET_TYPES).toEqual([...CHOOSABLE_TARGET_TYPES, "unknown"]);
  });
});

describe("the UI's own type list", () => {
  // components/scanner/target-type.ts keeps a client-side copy so the form,
  // the dialog and the history filter do not import the classifier.
  it("is exactly what the API accepts", () => {
    expect([...UI_TARGET_TYPES].sort()).toEqual(
      [...CHOOSABLE_TARGET_TYPES].sort(),
    );
  });
});
