import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "One line for each term the docs use, from check and finding to credit kind and window, each linking to the page that explains it.";

export const metadata: Metadata = pageMetadata({
  title: "Glossary: Scan, Verdict, Credit and Window",
  description: DESCRIPTION,
  path: "/docs/glossary",
  keywords: ["glossary", "scanner terms"],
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
          { name: "Glossary", path: "/docs/glossary" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Glossary"
        description={DESCRIPTION}
        path="/docs/glossary"
        nonce={nonce}
      />
      {children}
    </>
  );
}
