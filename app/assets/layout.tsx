import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Same reasoning as app/history/layout.tsx.
export const metadata: Metadata = privatePageMetadata("Assets", "/assets");

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <SectionWords section="assets">
      <PaintWhole>{children}</PaintWhole>
    </SectionWords>
  );
}
