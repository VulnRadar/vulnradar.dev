import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Start a scan with an API key, poll it until it finishes and read the findings, in curl, JavaScript or Python, with the three errors you will meet first.";

export const metadata: Metadata = pageMetadata({
  title: "API Quickstart: Start a Scan and Read the Findings",
  description: DESCRIPTION,
  path: "/docs/api/quickstart",
  keywords: [
    "security scanner API",
    "scan API quickstart",
    "vulnerability scan API example",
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
          { name: "API quickstart", path: "/docs/api/quickstart" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="API quickstart"
        description={DESCRIPTION}
        path="/docs/api/quickstart"
        nonce={nonce}
      />
      {children}
    </>
  );
}
