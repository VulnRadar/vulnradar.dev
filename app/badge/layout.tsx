import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. /badge is deliberately not in DISALLOWED_PATHS (lib/seo/routes.ts):
// a crawler has to be able to fetch the page to read this noindex.
export const metadata: Metadata = privatePageMetadata(
  "Security Badge",
  "/badge",
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <SectionWords section="badge">
      <PaintWhole>{children}</PaintWhole>
    </SectionWords>
  );
}
