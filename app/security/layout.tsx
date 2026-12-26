import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";

const TITLE = "Security & Responsible Disclosure";
const DESCRIPTION =
  "How to report a security vulnerability, what is in and out of scope, our safe-harbor terms, and the response times you can expect.";

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: "/security",
  isSectionRoot: true,
  keywords: [
    "responsible disclosure",
    "report a vulnerability",
    "security contact",
    "vulnerability disclosure policy",
    "safe harbor",
  ],
});

// No breadcrumb here: this layout also wraps /security/hall-of-fame, which
// emits its own, so the page carries the "Security" trail instead.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionWords section="security">{children}</SectionWords>;
}
