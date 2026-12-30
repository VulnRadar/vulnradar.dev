import { describe, it, expect } from "vitest";
import { getCheckDef } from "@/lib/scanner/registry";

/**
 * Checks that read a clue in the page's code and cannot see whether it is
 * exploitable. They were rated critical or high for the worst case instead of
 * for what they prove.
 */
describe("a clue is not rated as the worst case behind it", () => {
  it.each([
    ["jwt-in-url", "medium"],
    ["env-file-reference", "medium"],
    ["aws-metadata-reference", "medium"],
    ["insecure-form-submission", "high"],
    ["postmessage-star-origin", "medium"],
    ["code-jquery-html", "low"],
    ["cross-site-websocket", "info"],
  ])("%s is %s", (id, severity) => {
    expect(getCheckDef(id)?.severity).toBe(severity);
  });
});
