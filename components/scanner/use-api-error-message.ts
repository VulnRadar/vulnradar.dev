import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { apiErrorText, type ErrorsTranslator } from "@/lib/ui/api-error-text";

/**
 * The reader-language sentence for an API failure, for a handler that has
 * already read the body. The hook in lib/ui/api-error-text.ts takes the error
 * at render time; these callers only have it after a fetch, so they get the
 * translator bound instead and always a string back.
 */
export function useApiErrorMessage(): (
  error: unknown,
  fallback: string,
) => string {
  const t = useTranslations("errors");
  return useCallback(
    (error, fallback) =>
      apiErrorText(t as unknown as ErrorsTranslator, error, fallback) ??
      fallback,
    [t],
  );
}
