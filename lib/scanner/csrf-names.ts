/**
 * What a form field NAME says about anti-CSRF protection.
 *
 * A token field is not always called `csrf`: Moodle's is `sesskey`, Magento's
 * `form_key`, WordPress's `_wpnonce`, ASP.NET's `__RequestVerificationToken`,
 * Django's `csrfmiddlewaretoken`, Rails' `authenticity_token`. A bare `token`
 * is accepted on purpose, because a page that bothered to add one is far more
 * likely to be defended than not, and a miss here costs a false finding.
 */
const CSRF_FIELD_NAME =
  /csrf|xsrf|_token|^token$|nonce|sesskey|logintoken|form_key|__requestverification/i;

export function looksLikeCsrfFieldName(name: string | null): boolean {
  return name !== null && CSRF_FIELD_NAME.test(name);
}
