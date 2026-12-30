// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { ScamVerdict, ScanScamCheck } from "@/components/scanner/scam-verdict";
import { LinkCheckBox } from "@/components/tools/link-check-box";
import { getMessages } from "@/lib/i18n/messages";
import type { ScamCheck } from "@/lib/scanner/scam/verdict";

vi.mock("@/lib/config/client-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/client-constants")>()),
  TURNSTILE_ENABLED: false,
}));

const LINK = "https://shop-order.example/pay/sam?token=s3cret";
const RESULT = {
  verdict: "high-risk",
  reasons: [
    { id: "personalPayment", values: { method: "Cash App" } },
    { id: "registeredDays", values: { days: 25 } },
  ],
  notChecked: ["lists"],
  domain: "shop-order.example",
  chain: [{ address: "https://shop-order.example/pay/sam?...", status: 200 }],
  stopped: null,
  end: "https://shop-order.example/pay/sam?",
};
let reply: () => Response;
const fetchMock = vi.fn(async () => reply());

async function view(node: React.ReactNode, locale = "en") {
  const props = {
    locale,
    messages: await getMessages(locale as "en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>{node}</NextIntlClientProvider>,
  );
}
async function submit() {
  fireEvent.change(screen.getByLabelText("Link to check"), {
    target: { value: LINK },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check link" }));
}

beforeEach(() => {
  reply = () => Response.json(RESULT);
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("LinkCheckBox", () => {
  it("warns loudly and never links to the checked address", async () => {
    await view(<LinkCheckBox />);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Do not open the link, pay or sign in.",
    );
    screen.getByText("Registered 25 days ago.");
    screen.getByText("https://shop-order.example/pay/sam?...");
    const links = screen.getAllByRole("link") as HTMLAnchorElement[];
    expect(links.map((a) => a.href)).toEqual([
      "https://www.urlvoid.com/scan/shop-order.example/",
      "https://gridinsoft.com/online-virus-scanner/url/shop-order-example",
    ]);
    for (const a of links) {
      expect(a.target).toBe("_blank");
      expect(a.rel).toContain("noopener");
      expect(a.rel).toContain("noreferrer");
    }
  });

  it("offers a report under every result, and a correction under a warning", async () => {
    const first = await view(<LinkCheckBox />);
    await submit();
    await screen.findByRole("button", { name: "Report as a scam" });
    screen.getByRole("button", { name: "This isn't a scam" });
    first.unmount();
    reply = () => Response.json({ ...RESULT, verdict: "no-signs" });
    await view(<LinkCheckBox />);
    await submit();
    await screen.findByRole("button", { name: "Report as a scam" });
    expect(screen.queryByRole("button", { name: /isn't/ })).toBeNull();
  });

  it("sends the link in the body, not in the address", async () => {
    await view(<LinkCheckBox />);
    await submit();
    await screen.findByRole("alert");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/internal/link-check");
    expect(JSON.parse(String(init.body)).url).toBe(LINK);
  });

  it.each([
    [429, "RATE_LIMITED", "Too many checks for now. Try again later."],
    [
      400,
      "INVALID_REQUEST",
      "Enter a full web address, such as https://example.com.",
    ],
    [400, undefined, "The bot check did not pass. Try it again."],
    [500, undefined, "The check did not finish. Try again."],
  ])("explains a %s (%s)", async (status, code, words) => {
    reply = () => Response.json({ error: "x", code }, { status });
    await view(<LinkCheckBox />);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(words);
  });
});

describe("a scan's own check", () => {
  const check = (verdict: ScamCheck["verdict"]) => (
    <ScanScamCheck
      check={{ verdict, reasons: [], notChecked: [] }}
      link="https://shop.example/"
    />
  );
  it("takes a correction under a warning only", async () => {
    for (const verdict of ["known-scam", "high-risk", "be-careful"] as const) {
      const { unmount } = await view(check(verdict));
      expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
        "This isn't a scam",
      ]);
      unmount();
    }
    await view(check("no-signs"));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("ScamVerdict", () => {
  it("dates a staff decision", async () => {
    await view(
      <ScamVerdict
        check={{
          verdict: "known-scam",
          reasons: [
            {
              id: "staffConfirmed",
              values: { at: "2026-12-01T00:00:00.000Z" },
            },
          ],
          notChecked: [],
        }}
      />,
    );
    screen.getByText(/^Our staff confirmed this as a scam on .*2026\.$/);
  });

  it("names a list in the headline only when a list has the link", async () => {
    const staff = {
      id: "staffConfirmed" as const,
      values: { at: "2026-12-01T00:00:00.000Z" },
    };
    const listed = { id: "listed" as const, values: { source: "URLhaus" } };
    await view(
      <>
        <ScamVerdict
          check={{ verdict: "known-scam", reasons: [staff], notChecked: [] }}
        />
        <ScamVerdict
          check={{
            verdict: "known-scam",
            reasons: [staff, listed],
            notChecked: [],
          }}
        />
      </>,
    );
    screen.getByText("Our staff confirmed this as a scam");
    expect(
      screen.getAllByText("This link is on a list of harmful sites"),
    ).toHaveLength(1);
  });

  it("does not call a quiet page safe", async () => {
    await view(
      <ScamVerdict
        check={{ verdict: "no-signs", reasons: [], notChecked: [] }}
      />,
    );
    screen.getByText("No warning signs found");
    screen.getByText(/This does not prove the site is safe/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("has words for every reason, in every language", async () => {
    const { reason, notChecked } = (await getMessages("en"))
      .scamCheck as unknown as Record<string, Record<string, string>>;
    const check = {
      verdict: "be-careful",
      reasons: Object.keys(reason!).map((id) => ({
        id,
        values: {
          source: "A list",
          method: "crypto",
          brand: "PayPal",
          days: 1,
          years: 2,
          title: "Payment",
          count: 5,
          at: "2026-12-01T00:00:00.000Z",
        },
      })),
      notChecked: Object.keys(notChecked!),
    } as ScamCheck;
    for (const locale of ["en", "de", "es", "fr", "ja", "pt-BR"]) {
      const { container, unmount } = await view(
        <ScamVerdict check={check} />,
        locale,
      );
      expect(container.querySelectorAll("li")).toHaveLength(
        check.reasons.length + check.notChecked.length,
      );
      expect(container.textContent).not.toMatch(/scamCheck\.|[{}]/);
      unmount();
    }
  });
});
