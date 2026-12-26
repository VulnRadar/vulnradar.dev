/**
 * Words built from an id at runtime: every id has a message, and the English
 * ones still say what the server-side tables say.
 */
import { describe, expect, it } from "vitest";
import en from "@/lib/i18n/messages/en/adminSystem.json";
import { V3_SUNSET_STAGES } from "@/lib/email/campaigns";
import { FAILURE_KIND_LABELS } from "@/lib/scanner/failure-kinds";

describe("adminSystem messages built from ids", () => {
  it("words every failure kind as failure-kinds.ts does", () => {
    expect(en.queue.kind).toMatchObject(FAILURE_KIND_LABELS);
  });

  it("words every sunset stage as campaigns.ts does", () => {
    for (const stage of V3_SUNSET_STAGES) {
      expect(en.apiKeys.stage[stage.id]).toMatchObject({
        label: stage.label,
        when: stage.when,
        confirmTitle: `Send the ${stage.label.toLowerCase()}?`,
      });
    }
  });
});
