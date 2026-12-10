import { afterEach, describe, expect, it, vi } from "vitest";
import { requestResetLink } from "@/components/auth/forgot-password-form";

/**
 * The one forgot-password request, shared by /forgot-password and the
 * Google-removed notice on /login, so the two cannot word a failure apart.
 */

afterEach(() => vi.unstubAllGlobals());

describe("requestResetLink", () => {
  it("posts the trimmed lower-case address and returns it", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestResetLink("  Sam@Example.com ")).resolves.toEqual({
      ok: true,
      email: "sam@example.com",
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      email: "sam@example.com",
    });
  });

  it("uses the server's message, then a fallback for an empty body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: "Slow down" }),
      }),
    );
    expect(await requestResetLink("a@b.co")).toEqual({
      ok: false,
      error: "Slow down",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => {
          throw new Error("empty");
        },
      }),
    );
    expect(await requestResetLink("a@b.co")).toEqual({
      ok: false,
      error: "That request was refused. Wait a minute and send it again.",
    });
  });

  it("reports an unreachable server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await requestResetLink("a@b.co")).toEqual({
      ok: false,
      error: "Could not reach the server. Check your connection, then retry.",
    });
  });
});
