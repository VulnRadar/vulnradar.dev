import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { WebPageStructuredData } from "@/components/seo/structured-data";

const TITLE = "Contact: Bugs, False Positives, and Support";
const DESCRIPTION =
  "Get in touch with the VulnRadar team about bugs, false positives, feature requests, security disclosures, or enterprise and self-hosted deployments.";

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: "/contact",
  keywords: ["contact support", "report false positive", "security disclosure"],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <SectionWords section="contact">
      <>
        <WebPageStructuredData
          type="ContactPage"
          path="/contact"
          name={TITLE}
          description={DESCRIPTION}
          nonce={nonce}
        />
        {children}
      </>
    </SectionWords>
  );
}
