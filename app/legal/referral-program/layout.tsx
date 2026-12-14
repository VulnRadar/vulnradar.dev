import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

const TITLE = "Referral Program Terms";
const DESCRIPTION =
  "Who can join the referral program, how a referral is counted, what the new member and the referrer get and when, and when credit is taken back.";

export const metadata: Metadata = pageMetadata({
  title: "Referral Program Terms: How Referral Credit Works",
  description: DESCRIPTION,
  path: "/legal/referral-program",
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
          { name: TITLE, path: "/legal/referral-program" },
        ]}
        nonce={nonce}
      />
      {children}
    </>
  );
}
