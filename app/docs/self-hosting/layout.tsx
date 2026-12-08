import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";

export const metadata: Metadata = pageMetadata({
  title: "Self-Hosting Guide: Install Your Own Instance",
  description: `Run your own ${APP_NAME} instance under GPL-3.0. Covers the prebuilt image or your own build, environment configuration, the first start and the first admin.`,
  path: "/docs/self-hosting",
  // Wraps /docs/self-hosting/production and /upgrades, which would otherwise
  // lose the site name.
  isSectionRoot: true,
  keywords: [
    "self-hosted vulnerability scanner",
    "self-host security scanner",
    "open source scanner hosting",
  ],
});

// No structured data here. This layout also wraps /docs/self-hosting/production
// and /upgrades, which emit their own breadcrumb and article, so blocks placed
// here were doubled on those pages. The install page emits its own
// (app/docs/self-hosting/page.tsx).
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
