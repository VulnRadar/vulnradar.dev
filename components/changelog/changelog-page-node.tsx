import type { Metadata } from "next";
import { WebPageStructuredData } from "@/components/seo/structured-data";

/**
 * The page's own JSON-LD node, taken from the metadata the page publishes so
 * the two cannot disagree. Every changelog page is a list of releases or of
 * the changes in one, hence CollectionPage.
 */
export function ChangelogPageNode({
  metadata,
  path,
  nonce,
}: {
  metadata: Metadata;
  path: string;
  nonce?: string;
}) {
  return (
    <WebPageStructuredData
      type="CollectionPage"
      path={path}
      name={String(metadata.title)}
      description={String(metadata.description)}
      nonce={nonce}
    />
  );
}
