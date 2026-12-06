/**
 * Two terms dates, two jobs. TERMS_UPDATED_AT decides who must re-accept (and
 * the API refuses keys, the browser extension's included, until they do).
 * TERMS_REVISED_AT is only shown: it is the Terms' "last updated" date and the
 * revision signed-in users are told about once in a dismissible notice.
 */

/** True when an acceptance predates the re-accept date. A missing or
 *  unparseable date never blocks anyone. */
export function needsTermsReaccept(
  tosAcceptedAt: string,
  termsUpdatedAt: string | null | undefined,
): boolean {
  if (!termsUpdatedAt) return false;
  return new Date(tosAcceptedAt) < new Date(termsUpdatedAt);
}

/** The date the Terms and the Acceptable Use Policy show: the later of the
 *  two, so raising TERMS_UPDATED_AT past the revision still shows on the page.
 *  Both are YYYY-MM-DD, which compares correctly as a string. */
export function termsShownDate(
  termsUpdatedAt: string,
  termsRevisedAt: string,
): string {
  return termsRevisedAt > termsUpdatedAt ? termsRevisedAt : termsUpdatedAt;
}

export function termsRevisionStorageKey(termsRevisedAt: string): string {
  return `vr-terms-revision-dismissed:${termsRevisedAt}`;
}

export function showTermsRevisionNotice(
  tosAcceptedAt: string | null | undefined,
  termsRevisedAt: string | null | undefined,
  dismissed: boolean,
): boolean {
  if (dismissed || !tosAcceptedAt || !termsRevisedAt) return false;
  return new Date(tosAcceptedAt) < new Date(termsRevisedAt);
}
