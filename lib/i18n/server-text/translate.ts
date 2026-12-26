import { NextResponse } from "next/server";
import { LOCALE_COOKIE, resolveLocale, type Locale } from "@/lib/i18n/config";
import { globalSingleton } from "@/lib/runtime/global-singleton";

type Words = Readonly<Record<string, string>>;
type Translate = (english: string) => string;

const FILES: Record<
  Exclude<Locale, "en">,
  () => Promise<{ default: Words }>
> = {
  de: () => import("./de.json"),
  es: () => import("./es.json"),
  fr: () => import("./fr.json"),
  ja: () => import("./ja.json"),
  "pt-BR": () => import("./pt-BR.json"),
};

const translators = globalSingleton(
  "vulnradar.i18n.server-text",
  () => new Map<string, Promise<Translate>>(),
);

const SLOT = /\{(\d+)\}/;

/** A sentence with values in it, as the pattern that finds them again. */
function pattern(english: string): RegExp {
  const source = english
    .split(/\{\d+\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("([^]*?)");
  return new RegExp(`^${source}$`);
}

/**
 * Finds a sentence the server wrote in English among the translated ones,
 * and does the same for the values in it: "5 minutes" is one of ours too.
 * Anything it does not know stays as it is.
 */
export function translator(words: Words): Translate {
  const patterns = Object.entries(words)
    .filter(([english]) => SLOT.test(english))
    // The most specific first: "{0} is required." would take many others.
    .sort(([a], [b]) => fixed(b) - fixed(a))
    .map(([english, translated]) => [pattern(english), translated] as const);
  const translate = (english: string): string => {
    if (Object.hasOwn(words, english)) return words[english];
    // Longer than any sentence of ours: not worth trying every pattern on.
    if (english.length > 1000) return english;
    for (const [expression, translated] of patterns) {
      const values = expression.exec(english)?.slice(1).map(translateValue);
      if (values) {
        return translated.replace(/\{(\d+)\}/g, (_, i) => values[Number(i)]);
      }
    }
    return english;
  };
  /** A value can also be a list: "A number, A special character". */
  const translateValue = (value: string) => {
    const whole = translate(value);
    return whole === value
      ? value.split(", ").map(translate).join(", ")
      : whole;
  };
  return translate;
}

const fixed = (english: string) => english.replace(/\{\d+\}/g, "").length;

function loadTranslator(locale: Exclude<Locale, "en">): Promise<Translate> {
  let ready = translators.get(locale);
  if (!ready) {
    ready = FILES[locale]().then((file) => translator(file.default));
    translators.set(locale, ready);
  }
  return ready;
}

function localeOf(request: Request): Locale {
  const cookie = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  return resolveLocale({
    cookie,
    acceptLanguage: request.headers.get("accept-language"),
  });
}

/** Whether a page made this call: a script sends an Authorization header. */
function readerLocale(request: unknown): Exclude<Locale, "en"> | null {
  if (!(request instanceof Request) || request.headers.has("authorization")) {
    return null;
  }
  const locale = localeOf(request);
  return locale === "en" ? null : locale;
}

/** One of the server's sentences, for the person whose page asked. */
export async function inReadersWords(
  request: unknown,
  english: string,
): Promise<string> {
  const locale = readerLocale(request);
  return locale ? (await loadTranslator(locale))(english) : english;
}

/** No answer that carries a sentence is longer; a whole scan is. */
const MAX_BODY = 20_000;

/**
 * An answer with its `error` or `message` in the language the person is
 * reading the site in. A script keeps the English that the API documents.
 */
export async function inReadersLanguage(
  request: unknown,
  response: NextResponse,
): Promise<NextResponse> {
  const locale = readerLocale(request);
  if (
    !locale ||
    // What a page reads carries data; what it changes answers in a sentence.
    (response.status < 400 && (request as Request).method === "GET") ||
    !response.headers.get("content-type")?.includes("application/json")
  ) {
    return response;
  }
  try {
    const text = await response.clone().text();
    if (text.length > MAX_BODY) return response;
    const body = JSON.parse(text);
    const translate = await loadTranslator(locale);
    let changed = false;
    for (const key of ["error", "message"]) {
      if (typeof body?.[key] !== "string") continue;
      const translated = translate(body[key]);
      changed ||= translated !== body[key];
      body[key] = translated;
    }
    if (!changed) return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return NextResponse.json(body, { status: response.status, headers });
  } catch (error) {
    console.error("[i18n] An answer stayed in English:", error);
    return response;
  }
}
