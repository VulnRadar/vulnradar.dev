import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION = `Run ${APP_NAME} from source on a throwaway database, then the scripts, both test tiers, the checks a pull request must pass, and how to add a route or page.`;

export const metadata: Metadata = pageMetadata({
  title: "Contributing: Run It From Source and Open a Pull Request",
  description: DESCRIPTION,
  path: "/docs/contributing",
  keywords: [
    "contribute to open source scanner",
    "add security check",
    "extend vulnerability scanner",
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
          { name: "Contributing", path: "/docs/contributing" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Contributing"
        description={DESCRIPTION}
        path="/docs/contributing"
        nonce={nonce}
      />
      {children}
    </>
  );
}
