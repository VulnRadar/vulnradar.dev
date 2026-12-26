import type { Metadata } from "next";
import { headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { BRAND_ONLY, sectionMessages } from "@/lib/i18n/client-messages";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { ROUTES } from "@/lib/config/client-constants";

// No counts in here, unlike the page: scripts/knowledge/compile-features-
// knowledge.mjs reads this string for the assistant's feature inventory and
// drops a description whose ${} it cannot resolve.
const DESCRIPTION =
  "The VulnRadar logo and lockup as transparent PNGs, SVG sources, one ZIP, banner sizes and avatars, with clear space, colour and type rules. No sign-in.";

export const metadata: Metadata = pageMetadata({
  title: "Brand kit",
  description: DESCRIPTION,
  path: ROUTES.BRAND,
  keywords: [
    "VulnRadar logo",
    "VulnRadar brand kit",
    "press kit",
    "logo download",
  ],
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
          { name: "Brand kit", path: ROUTES.BRAND },
        ]}
        nonce={nonce}
      />
      <NextIntlClientProvider
        messages={sectionMessages(await getMessages(), BRAND_ONLY)}
      >
        {children}
      </NextIntlClientProvider>
    </>
  );
}
