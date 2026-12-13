import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "When to use the contact form, when to open a ticket, what the ticket statuses mean, and how to report a bug or a wrong docs page.";

export const metadata: Metadata = pageMetadata({
  title: "Getting help: Contact Form, Tickets, Bug Reports",
  description: DESCRIPTION,
  path: "/docs/support",
  keywords: ["support ticket", "contact support", "report a bug"],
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
          { name: "Getting help", path: "/docs/support" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Getting help"
        description={DESCRIPTION}
        path="/docs/support"
        nonce={nonce}
      />
      {children}
    </>
  );
}
