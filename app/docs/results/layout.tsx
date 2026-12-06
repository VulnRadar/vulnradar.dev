import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "What severity, the verdict, the danger score, the letter grade and engine confidence mean, with the thresholds and a worked example.";

export const metadata: Metadata = pageMetadata({
  title: "How a scan is scored: Severity, Verdict, Grade",
  description: DESCRIPTION,
  path: "/docs/results",
  keywords: [
    "danger score",
    "security grade",
    "scan verdict",
    "severity levels",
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
          { name: "How a scan is scored", path: "/docs/results" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="How a scan is scored"
        description={DESCRIPTION}
        path="/docs/results"
        nonce={nonce}
      />
      {children}
    </>
  );
}
