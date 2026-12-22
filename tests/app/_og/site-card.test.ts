/**
 * The site-wide social card is generated from app/_og/card.tsx, not a
 * hand-drawn file: the committed PNG has to be what the card renders now, and
 * OG_IMAGE_HASH (the ?v= on every page's og:image) has to be that PNG's hash.
 * Fix a failure with `node scripts/assets/build-og-image.mjs`.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { ImageResponse } from "next/og";
import { OgDefaultCard, OG_SIZE } from "@/app/_og/card";
import {
  OG_IMAGE_CHECKS_LABEL,
  OG_IMAGE_HASH,
} from "@/lib/config/og-image.generated";
import { TOTAL_CHECKS_LABEL } from "@/lib/config/constants";

const png = readFileSync(join(process.cwd(), "public", "og-image.png"));

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string" || typeof node === "number") return `${node} `;
  if (Array.isArray(node)) return node.map(textOf).join("");
  const el = node as { type: unknown; props: { children?: ReactNode } };
  if (typeof el.type === "function") {
    return textOf((el.type as (p: unknown) => ReactNode)(el.props));
  }
  return textOf(el.props.children);
}

describe("site social card", () => {
  it("is a 1200x630 PNG whose hash is the one the URL carries", () => {
    expect(png.readUInt32BE(16)).toBe(OG_SIZE.width);
    expect(png.readUInt32BE(20)).toBe(OG_SIZE.height);
    expect(createHash("sha256").update(png).digest("hex").slice(0, 8)).toBe(
      OG_IMAGE_HASH,
    );
  });

  it("was drawn with today's check count (rerun build-og-image.mjs)", () => {
    expect(OG_IMAGE_CHECKS_LABEL).toBe(TOTAL_CHECKS_LABEL);
  });

  it("is no longer a hand-drawn SVG", () => {
    expect(existsSync(join(process.cwd(), "public", "og-image.svg"))).toBe(
      false,
    );
  });

  it("draws the real check count and a summary card, with no invented badge", () => {
    const text = textOf(createElement(OgDefaultCard));
    expect(text).toContain(`${TOTAL_CHECKS_LABEL} checks`);
    expect(text).toContain("Nothing exploitable found");
    expect(text).toContain("example.com");
    expect(text).not.toMatch(/Safe to view/i);
  });

  it("renders through next/og", async () => {
    const res = new ImageResponse(createElement(OgDefaultCard), OG_SIZE);
    const out = Buffer.from(await res.arrayBuffer());
    expect(out.subarray(1, 4).toString("ascii")).toBe("PNG");
  });
});
