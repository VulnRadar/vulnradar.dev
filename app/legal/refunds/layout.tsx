import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

const TITLE = "Refund Policy";
const DESCRIPTION =
  "The 14-day refund on the first purchase of a paid plan, how renewals and credit packs are treated, and how to cancel.";

export const metadata: Metadata = pageMetadata({
  title: "Refund Policy: 14 Days on Your First Purchase",
  description: DESCRIPTION,
  path: "/legal/refunds",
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
          { name: TITLE, path: "/legal/refunds" },
        ]}
        nonce={nonce}
      />
      {children}
    </>
  );
}
