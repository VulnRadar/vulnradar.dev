import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { getCheckDef } from "@/lib/scanner/registry";
import { DEFAULT_LOCALE, isLocale } from "@/lib/i18n/config";
import { translationAvailable } from "@/lib/support/translate";
import {
  englishFields,
  generateFindingTranslation,
  readCachedFindingTranslation,
  sourceHash,
} from "@/lib/i18n/finding-translation";

/** Per reader: plenty for clicking through a result, not for scripting it. */
const READER_LIMIT = { maxAttempts: 30, windowSeconds: 60 };

/**
 * New translations per instance per day, cached answers not counted. Readers
 * only translate the checks they open, so a normal instance fills its cache
 * well inside this; it bounds what an anonymous caller asking for every check
 * in every language (thousands of pairs) can make the operator's provider spend.
 */
const DAILY_NEW_TRANSLATIONS = { maxAttempts: 500, windowSeconds: 86_400 };

/**
 * POST /api/internal/findings/translate { checkId, locale }
 *
 * One check's own text (lib/i18n/finding-translation.ts) in a non-English
 * language. Readable by anyone who can see a result, including a shared report
 * or a host page, since it is the product's text and not the scan's: nothing
 * about any scan is sent or returned. That is why it is limited per user or
 * per IP, and why the instance has a daily ceiling on new translations.
 *
 * Answers { fields, cached }, or { fields: null } when the reader should see
 * English: no provider, the ceiling reached, a refusal or a bad answer.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  const reader = session
    ? `user:${session.userId}`
    : `ip:${rateLimitIpKey(await getClientIp())}`;
  const rl = await checkRateLimit({
    key: `finding-translate:${reader}`,
    ...READER_LIMIT,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many translations at once. Try again in a minute." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { checkId, locale } = parsed.data;

  // getCheckDef indexes a plain object, so "constructor" finds a function on
  // its prototype; only a definition that carries this id is a check.
  const def = typeof checkId === "string" ? getCheckDef(checkId) : undefined;
  if (!def || def.id !== checkId)
    return ApiResponse.badRequest("Unknown check id.");
  if (!isLocale(locale) || locale === DEFAULT_LOCALE) {
    return ApiResponse.badRequest(
      "The locale must be one of the app's languages other than English.",
    );
  }

  const english = englishFields(def);
  const hash = sourceHash(english);
  const cached = await readCachedFindingTranslation(def.id, locale, hash);
  if (cached) return NextResponse.json({ fields: cached, cached: true });

  if (!translationAvailable()) return NextResponse.json({ fields: null });
  const ceiling = await checkRateLimit({
    key: "finding-translate:instance-daily",
    ...DAILY_NEW_TRANSLATIONS,
  });
  if (!ceiling.allowed) return NextResponse.json({ fields: null });

  const fields = await generateFindingTranslation(
    def.id,
    english,
    locale,
    hash,
  );
  return NextResponse.json(
    fields ? { fields, cached: false } : { fields: null },
  );
});
