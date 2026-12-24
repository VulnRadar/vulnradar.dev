import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

const TITLE = "Security Hall of Fame";

export const metadata: Metadata = pageMetadata({
  title: "Security Hall of Fame: Thanks to Our Reporters",
  description:
    "People who reported valid vulnerabilities in VulnRadar responsibly. There is no paid bounty; this is where we say thank you.",
  path: "/security/hall-of-fame",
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
          { name: "Security", path: "/security" },
          { name: TITLE, path: "/security/hall-of-fame" },
        ]}
        nonce={nonce}
      />
      {children}
    </>
  );
}
