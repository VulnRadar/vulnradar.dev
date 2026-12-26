import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { WebPageStructuredData } from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "Donate: Fund Open-Source Scanner Development";
const DESCRIPTION = `${APP_NAME} is GPL-3.0 and free to self-host. Donations fund scanner development, detection research, and hosting for the public instance.`;

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: "/donate",
  keywords: ["support open source security", "donate open source"],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <SectionWords section="donate">
      <>
        <WebPageStructuredData
          path="/donate"
          name={TITLE}
          description={DESCRIPTION}
          nonce={nonce}
        />
        {children}
      </>
    </SectionWords>
  );
}
