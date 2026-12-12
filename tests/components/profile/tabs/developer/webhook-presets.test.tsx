/**
 * The Slack, Discord and Teams presets above the webhook form.
 *
 * Each one opens a dialog that says where that service hands out its URL,
 * takes only that service's URLs, creates the webhook, and proves it with a
 * test message. A failed test keeps the dialog open with the reason, and the
 * webhook it already created is updated, not duplicated, on the next save.
 * ?preset= opens a dialog on load so other pages can link to it.
 *
 * No DOM here, so React state is stood in for by a slot per useState call
 * (the mocked-react pattern of webhooks-section-edit-dialog.test.tsx).
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("./_mock-next-intl")).mockNextIntl(
    await importOriginal<typeof import("next-intl")>(),
  ),
);
import { renderToStaticMarkup } from "react-dom/server";

const slots: unknown[] = [];
let cursor = 0;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const at = cursor++;
      if (!(at in slots)) {
        slots[at] = typeof initial === "function" ? initial() : initial;
      }
      return [
        slots[at],
        (next: unknown) => {
          slots[at] = typeof next === "function" ? next(slots[at]) : next;
        },
      ];
    },
  };
});

let presetParam = "";
const setPresetParam = vi.fn();
vi.mock("@/lib/ui/url-state", () => ({
  useQueryParam: () => [presetParam, setPresetParam],
}));

vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

type CapturedProps = {
  title: ReactNode;
  canSave?: boolean;
  dirty?: boolean;
  onSave: () => unknown;
};
const captured: CapturedProps[] = [];

vi.mock("@/components/shared/edit-dialog", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/shared/edit-dialog")>();
  return {
    ...actual,
    EditDialog: (props: CapturedProps) => {
      captured.push(props);
      return (actual.EditDialog as (p: CapturedProps) => ReactNode)(props);
    },
  };
});

const {
  WebhookPresets,
  WEBHOOK_PRESETS,
  PRESET_EVENTS,
  presetAcceptsUrl,
  presetFromParam,
  savePreset,
} = await import("@/components/profile/tabs/developer/webhook-presets");
const { interpretEditSave } =
  await import("@/components/shared/edit-dialog-outcome");
const { API } = await import("@/lib/config/client-constants");
const { devT } = await import("./_intl");

const SLACK_URL = "https://hooks.slack.com/services/T0/B0/x";
const DISCORD_URL = "https://discord.com/api/webhooks/1/x";
const TEAMS_URL =
  "https://prod-27.westus.logic.azure.com:443/workflows/a/triggers/manual/paths/invoke?sig=x";

// Slots in render order: the row's delivered message, then the dialog's
// name, URL and saved id.
const URL_SLOT = 2;

function render(node: ReactNode): string {
  cursor = 0;
  return renderToStaticMarkup(<>{node}</>);
}

function last(): CapturedProps {
  const props = captured.at(-1);
  if (!props) throw new Error("EditDialog was never rendered");
  return props;
}

type Reply = { status: number; body: unknown };
const fetchMock = vi.fn();

function replies(...answers: Reply[]) {
  for (const { status, body } of answers) {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status }),
    );
  }
}

function call(n: number): { url: string; method: string; body: unknown } {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit];
  return {
    url,
    method: init.method ?? "GET",
    body: JSON.parse(init.body as string),
  };
}

beforeEach(() => {
  slots.length = 0;
  captured.length = 0;
  cursor = 0;
  presetParam = "";
  setPresetParam.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the deep link", () => {
  it.each([
    ["slack", "Send alerts to Slack", "api.slack.com/apps"],
    ["discord", "Send alerts to Discord", "Copy Webhook URL"],
    ["teams", "Send alerts to Microsoft Teams", "Workflows"],
  ])("?preset=%s opens that service's dialog", (id, title, step) => {
    presetParam = id;
    const html = render(<WebhookPresets />);
    expect(captured).toHaveLength(1);
    expect(last().title).toBe(title);
    expect(html).toContain(step);
    expect(html).toContain(
      `value="${WEBHOOK_PRESETS[id as "slack"].label} alerts"`,
    );
  });

  it.each(["", "jira", "Slack", "toString", "__proto__", "constructor"])(
    "?preset=%s opens nothing",
    (raw) => {
      presetParam = raw;
      render(<WebhookPresets />);
      expect(captured).toHaveLength(0);
      expect(presetFromParam(raw)).toBeNull();
    },
  );

  it("opens nothing while the list has not loaded", () => {
    presetParam = "slack";
    render(<WebhookPresets disabled />);
    expect(captured).toHaveLength(0);
  });

  it("closing the dialog clears the param", () => {
    presetParam = "discord";
    render(<WebhookPresets />);
    const props = captured.at(-1) as unknown as {
      onOpenChange: (open: boolean) => void;
    };
    props.onOpenChange(false);
    expect(setPresetParam).toHaveBeenCalledWith(null);
  });

  it("each button opens its own preset through the param", () => {
    const html = render(<WebhookPresets />);
    for (const { label } of Object.values(WEBHOOK_PRESETS)) {
      expect(html).toContain(label);
    }
  });
});

describe("the URL field takes only that service's URLs", () => {
  it.each([
    ["slack", SLACK_URL, true],
    ["slack", DISCORD_URL, false],
    ["slack", "https://hooks.slack.com.evil.test/services/T/B/x", false],
    ["slack", `${DISCORD_URL}/slack`, false],
    ["discord", DISCORD_URL, true],
    ["discord", SLACK_URL, false],
    ["teams", TEAMS_URL, true],
    ["teams", "https://logic.azure.com.evil.test/workflows/a", false],
    ["teams", "https://contoso.webhook.office.com/webhookb2/a", false],
  ] as const)("%s preset, %s: %s", (id, url, ok) => {
    expect(presetAcceptsUrl(id, url)).toBe(ok);
  });

  it("refuses a Discord URL in the Slack preset, says why, and holds Save", () => {
    presetParam = "slack";
    render(<WebhookPresets />);
    slots[URL_SLOT] = DISCORD_URL;
    captured.length = 0;

    const html = render(<WebhookPresets />);

    expect(last().canSave).toBe(false);
    expect(html).toContain("That is not a Slack webhook URL.");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="preset-webhook-url-error"');
  });

  it("lets a Slack URL through", () => {
    presetParam = "slack";
    render(<WebhookPresets />);
    slots[URL_SLOT] = SLACK_URL;
    captured.length = 0;

    const html = render(<WebhookPresets />);

    expect(last().canSave).toBe(true);
    expect(html).not.toContain("That is not a Slack webhook URL.");
  });
});

describe("saving", () => {
  it("creates the webhook for new critical or high findings, then sends the test", async () => {
    replies(
      { status: 201, body: { id: 5, type: "slack" } },
      { status: 200, body: { success: true } },
    );

    const result = await savePreset(
      "slack",
      { name: " Slack alerts ", url: ` ${SLACK_URL} ` },
      null,
      devT(),
    );

    expect(result).toEqual({ id: 5, error: null });
    expect(call(0)).toEqual({
      url: API.WEBHOOKS,
      method: "POST",
      body: {
        url: SLACK_URL,
        name: "Slack alerts",
        type: "slack",
        events: PRESET_EVENTS,
      },
    });
    expect(call(1)).toEqual({
      url: API.WEBHOOKS,
      method: "PATCH",
      body: { id: 5 },
    });
  });

  it("keeps the webhook it made when the test fails, and says so", async () => {
    replies(
      { status: 201, body: { id: 5 } },
      {
        status: 502,
        body: { success: false, error: "Webhook returned 404: no_service" },
      },
    );

    const result = await savePreset(
      "slack",
      { name: "", url: SLACK_URL },
      null,
      devT(),
    );

    expect(result.id).toBe(5);
    expect(result.error).toBe(devT()("presets.testNotDelivered"));
    expect(result.error).toContain("fix the URL and save again");
  });

  it("updates that webhook on the next save instead of adding a second", async () => {
    replies(
      { status: 200, body: { id: 5 } },
      { status: 200, body: { success: true } },
    );

    const result = await savePreset(
      "teams",
      { name: "Teams alerts", url: TEAMS_URL },
      5,
      devT(),
    );

    expect(result).toEqual({ id: 5, error: null });
    expect(call(0)).toEqual({
      url: API.WEBHOOK(5),
      method: "PATCH",
      body: { url: TEAMS_URL, name: "Teams alerts", type: "teams" },
    });
  });

  it("does not send a test when the webhook was not saved", async () => {
    replies({ status: 400, body: { error: "Webhooks limit reached." } });

    const result = await savePreset(
      "discord",
      { name: "", url: DISCORD_URL },
      null,
      devT(),
    );

    expect(result).toEqual({ id: null, error: devT()("reason.invalid") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the dialog's Save", () => {
  function openWithUrl(id: string, url: string) {
    presetParam = id;
    render(<WebhookPresets onCreated={onCreated} />);
    slots[URL_SLOT] = url;
    render(<WebhookPresets onCreated={onCreated} />);
  }
  const onCreated = vi.fn();
  beforeEach(() => onCreated.mockReset());

  it("stays open with the reason when the test fails, and refreshes the list", async () => {
    openWithUrl("slack", SLACK_URL);
    replies(
      { status: 201, body: { id: 5 } },
      { status: 504, body: { success: false, error: "Timed out." } },
    );

    const outcome = interpretEditSave((await last().onSave()) as never);

    expect(outcome.kind).toBe("failed");
    expect((outcome as { message: string }).message).toBe(
      devT()("presets.testNotDelivered"),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
    // Nothing is thrown away by closing now, so it does not ask.
    captured.length = 0;
    render(<WebhookPresets onCreated={onCreated} />);
    expect(last().dirty).toBe(false);

    // The fixed URL is a PATCH to the same webhook, and the list is fetched
    // again so it shows the new address.
    replies(
      { status: 200, body: { id: 5 } },
      { status: 200, body: { success: true } },
    );
    await last().onSave();
    expect(fetchMock.mock.calls.at(-2)?.[0]).toBe(API.WEBHOOK(5));
    expect(onCreated).toHaveBeenCalledTimes(2);
  });

  it("closes and reports the delivery when the test gets through", async () => {
    openWithUrl("teams", TEAMS_URL);
    replies(
      { status: 201, body: { id: 6 } },
      { status: 200, body: { success: true } },
    );

    const outcome = interpretEditSave((await last().onSave()) as never);

    expect(outcome).toEqual({ kind: "saved" });
    captured.length = 0;
    presetParam = "";
    const html = render(<WebhookPresets onCreated={onCreated} />);
    expect(html).toContain("Test message delivered to Microsoft Teams");
  });
});
