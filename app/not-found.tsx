import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NotFoundView } from "@/components/shared/not-found-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("errors");
  return {
    title: t("notFoundMetaTitle"),
    robots: { index: false, follow: false },
  };
}

export default function NotFound() {
  return <NotFoundView />;
}
