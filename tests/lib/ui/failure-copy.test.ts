import { describe, it, expect } from "vitest";
import { networkFailure, serverFailure } from "@/lib/ui/failure-copy";

/**
 * ux-copy-16: "Failed to delete account." left the reader unable to tell
 * whether the account was gone. Both helpers say that nothing changed.
 */
describe("networkFailure", () => {
  it("says the action did not happen and to try again", () => {
    const text = networkFailure("the subscription was not cancelled");
    expect(text).toBe(
      "Could not reach the server, so the subscription was not cancelled. Check your connection and try again.",
    );
    expect(text).toContain("not");
    expect(text.toLowerCase()).toContain("try again");
  });
});

describe("serverFailure", () => {
  it("leads with what did not change and carries the server's own sentence", () => {
    expect(serverFailure("your key was not revoked", "Key not found")).toBe(
      "Your key was not revoked: Key not found",
    );
  });

  it("still says what did not change when the server sent no message", () => {
    for (const message of [undefined, null, "", "   "]) {
      expect(serverFailure("your account was not deleted", message)).toBe(
        "Your account was not deleted. Try again.",
      );
    }
  });
});
