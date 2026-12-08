import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Fail a build when a scan finds critical or high issues: the GitHub Action, a GitLab job, or the CLI for anything else, with SARIF upload and exit codes.";

export const metadata: Metadata = pageMetadata({
  title: "Fail a Build on Security Findings in CI",
  description: DESCRIPTION,
  path: "/docs/ci",
  keywords: [
    "security scan CI",
    "fail build on vulnerabilities",
    "GitHub Action security scan",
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
          { name: "Fail a build on findings", path: "/docs/ci" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Fail a build on findings"
        description={DESCRIPTION}
        path="/docs/ci"
        nonce={nonce}
      />
      {children}
    </>
  );
}
