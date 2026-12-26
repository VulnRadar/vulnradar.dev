import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { WebPageStructuredData } from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "Sign In to History, API Keys, and Scans";
const DESCRIPTION = `Sign in to ${APP_NAME} to view scan history, manage API keys, schedule recurring scans, and share reports with your team.`;

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: TITLE,
    description: DESCRIPTION,
    path: "/login",
    omitLanguages: (await headers()).get("x-vr-noindex") === "1",
    // Clean /login stays indexable and in the sitemap. Its ?redirect=<path>
    // variants (a protected page bouncing an anonymous visitor here) canonicalise
    // to the clean /login, and middleware.ts sends them with X-Robots-Tag:
    // noindex. They used to be Disallowed in robots.txt instead, which only made
    // Search Console list them as "Blocked by robots.txt".
  });
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <SectionWords section="login">
      <>
        <WebPageStructuredData
          path="/login"
          name={TITLE}
          description={DESCRIPTION}
          nonce={nonce}
        />
        {children}
      </>
    </SectionWords>
  );
}
