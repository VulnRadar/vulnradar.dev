// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { In } from "../shared/_intl";
import { ScamReportActions } from "@/components/scanner/scam-report";
import { LOCALES } from "@/lib/i18n/config";

const m = vi.hoisted(() => ({ turnstile: false }));
vi.mock("@/lib/config/client-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/client-constants")>()),
  get TURNSTILE_ENABLED() {
    return m.turnstile;
  },
}));
vi.mock("@/components/shared/turnstile-widget", () => ({
  TurnstileWidget: ({ onVerify }: { onVerify: (t: string) => void }) => (
    <button type="button" onClick={() => onVerify("tok")}>
      pass the bot check
    </button>
  ),
}));

const LINK = "https://sam:pw@shop.example/a?token=s3cret#s3cret";
let reply: () => Response;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => reply());
const body = () => JSON.parse(String(fetchMock.mock.calls[0]![1].body));

const show = () =>
  render(
    <In>
      <ScamReportActions link={LINK} kinds={["scam", "not-scam"]} />
    </In>,
  );
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const send = () => screen.getByRole("button", { name: "Send report" });

beforeEach(() => {
  m.turnstile = false;
  reply = () => Response.json({ received: true });
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ScamReportActions", () => {
  it("sends the link without its secrets, the type and the note, then says thank you", async () => {
    show();
    click("Report as a scam");
    screen.getByText("https://shop.example/a");
    expect(screen.queryByRole("link")).toBeNull();
    expect(send()).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("What kind of scam is it?"), {
      target: { value: "fake-shop" },
    });
    fireEvent.change(screen.getByLabelText("What happened? (optional)"), {
      target: { value: "Never arrived." },
    });
    fireEvent.click(send());
    await screen.findByText(
      "Thank you. Our staff will look at it. Nothing changes until they have.",
    );
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/internal/scam-report");
    expect(body()).toEqual({
      kind: "scam",
      url: "https://shop.example/a?",
      type: "fake-shop",
      note: "Never arrived.",
      turnstileToken: null,
    });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks no type for a wrong warning", async () => {
    show();
    click("This isn't a scam");
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(body()).not.toHaveProperty("type");
  });

  it("waits for the bot check, and asks for a new one after a failure", async () => {
    m.turnstile = true;
    reply = () => Response.json({ error: "x" }, { status: 400 });
    show();
    click("This isn't a scam");
    expect(send()).toHaveProperty("disabled", true);
    click("pass the bot check");
    fireEvent.click(send());
    await screen.findByText("The bot check did not pass. Try it again.");
    expect(body().turnstileToken).toBe("tok");
    expect(send()).toHaveProperty("disabled", true);
  });

  it.each([
    [429, undefined, "Too many reports for now. Try again later."],
    [
      400,
      "INVALID_REQUEST",
      "This link cannot be reported. Check the link and try again.",
    ],
    [500, undefined, "The report was not sent. Try again."],
  ])("keeps the note after a %s and says why", async (status, code, words) => {
    reply = () => Response.json({ error: "x", code }, { status });
    show();
    click("This isn't a scam");
    const note = screen.getByLabelText("Why do you think so? (optional)");
    fireEvent.change(note, { target: { value: "It is my shop." } });
    fireEvent.click(send());
    await screen.findByText(words);
    expect(note).toHaveProperty("value", "It is my shop.");
  });

  it("has words in every language", () => {
    for (const locale of LOCALES) {
      const { unmount } = render(
        <In locale={locale}>
          <ScamReportActions link={LINK} kinds={["scam"]} />
        </In>,
      );
      fireEvent.click(screen.getByRole("button"));
      expect(document.body.textContent).not.toMatch(/scamCheck\.|[{}]/);
      unmount();
    }
  });
});
