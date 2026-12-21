import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

const TITLE = "About VulnRadar";

export const metadata: Metadata = pageMetadata({
  title: "About VulnRadar: Who Builds It and Why",
  description:
    "VulnRadar started in February 2026 as a learning project and is now an open-source scanner that shows the evidence behind every finding.",
  path: "/about",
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
          { name: TITLE, path: "/about" },
        ]}
        nonce={nonce}
      />
      {children}
    </>
  );
}
