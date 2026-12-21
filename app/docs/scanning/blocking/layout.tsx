import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION = `How to keep ${APP_NAME} off your site: its User-Agent, a robots.txt group, Cloudflare, nginx and Apache rules, the hosted block, and what none of them stop.`;

export const metadata: Metadata = pageMetadata({
  title: `Blocking ${APP_NAME}: User-Agent, robots.txt and Firewall Rules`,
  description: DESCRIPTION,
  path: "/docs/scanning/blocking",
  keywords: [
    "block vulnerability scanner",
    "block scanner user agent",
    "robots.txt security scanner",
  ],
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "Scanning a Site", path: "/docs/scanning" },
          {
            name: `Blocking ${APP_NAME}`,
            path: "/docs/scanning/blocking",
          },
        ]}
      />
      <TechArticleStructuredData
        title={`Blocking ${APP_NAME}`}
        description={DESCRIPTION}
        path="/docs/scanning/blocking"
      />
      {children}
    </>
  );
}
