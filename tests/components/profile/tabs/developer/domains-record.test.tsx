// @vitest-environment jsdom
/**
 * The DNS record is shown as Type, Name and Value, each with its own copy
 * button, so the name cannot end up in the value field of a DNS panel.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 } }),
}));

import "../../../../_helpers/dom";
import { DomainsSection } from "@/components/profile/tabs/developer/domains-section";

const VALUE = `vulnradar-verify=${"c".repeat(64)}`;
const NAME = "_vulnradar-verify.example.com";

afterEach(() => vi.unstubAllGlobals());

describe("domain DNS record", () => {
  it("shows three labelled fields that each copy their own value", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              domains: [
                {
                  id: 3,
                  domain: "example.com",
                  user_id: 7,
                  team_id: null,
                  status: "reverify_failed",
                  verification_method: "dns_txt",
                  created_at: "2026-11-01T00:00:00Z",
                  verified_at: null,
                  last_checked_at: null,
                  last_check_error: null,
                  verificationRecordName: NAME,
                  verificationRecordValue: VALUE,
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    render(<DomainsSection setError={vi.fn()} setSuccess={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "DNS record" }));

    const labels = [...document.querySelectorAll("dt")].map(
      (dt) => dt.textContent,
    );
    expect(labels.slice(0, 3)).toEqual(["Type", "Name", "Value"]);
    for (const [button, copied] of [
      ["Copy record type", "TXT"],
      ["Copy record name", NAME],
      ["Copy record value", VALUE],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: button }));
      await vi.waitFor(() =>
        expect(writeText).toHaveBeenLastCalledWith(copied),
      );
    }
  });

  it("keeps the record and the token file readable once the domain is verified", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              domains: [
                {
                  id: 3,
                  domain: "example.com",
                  user_id: 7,
                  team_id: null,
                  status: "verified",
                  verification_method: "dns_txt",
                  created_at: "2026-11-01T00:00:00Z",
                  verified_at: "2026-11-02T00:00:00Z",
                  last_checked_at: null,
                  last_check_error: null,
                  verificationRecordName: NAME,
                  verificationRecordValue: VALUE,
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    render(<DomainsSection setError={vi.fn()} setSuccess={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Verification" }),
    );

    expect(screen.getByText("Token file (HTTPS)")).toBeTruthy();
    expect(
      screen.getByText(`/.well-known/vulnradar-verify/${"c".repeat(64)}`),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Verify now" })).toBeNull();
  });
});
