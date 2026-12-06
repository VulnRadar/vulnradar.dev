import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { chatHiddenOn } from "@/components/ai-chat/chat-visibility";

/**
 * The chat widget's own copy control and sign-in button use the shared
 * primitives instead of local copies, and its hidden-areas list is the one the
 * mount reads. Source-text assertions, like the rest of tests/components:
 * tsconfig keeps `jsx: preserve`, so the widget is not rendered here (the
 * mount's behaviour is in tests/components/shared/chat-widget-mount.test.tsx).
 */

const src = fs.readFileSync(
  path.resolve(__dirname, "../../../components/ai-chat/chat-widget.tsx"),
  "utf8",
);

describe("chat widget copy button", () => {
  it("uses the shared copy feedback hook, not a local timer", () => {
    expect(src).toContain("useCopyFeedback()");
    expect(src).not.toContain("copyToClipboard");
    expect(src).not.toMatch(/setCopied\(/);
  });

  it("announces the copy to screen readers, beside the button", () => {
    const fn = src.slice(src.indexOf("function CopyButton"));
    const body = fn.slice(0, fn.indexOf("// Reveals `raw`"));
    expect(body).toContain(
      '<CopiedAnnouncement copied={copied} noun="message"',
    );
    expect(body.indexOf("</button>")).toBeLessThan(
      body.indexOf("<CopiedAnnouncement"),
    );
  });
});

describe("chat widget sign-in prompt", () => {
  it("is a Button, not a hand-rolled primary link", () => {
    expect(src).toMatch(
      /<Button asChild[^>]*>\s*<a href="\/login">Sign in<\/a>\s*<\/Button>/,
    );
    expect(src).not.toMatch(/<a\s+href="\/login"\s+className=/);
  });
});

describe("where the chat is hidden", () => {
  it("is decided by chat-visibility, for the widget and the mount alike", () => {
    expect(src).toContain("chatHiddenOn(pathname)");
    expect(src).not.toContain('startsWith("/docs")');
    const mount = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../components/shared/chat-widget-mount.tsx",
      ),
      "utf8",
    );
    expect(mount).toContain("chatHiddenOn(pathname)");
  });

  it.each([
    ["/docs", true],
    ["/docs/api/playground", true],
    ["/admin", true],
    ["/admin/users", true],
    ["/browser/abc123", true],
    ["/landing", false],
    ["/dashboard", false],
    ["/", false],
    [null, false],
  ])("%s -> hidden: %s", (p, hidden) => {
    expect(chatHiddenOn(p)).toBe(hidden);
  });
});
