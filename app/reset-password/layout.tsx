import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Set New Password",
  "/reset-password",
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionWords section="reset-password">{children}</SectionWords>;
}
