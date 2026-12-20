// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { createElement, type ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/api/playground",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement("a", { href }, children),
}));

import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import PlaygroundPage from "@/app/docs/api/playground/page";

type Op = { security?: unknown[]; tags?: string[] };
const SPEC = buildOpenApiSpec("https://vulnradar.test") as unknown as {
  paths: Record<string, Record<string, Op>>;
};
// Nothing in the v4 document is session only, and the page still has to send
// one correctly if a document ever has such an operation.
SPEC.paths["/session-only"] = {
  get: {
    operationId: "sessionOnly.get",
    tags: ["Scans"],
    summary: "A session operation",
    security: [{ cookieAuth: [] }],
  } as Op,
};

const sendCalls: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  sendCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (String(url).endsWith("openapi.json")) {
        return new Response(JSON.stringify(SPEC), { status: 200 });
      }
      sendCalls.push({ url: String(url), init });
      return new Response('{"ok":true}', { status: 200 });
    }),
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState({}, "", "/docs/api/playground");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function loaded() {
  const view = render(createElement(PlaygroundPage));
  await waitFor(() =>
    expect(view.container.querySelector("#post-scan")).not.toBeNull(),
  );
  return view;
}

function card(container: HTMLElement, slug: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`#${slug}`);
  if (!el) throw new Error(`no card ${slug}`);
  return el;
}

function open(container: HTMLElement, slug: string): HTMLElement {
  const el = card(container, slug);
  fireEvent.click(el.querySelector("button")!);
  return el;
}

function sendButton(el: HTMLElement): HTMLButtonElement {
  return Array.from(el.querySelectorAll("button")).find((b) =>
    /Send request/.test(b.textContent ?? ""),
  ) as HTMLButtonElement;
}

describe("auth badges", () => {
  it("each operation is badged from its security list", async () => {
    const { container } = await loaded();
    expect(card(container, "post-scan").textContent).toContain("API key");
    expect(card(container, "get-auth-me").textContent).toContain("API key");
    expect(card(container, "get-session-only").textContent).toContain(
      "Session only",
    );
    expect(card(container, "get-api-health-ready").textContent).toContain(
      "Public",
    );
  });
});

describe("groups and filter", () => {
  it("groups by the spec's tags", async () => {
    await loaded();
    const titles = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent?.trim());
    for (const name of ["Scans", "History", "Account", "System"]) {
      expect(titles, name).toContain(name);
    }
  });

  it("filters by path and says when nothing matches", async () => {
    const { container } = await loaded();
    const box = screen.getByLabelText("Filter operations");
    fireEvent.change(box, { target: { value: "finding-types" } });
    expect(container.querySelector("#get-finding-types")).not.toBeNull();
    expect(container.querySelector("#post-scan")).toBeNull();
    fireEvent.change(box, { target: { value: "zzzzzz" } });
    expect(screen.getByText("Nothing matches that filter.")).toBeTruthy();
  });
});

describe("sending", () => {
  it("a session operation can be sent with no key, and carries no Bearer", async () => {
    const { container } = await loaded();
    const el = open(container, "get-session-only");
    expect(sendButton(el).disabled).toBe(false);
    fireEvent.click(sendButton(el));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(sendCalls[0].url).toBe("http://localhost:3000/api/v4/session-only");
    expect(sendCalls[0].init.headers).not.toHaveProperty("Authorization");
    expect(sendCalls[0].init.credentials).toBe("same-origin");
  });

  it("a public operation can be sent with no key", async () => {
    const { container } = await loaded();
    const el = open(container, "get-api-health-ready");
    expect(sendButton(el).disabled).toBe(false);
  });

  it("a key operation waits for a key, then sends it as a Bearer and no cookie", async () => {
    const { container } = await loaded();
    const el = open(container, "get-history");
    expect(sendButton(el).disabled).toBe(true);
    fireEvent.change(document.getElementById("api-key")!, {
      target: { value: "vr_live_test" },
    });
    expect(sendButton(el).disabled).toBe(false);
    fireEvent.click(sendButton(el));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(sendCalls[0].init.headers).toMatchObject({
      Authorization: "Bearer vr_live_test",
    });
    expect(sendCalls[0].init.credentials).toBe("omit");
  });

  it("POST /scan asks first, and sends only after the confirm", async () => {
    const { container } = await loaded();
    fireEvent.change(document.getElementById("api-key")!, {
      target: { value: "vr_live_test" },
    });
    const el = open(container, "post-scan");
    fireEvent.click(sendButton(el));
    expect(await screen.findByText("Start a real scan?")).toBeTruthy();
    expect(sendCalls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Start scan" }));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(JSON.parse(String(sendCalls[0].init.body))).toMatchObject({
      url: "example.com",
    });
  });

  it("a permanent URL is sent to its own server, not under /api/v4", async () => {
    const { container } = await loaded();
    open(container, "get-api-health-ready");
    fireEvent.click(sendButton(card(container, "get-api-health-ready")));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(sendCalls[0].url).toBe("http://localhost:3000/api/health/ready");

    sendCalls.length = 0;
    open(container, "get-api-health");
    fireEvent.click(sendButton(card(container, "get-api-health")));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(sendCalls[0].url).toBe("http://localhost:3000/api/health");
  });

  it("a DELETE asks first and can be cancelled", async () => {
    const { container } = await loaded();
    fireEvent.change(document.getElementById("api-key")!, {
      target: { value: "vr_live_test" },
    });
    const el = open(container, "delete-history");
    fireEvent.click(sendButton(el));
    expect(await screen.findByText("Send this DELETE?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sendCalls).toHaveLength(0);
  });

  it("a path id declared once as a $ref still gets its description", async () => {
    const { container } = await loaded();
    const el = open(container, "get-history-id");
    expect(el.textContent).toContain("32 lowercase hex characters");
  });

  it("a plain read does not ask", async () => {
    const { container } = await loaded();
    const el = open(container, "get-finding-types");
    fireEvent.click(sendButton(el));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(screen.queryByText("Send this DELETE?")).toBeNull();
  });
});

describe("?op= deep links", () => {
  it("opens the named operation and scrolls to it", async () => {
    window.history.replaceState({}, "", "/docs/api/playground?op=post-scan");
    const { container } = await loaded();
    const btn = card(container, "post-scan").querySelector("button")!;
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    // The scroll runs in the card's passive effect, which a loaded machine can
    // flush after the expanded state is already in the DOM.
    await waitFor(() =>
      expect(Element.prototype.scrollIntoView).toHaveBeenCalled(),
    );
  });

  it("accepts the reference's spelling that leaves out the parameter", async () => {
    window.history.replaceState(
      {},
      "",
      "/docs/api/playground?op=get-scan-discover-progress",
    );
    const { container } = await loaded();
    const btn = card(
      container,
      "get-scan-discover-progress-progressToken",
    ).querySelector("button")!;
    expect(btn.getAttribute("aria-expanded")).toBe("true");
  });

  it("an unknown id opens nothing", async () => {
    window.history.replaceState({}, "", "/docs/api/playground?op=nope");
    const { container } = await loaded();
    expect(
      card(container, "post-scan")
        .querySelector("button")!
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });
});

describe("setup copy", () => {
  it("sends the reader to Profile > Developer > API keys > Create key", async () => {
    const { container } = await loaded();
    const link = container.querySelector(
      '#setup a[href="/profile?tab=developer"]',
    );
    expect(link?.textContent?.replace(/\s|>/g, "")).toBe(
      "ProfileDeveloperAPIkeys",
    );
    expect(container.querySelector("#setup")?.textContent).toContain(
      "Create key",
    );
  });
});

describe("samples", () => {
  it("show an absolute URL and a Cookie placeholder for a session operation", async () => {
    const { container } = await loaded();
    const el = open(container, "get-session-only");
    expect(el.textContent).toContain(
      "http://localhost:3000/api/v4/session-only",
    );
    expect(el.textContent).toContain("YOUR_SESSION_COOKIE");
    expect(el.textContent).not.toContain("Authorization");
  });
});
