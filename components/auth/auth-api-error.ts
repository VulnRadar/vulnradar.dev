/**
 * Words for a failed auth request, chosen by what happened and never by the
 * server's own sentence: that one is English, and a sign-in page in Japanese
 * should not break into it. The status carries everything these forms act on,
 * so a response body is only read for the flags the form branches on.
 *
 * The translator is passed in because this file is shared by client
 * components and by the plain functions beside them.
 */
export type AuthTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/**
 * The message for a response that was not ok: a limiter and a server fault
 * read the same on every form, and anything else is what the form says went
 * wrong for it.
 */
export function failureText(
  t: AuthTranslator,
  status: number,
  fallbackKey: string,
): string {
  if (status === 429) return t("errTooMany");
  if (status >= 500) return t("errServer");
  return t(fallbackKey);
}
