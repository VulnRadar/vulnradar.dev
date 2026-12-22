import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockSendEmail = vi.fn();
vi.mock("@/lib/email", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));
vi.mock("@/lib/email/email", () => ({
  supportTicketStaffAlertEmail: () => ({ subject: "s", text: "t", html: "h" }),
}));
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: vi.fn(),
}));

let panelValue = "support@vulnradar.dev";
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async () => panelValue,
}));

const ticket = {
  ticketId: 1,
  subject: "Help",
  category: "other" as const,
  fromEmail: "user@example.com",
  body: "private words",
};

async function alert(env: string, isNew = true) {
  vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "");
  vi.stubEnv("SUPPORT_EMAIL", env);
  vi.resetModules();
  const { notifyStaffOfTicketActivity } =
    await import("@/lib/support/ticket-notify");
  await notifyStaffOfTicketActivity({ ...ticket, isNew });
  return mockSendEmail.mock.calls.map((c) => c[0].to);
}

beforeEach(() => {
  mockSendEmail.mockReset();
  panelValue = "support@vulnradar.dev";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("notifyStaffOfTicketActivity recipient", () => {
  it.each([true, false])(
    "sends nothing when no support address was set (isNew: %s)",
    async (isNew) => {
      expect(await alert("", isNew)).toEqual([]);
    },
  );

  it("uses the address set in the environment, ours included", async () => {
    expect(await alert("support@vulnradar.dev")).toEqual([
      "support@vulnradar.dev",
    ]);
  });

  it("uses the address saved in the admin panel", async () => {
    panelValue = "help@example.org";
    expect(await alert("")).toEqual(["help@example.org"]);
  });
});
