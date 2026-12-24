import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { OgDefaultCard, OG_CONTENT_TYPE, OG_SIZE } from "@/app/_og/card";
import { OG_IMAGE_HASH } from "@/lib/config/og-image.generated";

/**
 * The site-wide social card on an instance other than the one whose address is
 * drawn on public/og-image.png (SEO_OG_IMAGE in lib/config/constants.ts picks
 * between the two). Same card, this instance's host. An operator who put a
 * picture of their own at public/og-image.png gets that one.
 */
export const dynamic = "force-dynamic";

async function card(): Promise<Uint8Array<ArrayBuffer>> {
  const file = await readFile(
    join(process.cwd(), "public", "og-image.png"),
  ).catch(() => null);
  if (
    file &&
    createHash("sha256").update(file).digest("hex").slice(0, 8) !==
      OG_IMAGE_HASH
  ) {
    return new Uint8Array(file);
  }
  return new Uint8Array(
    await new ImageResponse(<OgDefaultCard />, OG_SIZE).arrayBuffer(),
  );
}

// Neither input changes while the process runs.
let body: Promise<Uint8Array<ArrayBuffer>> | undefined;

export async function GET() {
  body ??= card();
  try {
    return new Response(await body, {
      headers: {
        "content-type": OG_CONTENT_TYPE,
        "cache-control": "public, max-age=86400",
      },
    });
  } catch (error) {
    body = undefined;
    throw error;
  }
}
