import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";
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
    expect(body).toContain('{copied ? t("messageCopied") : ""}');
    expect(body.indexOf("</button>")).toBeLessThan(
      body.indexOf('role="status"'),
    );
  });
});

describe("chat widget sign-in prompt", () => {
  it("is a Button, not a hand-rolled primary link", () => {
    expect(src).toMatch(
      /<Button asChild[^>]*>\s*<a href="\/login">\{t\("signIn"\)\}<\/a>\s*<\/Button>/,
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

describe("the composer takes plain questions, not commands (D36)", () => {
  it("imports no command table and renders no command list", () => {
    expect(src).not.toContain("@/lib/ai/commands");
    expect(src).not.toMatch(/SLASH_COMMANDS|buildHelpText|showHelp/);
    expect(src).not.toMatch(/cmdSuggestions|applySuggestion|openCommands/);
    expect(src).not.toContain("chat-cmd-list");
    expect(src).not.toContain("chatCommands");
  });

  it("is a plain textarea: no combobox role and no slash-menu hints", () => {
    expect(src).not.toContain('role="combobox"');
    expect(src).not.toContain("aria-autocomplete");
    expect(src).not.toMatch(/Show slash commands|type \/ for commands/i);
  });

  it("starts the conversation with plain questions, one per lookup the chat makes", () => {
    const starters = src.slice(src.indexOf("function ConversationStarters"));
    const fn = starters.slice(0, starters.indexOf("return ("));
    expect(fn).toContain('t("starterRecent")');
    expect(fn).toContain('t("starterRelease")');
    expect(CATALOG.en.aiChat.starterRecent).toBe("Show my recent scans");
    expect(CATALOG.en.aiChat.starterRelease).toBe(
      "What changed in the latest release?",
    );
    for (const key of ["starterRecent", "starterRelease", "starterCsp"]) {
      expect(
        CATALOG.en.aiChat[key as keyof typeof CATALOG.en.aiChat],
      ).not.toMatch(/^\//);
    }
    expect(src).not.toContain("onCommand");
  });

  it("sends a message that starts with a slash like any other", () => {
    const from = src.indexOf("async function sendMessage");
    const send = src.slice(from, src.indexOf("async function handleSubmit"));
    expect(send).not.toContain("startsWith");
    expect(send).not.toContain("/help");
  });
});
