import { useTranslations } from "next-intl";
import { defaultCodeForStatus, isErrorCode } from "@/lib/api/error-codes";

/**
 * An API failure in the reader's language.
 *
 * The server answers in English, in the `error` member of the v4 envelope
 * (lib/api/v4/public-types.ts), and puts a stable `code` beside it
 * (lib/api/error-codes.ts). The sentence for a code lives in the `errors`
 * namespace as `api.<CODE>`, so an error shown in the UI reads in the language
 * the rest of the page does. A failure with no code, or a code with no sentence
 * of its own, keeps the server's message: that is still better than a generic
 * line, since the server knows things (which field, which limit) a catalog
 * entry cannot.
 *
 *   const errorText = useApiErrorText(error);
 *   {errorText && <InlineAlert>{errorText}</InlineAlert>}
 *
 * `error` is whatever the caller caught: an ApiError from apiClient, the
 * envelope itself, any Error, or a string that is already text. Pass
 * `fallback` (already translated) for what to say when it has nothing at all.
 */

/** The part of next-intl's translator this needs, so a test can pass a table. */
export interface ErrorsTranslator {
  (key: string): string;
  has(key: string): boolean;
}

/** What apiClient writes into an ApiError whose body carried no message. */
const BARE_STATUS_MESSAGE = /^API error: \d{3}$/;

interface Failure {
  message: string;
  code: string | null;
  status: number | null;
  signInHref: string | null;
}

function read(error: unknown): Failure {
  const none: Failure = {
    message: "",
    code: null,
    status: null,
    signInHref: null,
  };
  if (typeof error === "string") return { ...none, message: error.trim() };
  if (!error || typeof error !== "object") return none;
  const body = error as {
    message?: unknown;
    error?: unknown;
    code?: unknown;
    status?: unknown;
    signInHref?: unknown;
  };
  // An ApiError carries its text in `message`; the envelope as sent, in `error`.
  const text =
    typeof body.message === "string" && body.message.trim() !== ""
      ? body.message
      : typeof body.error === "string"
        ? body.error
        : "";
  return {
    message: text.trim(),
    code: typeof body.code === "string" ? body.code : null,
    status: typeof body.status === "number" ? body.status : null,
    signInHref:
      typeof body.signInHref === "string" && body.signInHref !== ""
        ? body.signInHref
        : null,
  };
}

/** The same mapping with the translator handed in, for code outside a component. */
export function apiErrorText(
  t: ErrorsTranslator,
  error: unknown,
  fallback?: string,
): string | null {
  if (error === null || error === undefined || error === "") return null;
  const failure = read(error);

  // The session ended under the reader: apiClient says where to sign in again.
  if (failure.status === 401 && failure.signInHref) return t("sessionExpired");

  if (typeof error === "string") return failure.message || (fallback ?? null);

  // A body with no message of its own (apiClient writes "API error: 502")
  // reads as the generic sentence for its status.
  const bare =
    failure.message === "" || BARE_STATUS_MESSAGE.test(failure.message);
  const code =
    failure.code ??
    (bare && failure.status !== null
      ? defaultCodeForStatus(failure.status)
      : null);
  if (code && isErrorCode(code) && t.has(`api.${code}`)) {
    return t(`api.${code}`);
  }

  if (!bare) return failure.message;
  return fallback ?? t("generic");
}

/** `apiErrorText` for a component: the translator is the reader's. */
export function useApiErrorText(
  error: unknown,
  fallback?: string,
): string | null {
  const t = useTranslations("errors");
  return apiErrorText(t as unknown as ErrorsTranslator, error, fallback);
}
