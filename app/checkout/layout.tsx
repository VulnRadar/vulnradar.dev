import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { privatePageMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = privatePageMetadata(
  "Buy Credits",
  "/checkout",
  { isSectionRoot: true },
);

export default function CheckoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SectionWords section="checkout">
      <>{children}</>
    </SectionWords>
  );
}
