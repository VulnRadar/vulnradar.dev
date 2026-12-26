import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { DemoShell } from "@/components/demo/demo-shell";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  SoftwareStructuredData,
  WebPageStructuredData,
} from "@/components/seo/structured-data";

const TITLE = "Live Demo: Scan Any URL Without an Account";
const DESCRIPTION =
  "Run a real scan of any public URL without signing up. Same detection engine as the full scanner, with the response evidence and a fix for every finding.";

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: "/demo",
  keywords: [
    "free website security scan",
    "online vulnerability scanner",
    "security scan demo",
  ],
});

export default async function DemoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <SectionWords section="demo">
      <>
        <WebPageStructuredData
          path="/demo"
          name={TITLE}
          description={DESCRIPTION}
          nonce={nonce}
        />
        <SoftwareStructuredData nonce={nonce} />
        <DemoShell>{children}</DemoShell>
      </>
    </SectionWords>
  );
}
