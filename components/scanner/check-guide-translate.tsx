"use client";

import { useRouter } from "next/navigation";
import { FindingTranslationToggle } from "./finding-translation-toggle";

/**
 * "Show in Deutsch" on a check's own page. The answer is stored for the check,
 * and the server reads it from there: this only asks for it and renders the
 * page again.
 */
export function CheckGuideTranslate({ checkId }: { checkId: string }) {
  const router = useRouter();
  return (
    <FindingTranslationToggle
      checkId={checkId}
      onFieldsChange={() => router.refresh()}
      className="mt-4"
    />
  );
}
