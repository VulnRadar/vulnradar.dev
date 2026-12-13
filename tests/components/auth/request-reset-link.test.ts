import { afterEach, describe, expect, it, vi } from "vitest";
import { requestResetLink } from "@/components/auth/forgot-password-form";
import { authT } from "./_intl";

const t = authT();

/**
 * The one forgot-password request, shared by /forgot-password and the
 * Google-removed notice on /login, so the two cannot word a failure apart.
 */

afterEach(() => vi.unstubAllGlobals());

describe("requestResetLink", () => {
  it("posts the trimmed lower-case address and returns it", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestResetLink("  Sam@Example.com ", t)).resolves.toEqual({
      ok: true,
      email: "sam@example.com",
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      email: "sam@example.com",
    });
  });

  it("words a refusal by its status, never by the server's English", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ error: "Slow down" }),
      }),
    );
    expect(await requestResetLink("a@b.co", t)).toEqual({
      ok: false,
      error: "Too many attempts. Wait a few minutes and try again.",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => {
          throw new Error("empty");
        },
      }),
    );
    expect(await requestResetLink("a@b.co", t)).toEqual({
      ok: false,
      error: "That request was refused. Wait a minute and send it again.",
    });
  });

  it("says the same thing in German", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500 }),
    );
    expect(await requestResetLink("a@b.co", authT("de"))).toEqual({
      ok: false,
      error:
        "Auf unserer Seite ist etwas schiefgelaufen. Versuche es gleich noch einmal.",
    });
  });

  it("reports an unreachable server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await requestResetLink("a@b.co", t)).toEqual({
      ok: false,
      error: "Could not reach the server. Check your connection, then retry.",
    });
  });
});
