import type { PasswordRequirement } from "@/lib/auth/password-strength";
import { APP_NAME, PASSWORD_MIN_LENGTH } from "@/lib/config/client-constants";
import type { AuthTranslator } from "@/components/auth/auth-api-error";

/**
 * lib/auth/password-strength.ts is shared with the server and writes its
 * labels and advice in English, so the screens that show them translate them
 * here: requirements by their id, the strength by its level, and the advice by
 * matching the sentence the analyzer wrote.
 * tests/components/auth/password-copy.test.ts reads the analyzer's source and
 * fails when a sentence is added there that nothing here recognises.
 */

const STRENGTH_KEYS = [
  "strengthTooWeak",
  "strengthWeak",
  "strengthFair",
  "strengthStrong",
  "strengthVeryStrong",
] as const;

export function strengthLabel(level: number, t: AuthTranslator): string {
  return t(STRENGTH_KEYS[Math.min(Math.max(level, 0), 4)]);
}

const REQUIREMENT_KEYS: Record<string, string> = {
  lowercase: "reqLowercase",
  uppercase: "reqUppercase",
  number: "reqNumber",
  special: "reqSpecial",
  "no-email": "reqNoEmail",
  "no-name": "reqNoName",
  "no-app-name": "reqNoAppName",
  "not-common": "reqNotCommon",
};

export function requirementLabel(
  requirement: PasswordRequirement,
  t: AuthTranslator,
): string {
  if (requirement.id === "length") {
    return t("reqLength", { count: PASSWORD_MIN_LENGTH });
  }
  const key = REQUIREMENT_KEYS[requirement.id];
  return key ? t(key, { app: APP_NAME }) : requirement.label;
}

/** The analyzer's advice sentences, each as the message that says it. */
const HINTS: {
  pattern: RegExp;
  key: string;
  values?: (match: RegExpMatchArray) => Record<string, number>;
}[] = [
  {
    pattern: /^Use at least (\d+) characters/,
    key: "hintMinLength",
    values: (m) => ({ count: Number(m[1]) }),
  },
  { pattern: /^Mix uppercase and lowercase/, key: "hintMixCase" },
  { pattern: /^Add numbers/, key: "hintAddNumbers" },
  { pattern: /^Include special characters/, key: "hintAddSpecial" },
  {
    pattern: /^Use at least (\d+) different character types \(you have (\d+)\)/,
    key: "hintCharTypes",
    values: (m) => ({ needed: Number(m[1]), count: Number(m[2]) }),
  },
  { pattern: /^This is a commonly used password/, key: "hintCommon" },
  { pattern: /^Contains keyboard patterns/, key: "hintKeyboard" },
  {
    pattern: /^Contains (\d+) sequential/,
    key: "hintSequential",
    values: (m) => ({ count: Number(m[1]) }),
  },
  {
    pattern: /^Contains (\d+) repeated/,
    key: "hintRepeated",
    values: (m) => ({ count: Number(m[1]) }),
  },
];

/** The advice for the first warning or suggestion, in the reader's language. */
export function passwordHint(
  advice: string | undefined,
  t: AuthTranslator,
): string | undefined {
  if (!advice) return undefined;
  for (const { pattern, key, values } of HINTS) {
    const match = advice.match(pattern);
    if (match) return t(key, values?.(match));
  }
  return t("hintFallback");
}

/** Whether `advice` is one the analyzer can write, for the drift test. */
export function isKnownHint(advice: string): boolean {
  return HINTS.some(({ pattern }) => pattern.test(advice));
}
