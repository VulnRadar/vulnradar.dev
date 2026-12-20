// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MarkdownContent } from "@/components/ai-chat/message-content";

afterEach(cleanup);

const origin = () => window.location.origin;

describe("links in a reply", () => {
  it("opens an app link in the same tab, as a path", () => {
    render(
      <MarkdownContent
        content={`[Developer settings](${origin()}/profile?tab=developer)`}
      />,
    );
    const a = screen.getByRole("link", { name: "Developer settings" });
    expect(a.getAttribute("href")).toBe("/profile?tab=developer");
    expect(a.getAttribute("target")).toBeNull();
  });

  it("opens a reference link in a new tab without opener", () => {
    render(
      <MarkdownContent content="[HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security)" />,
    );
    const a = screen.getByRole("link", { name: "HSTS" });
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("never links a javascript: address", () => {
    render(<MarkdownContent content="[click](javascript:alert(1))" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("never links an unknown external site", () => {
    render(<MarkdownContent content="[x](https://evil.example/steal?d=1)" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links an app page written as inline code", () => {
    render(<MarkdownContent content="Open `/profile?tab=developer` now." />);
    const a = screen.getByRole("link");
    expect(a.getAttribute("href")).toBe("/profile?tab=developer");
  });

  it("leaves other inline code alone", () => {
    render(
      <MarkdownContent content="Edit `/etc/nginx.conf` and `/api/v3/scan`." />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});
