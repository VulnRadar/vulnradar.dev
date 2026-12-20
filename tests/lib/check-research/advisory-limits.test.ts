import { describe, expect, it } from "vitest";
import {
  cleanReferences,
  cleanText,
  TITLE_MAX,
} from "@/lib/check-research/advisory";
import {
  MAX_CHECK_ID_LENGTH,
  parseVersionCheck,
} from "@/lib/scanner/version-check-schema";
import { nginxCheck } from "../scanner/_version-check-sample";

describe("an advisory field copied into a version check", () => {
  it("fits when it is as long as the advisory shape lets it be", () => {
    const [reference] = cleanReferences([
      `https://example.test/${"a".repeat(2000)}`,
      `https://example.test/${"b".repeat(400)}`,
    ]);
    expect(reference.length).toBeLessThanOrEqual(500);
    const parsed = parseVersionCheck(
      nginxCheck({
        title: cleanText("t ".repeat(400), TITLE_MAX),
        references: [reference],
      }),
    );
    expect(parsed).toMatchObject({ ok: true });
  });

  it("drops a reference the definition would refuse", () => {
    expect(
      cleanReferences([`https://example.test/${"a".repeat(600)}`]),
    ).toEqual([]);
  });

  it("takes an id as long as instance_checks.check_id does", () => {
    const id = `instance-${"a".repeat(MAX_CHECK_ID_LENGTH - 9)}`;
    expect(id).toHaveLength(MAX_CHECK_ID_LENGTH);
    expect(parseVersionCheck(nginxCheck({ id }))).toMatchObject({ ok: true });
    expect(parseVersionCheck(nginxCheck({ id: `${id}a` }))).toMatchObject({
      ok: false,
    });
  });
});
