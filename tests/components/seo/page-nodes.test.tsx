/**
 * The site check wants a JSON-LD value equal to the page's own URL, and a
 * page-level node is how those pages get one. Each module renders exactly one,
 * at its own URL, and its name and description are the ones its metadata
 * publishes, so the node cannot drift from the head.
 */
import { describe, it, expect, vi } from "vitest";
import type { Metadata } from "next";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
// The pricing layout asks who is signed in; no database here.
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/app/actions/trial", () => ({ getTrialOffer: async () => null }));

import { ChangelogPageNode } from "@/components/changelog/changelog-page-node";
import { WebPageStructuredData } from "@/components/seo/structured-data";
import { CHANGELOG } from "@/lib/changelog/data";
import { APP_URL } from "@/lib/config/constants";
import { CHANGELOG_PAGE_COUNT } from "@/components/changelog/pagination";

import DemoLayout, { metadata as demo } from "@/app/demo/layout";
import PricingLayout, { metadata as pricing } from "@/app/pricing/layout";
import ContactLayout, { metadata as contact } from "@/app/contact/layout";
import DonateLayout, { metadata as donate } from "@/app/donate/layout";
import SignupLayout, {
  generateMetadata as signupMetadata,
} from "@/app/signup/layout";
import LoginLayout, {
  generateMetadata as loginMetadata,
} from "@/app/login/layout";
import DocsPage from "@/app/docs/page";
import { metadata as docs } from "@/app/docs/layout";
import ChangelogPage, { metadata as changelog } from "@/app/changelog/page";
import ChangelogNumberedPage, {
  generateMetadata as numberedMetadata,
} from "@/app/changelog/page/[page]/page";
import ChangelogReleasePage, {
  generateMetadata as releaseMetadata,
} from "@/app/changelog/[version]/page";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next-intl/server", async () =>
  (await import("../../_helpers/intl-hooks")).intlServer(),
);

const signup = await signupMetadata();
const login = await loginMetadata();

const NODE_TYPES = new Set<unknown>([WebPageStructuredData, ChangelogPageNode]);

/** The page-node elements in a rendered tree, without rendering the rest of it. */
function nodeElements(tree: unknown, out: React.ReactElement[] = []) {
  if (Array.isArray(tree)) tree.forEach((t) => nodeElements(t, out));
  else if (React.isValidElement(tree)) {
    if (NODE_TYPES.has(tree.type)) out.push(tree);
    else nodeElements((tree.props as { children?: unknown }).children, out);
  }
  return out;
}

function onlyNode(tree: unknown): Record<string, unknown> {
  const found = nodeElements(tree);
  expect(found).toHaveLength(1);
  const html = renderToStaticMarkup(found[0]);
  return JSON.parse(
    html.match(
      /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
    )![1],
  );
}

function titleOf(metadata: Metadata): string {
  const { title } = metadata;
  if (typeof title === "string") return title;
  if (title && "default" in title) return title.default;
  throw new Error("no plain title");
}

function expectNode(
  node: Record<string, unknown>,
  path: string,
  metadata: Metadata,
  type = "WebPage",
) {
  expect(node["@type"]).toBe(type);
  expect(node.url).toBe(`${APP_URL}${path}`);
  expect(node["@id"]).toBe(`${APP_URL}${path}#webpage`);
  expect(node.name).toBe(titleOf(metadata));
  expect(node.description).toBe(metadata.description);
  expect(node.publisher).toEqual({ "@id": `${APP_URL}/#organization` });
  // The WebSite node is on the home page only, so a reference to it would not
  // resolve on this page.
  expect("isPartOf" in node).toBe(false);
}

const layouts: [
  string,
  (props: { children: React.ReactNode }) => Promise<React.ReactNode>,
  Metadata,
  string?,
][] = [
  ["/demo", DemoLayout, demo],
  ["/pricing", PricingLayout, pricing],
  ["/contact", ContactLayout, contact, "ContactPage"],
  ["/donate", DonateLayout, donate],
  ["/signup", SignupLayout, signup],
  ["/login", LoginLayout, login],
];

describe.each(layouts)("%s", (path, Layout, metadata, type) => {
  it("renders one page node at its own URL, from its metadata", async () => {
    const tree = await Layout({ children: null });
    expectNode(onlyNode(tree), path, metadata, type);
  });
});

describe("/docs", () => {
  it("renders one CollectionPage node, from the metadata the layout passes", async () => {
    expectNode(onlyNode(await DocsPage()), "/docs", docs, "CollectionPage");
  });
});

describe("the changelog", () => {
  it("renders one node on the first page", async () => {
    expectNode(
      onlyNode(await ChangelogPage()),
      "/changelog",
      changelog,
      "CollectionPage",
    );
  });

  it("renders one node on a numbered page", async () => {
    expect(CHANGELOG_PAGE_COUNT).toBeGreaterThan(1);
    const params = Promise.resolve({ page: "2" });
    expectNode(
      onlyNode(await ChangelogNumberedPage({ params })),
      "/changelog/page/2",
      await numberedMetadata({ params }),
      "CollectionPage",
    );
  });

  it("renders one node on a release page", async () => {
    const version = CHANGELOG[0].version;
    const params = Promise.resolve({ version });
    const node = onlyNode(await ChangelogReleasePage({ params }));
    expectNode(
      node,
      `/changelog/${version}`,
      await releaseMetadata({ params }),
      "CollectionPage",
    );
  });
});
