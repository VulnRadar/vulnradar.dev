import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

const TITLE = "Support Terms";
const DESCRIPTION =
  "How quickly VulnRadar support replies, the hours it covers, and where security reports go instead.";

export const metadata: Metadata = pageMetadata({
  title: "Support Terms: Reply Times and Hours",
  description: DESCRIPTION,
  path: "/legal/support",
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
          { name: "Legal", path: "/legal" },
          { name: TITLE, path: "/legal/support" },
        ]}
        nonce={nonce}
      />
      {children}
    </>
  );
}
