import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION = `Put a self-hosted ${APP_NAME} in production: TLS behind Caddy or nginx, email, Stripe, AI providers, a Node host with systemd or PM2, and the hardening checklist.`;

export const metadata: Metadata = pageMetadata({
  title: "Self-Hosting in Production: TLS, Email and Hardening",
  description: DESCRIPTION,
  path: "/docs/self-hosting/production",
  keywords: [
    "self-hosted scanner TLS",
    "reverse proxy Caddy nginx",
    "harden self-hosted security scanner",
  ],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <>
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "Self-Hosting", path: "/docs/self-hosting" },
          {
            name: "Going to production",
            path: "/docs/self-hosting/production",
          },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Going to production"
        description={DESCRIPTION}
        path="/docs/self-hosting/production"
        nonce={nonce}
      />
      {children}
    </>
  );
}
