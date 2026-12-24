import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Scanning a Site: Quick, Deep, Bulk and Signed-In Scans",
  description:
    "Quick, Deep and Bulk scans, what each result panel shows and where its data comes from, scanning behind a login, and importing targets from an API spec.",
  path: "/docs/scanning",
  // Wraps /docs/scanning/blocking, which would otherwise lose the site name.
  isSectionRoot: true,
  keywords: [
    "website security scan",
    "authenticated vulnerability scan",
    "openapi security scan",
  ],
});

// No structured data here. This layout also wraps /docs/scanning/blocking,
// which emits its own breadcrumb and article, so blocks placed here were
// doubled on that page. The scanning page emits its own
// (app/docs/scanning/page.tsx).
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
