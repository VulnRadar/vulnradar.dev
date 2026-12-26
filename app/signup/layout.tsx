import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { WebPageStructuredData } from "@/components/seo/structured-data";
import { APP_NAME, BILLING_PLAN_LIMITS } from "@/lib/config/constants";

const TITLE = "Create a Free Scanner Account, No Card";

// ?redirect=<path> variants are noindex by header (middleware.ts), so they
// drop hreflang.
export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: TITLE,
    omitLanguages: (await headers()).get("x-vr-noindex") === "1",
    // A plain template with the sentinel handled after it, not a ternary inside:
    // scripts/knowledge/compile-features-knowledge.mjs reads this literal and can
    // only resolve simple interpolations, and -1 means unlimited.
    description:
      `Create a free ${APP_NAME} account. ${BILLING_PLAN_LIMITS.free} scans a day, full API access, and scan history kept for as long as your account is open. No card required.`.replace(
        "-1 scans a day",
        "Unlimited scans",
      ),
    path: "/signup",
    keywords: [
      "free security scanner account",
      "sign up vulnerability scanner",
    ],
  });
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <SectionWords section="signup">
      <>
        <WebPageStructuredData
          path="/signup"
          name={TITLE}
          description={String((await generateMetadata()).description)}
          nonce={nonce}
        />
        {children}
      </>
    </SectionWords>
  );
}
