import { it, expect, afterAll, beforeEach, vi } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration, unique } from "./_db";

/**
 * lib/i18n/finding-translation.ts against the real boot schema. The model is
 * faked; Postgres is not.
 *
 * What a faked pool cannot say: that the INSERT the module writes matches the
 * table's columns and conflict target, that the read finds the row by check,
 * locale and English source, that a second fill for the same source keeps the
 * first one's words (a stored translation is never regenerated), and that a
 * changed English source is a separate row.
 */

const mockComplete = vi.fn();
vi.mock("@/lib/ai/complete", () => ({
  completeShortText: (...args: unknown[]) => mockComplete(...args),
}));
vi.mock("@/lib/ai/verify-findings", () => ({
  resolveServerEndpoint: async () => ({
    baseUrl: "https://api.example/v1",
    apiKey: "k",
    model: "integration-model",
  }),
}));

const { generateFindingTranslation, readCachedFindingTranslation, sourceHash } =
  await import("@/lib/i18n/finding-translation");

const checks: string[] = [];

const ENGLISH = {
  title: "Missing header",
  description: "The header is not sent.",
  riskImpact: "Browsers fall back to HTTP.",
  explanation: "The header tells browsers to use HTTPS.",
  fixSteps: ["Send the header."],
};

const german = (title: string) => ({
  title,
  description: "Der Header wird nicht gesendet.",
  riskImpact: "Browser fallen auf HTTP zurück.",
  explanation: "Der Header weist Browser an, HTTPS zu nutzen.",
  fixSteps: ["Den Header senden."],
});

beforeEach(() => {
  mockComplete.mockReset();
});

describeIntegration("finding translations against the schema", () => {
  afterAll(async () => {
    if (checks.length > 0) {
      await pool.query(
        "DELETE FROM finding_translations WHERE check_id = ANY($1)",
        [checks],
      );
    }
  });

  it("stores a translation and reads it back by check, locale and source", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    const hash = sourceHash(ENGLISH);
    mockComplete.mockResolvedValue(JSON.stringify(german("Fehlt")));

    expect(
      await generateFindingTranslation(checkId, ENGLISH, "de", hash),
    ).toEqual(german("Fehlt"));
    expect(await readCachedFindingTranslation(checkId, "de", hash)).toEqual(
      german("Fehlt"),
    );
    expect(await readCachedFindingTranslation(checkId, "fr", hash)).toBeNull();

    const { rows } = await pool.query(
      "SELECT model FROM finding_translations WHERE check_id = $1",
      [checkId],
    );
    expect(rows).toEqual([{ model: "integration-model" }]);
  });

  it("keeps the first translation when a second fill races it", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    const hash = sourceHash(ENGLISH);
    mockComplete
      .mockResolvedValueOnce(JSON.stringify(german("Erste")))
      .mockResolvedValueOnce(JSON.stringify(german("Zweite")));

    await generateFindingTranslation(checkId, ENGLISH, "de", hash);
    const second = await generateFindingTranslation(
      checkId,
      ENGLISH,
      "de",
      hash,
    );
    expect(second?.title).toBe("Erste");
    expect(
      (await readCachedFindingTranslation(checkId, "de", hash))?.title,
    ).toBe("Erste");
  });

  it("misses the cache once the English changes, and stores the new source beside the old", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    const edited = { ...ENGLISH, title: "Missing security header" };
    mockComplete.mockResolvedValue(JSON.stringify(german("Fehlt")));
    await generateFindingTranslation(
      checkId,
      ENGLISH,
      "de",
      sourceHash(ENGLISH),
    );

    expect(
      await readCachedFindingTranslation(checkId, "de", sourceHash(edited)),
    ).toBeNull();
    await generateFindingTranslation(checkId, edited, "de", sourceHash(edited));

    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM finding_translations WHERE check_id = $1",
      [checkId],
    );
    expect(rows[0].n).toBe(2);
  });
});
