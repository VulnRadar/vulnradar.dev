/**
 * ModalShell's scrim and the page behind it (ux-a11y-14).
 *
 * Two rules, both decidable without a DOM renderer:
 *   - the scrim closes the dialog only when the press began on the scrim as
 *     well as ending there, so a text-selection drag released outside the
 *     panel keeps what was typed;
 *   - the shell is portalled to <body>, so useInertBackground (which inerts
 *     every body child that does not contain the panel) reaches the app.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const effects: Array<() => void | (() => void)> = [];

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: (fn: () => void | (() => void)) => {
      effects.push(fn);
    },
  };
});

import { scrimShouldClose } from "@/components/ui/modal-shell";
import {
  OVERLAY_PASSTHROUGH,
  useInertBackground,
} from "@/lib/hooks/use-modal-a11y";

describe("scrimShouldClose", () => {
  const scrim = new EventTarget();
  const panel = new EventTarget();

  it("closes when the press and the click both landed on the scrim", () => {
    expect(scrimShouldClose(scrim, scrim, scrim)).toBe(true);
  });

  it("stays open when the press began inside the panel", () => {
    // A drag from a field out to the scrim: the click fires on the scrim.
    expect(scrimShouldClose(panel, scrim, scrim)).toBe(false);
  });

  it("stays open when the click landed inside the panel", () => {
    expect(scrimShouldClose(scrim, panel, scrim)).toBe(false);
  });

  it("stays open with no recorded press (a keyboard-triggered click)", () => {
    expect(scrimShouldClose(null, scrim, scrim)).toBe(false);
  });
});

describe("the shell reaches the scrim through a portal", () => {
  const src = readFileSync(
    join(process.cwd(), "components/ui/modal-shell.tsx"),
    "utf8",
  );

  it("renders into document.body", () => {
    expect(src).toContain("createPortal(");
    expect(src).toContain("document.body");
  });

  it("decides the scrim click from where the press began", () => {
    expect(src).toContain("scrimShouldClose(");
    expect(src).toContain("onPointerDown");
  });
});

describe("useInertBackground", () => {
  class FakeElement {
    attrs = new Map<string, string>();
    constructor(
      public name: string,
      private inside: FakeElement[] = [],
    ) {}
    contains(other: unknown) {
      return other === this || this.inside.includes(other as FakeElement);
    }
    hasAttribute(a: string) {
      return this.attrs.has(a);
    }
    setAttribute(a: string, v: string) {
      this.attrs.set(a, v);
    }
    removeAttribute(a: string) {
      this.attrs.delete(a);
    }
  }

  afterEach(() => {
    effects.length = 0;
    vi.unstubAllGlobals();
  });

  function useSetup(open: boolean) {
    const panel = new FakeElement("panel");
    const portalRoot = new FakeElement("portal", [panel]);
    const app = new FakeElement("app");
    const tour = new FakeElement("tour");
    tour.setAttribute(OVERLAY_PASSTHROUGH, "");
    vi.stubGlobal("HTMLElement", FakeElement);
    vi.stubGlobal("document", { body: { children: [app, portalRoot, tour] } });
    effects.length = 0;
    // Named use* so the rules of hooks accept the call.
    const useRun = () =>
      useInertBackground(open, { current: panel as unknown as HTMLElement });
    useRun();
    const cleanups = effects.map((run) => run());
    return { app, portalRoot, tour, cleanups };
  }

  it("inerts the app while open, but not the dialog's own root or a passthrough overlay", () => {
    const { app, portalRoot, tour } = useSetup(true);
    expect(app.attrs.get("inert")).toBe("");
    expect(app.attrs.get("aria-hidden")).toBe("true");
    expect(portalRoot.attrs.size).toBe(0);
    expect(tour.attrs.has("inert")).toBe(false);
  });

  it("restores the app when the dialog closes", () => {
    const { app, cleanups } = useSetup(true);
    for (const cleanup of cleanups) {
      if (typeof cleanup === "function") cleanup();
    }
    expect(app.attrs.size).toBe(0);
  });

  it("touches nothing while closed", () => {
    const { app } = useSetup(false);
    expect(app.attrs.size).toBe(0);
  });
});
