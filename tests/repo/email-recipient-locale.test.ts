import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  ROOT,
  forEachSource,
  relativePath,
  sourceFiles,
  stripComments,
} from "./_source-files";

/**
 * Mail is written in the language of the person it goes TO.
 *
 * The request's language is the sender's: the admin resetting a password, the
 * teammate sending an invite, the staff member answering a ticket. A worker
 * has no request at all. So two things are held here, mechanically:
 *
 *   1. A file that sends mail does not read the request's language, unless it
 *      is listed below with the reason the request's language IS the
 *      recipient's.
 *   2. Nothing renders mail without a resolved locale. Every builder takes
 *      the recipient's locale as a required argument and every call passes
 *      one, since a default is how a caller forgets to look the recipient
 *      up. sendEmail's own lookup by address only dresses the shell of a
 *      hand-built message; it never translates a body.
 */

/** A call that sends mail, directly or through the notification gate. */
const SENDS_MAIL =
  /\b(?:sendEmail|sendNotificationEmail|sendEmailVerification)\s*\(/;

/** Reading the language off the request: the cookie, the header, next-intl. */
const READS_REQUEST_LOCALE =
  /\.get\(\s*LOCALE_COOKIE\s*\)|\bresolveLocale\s*\(|\bnegotiateLocale\s*\(|\bgetLocale\s*\(|["']accept-language["']/i;

/**
 * Files that both send mail and read the request's language, each with why
 * that is the recipient's language and not a sender's.
 */
const READS_REQUEST_LOCALE_ON_PURPOSE: Record<string, string> = {
  "app/api/internal/auth/signup/route.ts":
    "the person signing up is the recipient: their browser's language is saved as the new account's own setting, and the verification mail uses that saved value",
  "app/api/v3/auth/oauth/[provider]/callback/route.ts":
    "saves the browser's language as a new account's own setting; every mail sent here is to that same person, and is resolved by sendEmail from the account",
};

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

interface Builder {
  /** Position of the `locale` parameter, -1 when there is none. */
  localeIndex: number;
  localeOptional: boolean;
}

/**
 * The template builders: every exported function in lib/email/email.ts whose
 * name ends in Email, apart from the sender itself. Read from the source, so
 * a new builder is held to the rule the day it is written.
 */
function emailBuilders(): Map<string, Builder> {
  const sf = parse(path.join(ROOT, "lib/email/email.ts"));
  const found = new Map<string, Builder>();
  ts.forEachChild(sf, (node) => {
    if (!ts.isFunctionDeclaration(node) || !node.name) return;
    const name = node.name.text;
    if (!name.endsWith("Email") || name === "sendEmail") return;
    if (!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      return;
    const localeIndex = node.parameters.findIndex(
      (p) => p.name.getText(sf) === "locale",
    );
    const param = node.parameters[localeIndex];
    found.set(name, {
      localeIndex,
      localeOptional: !!param && (!!param.questionToken || !!param.initializer),
    });
  });
  return found;
}

describe("mail in the recipient's language", () => {
  it("never reads the request's language in a file that sends mail", () => {
    const offenders: string[] = [];
    forEachSource(["app", "lib"], (src, file) => {
      const code = stripComments(src);
      if (!SENDS_MAIL.test(code) || !READS_REQUEST_LOCALE.test(code)) return;
      if (READS_REQUEST_LOCALE_ON_PURPOSE[file]) return;
      offenders.push(file);
    });
    expect(
      offenders,
      "These send mail and read the language of the request, which is the sender's. Resolve the recipient's with resolveRecipientLocale (lib/i18n/recipient-locale.ts), or leave locale out and let sendEmail do it.",
    ).toEqual([]);
  });

  it("has no stale entries in its list of deliberate readers", () => {
    const stale = Object.keys(READS_REQUEST_LOCALE_ON_PURPOSE).filter(
      (file) => {
        let code: string;
        try {
          code = stripComments(readFileSync(path.join(ROOT, file), "utf8"));
        } catch {
          return true;
        }
        return !SENDS_MAIL.test(code) || !READS_REQUEST_LOCALE.test(code);
      },
    );
    expect(stale).toEqual([]);
  });

  it("resolves the recipient's locale in sendEmail when the builder gave none", () => {
    const src = stripComments(
      readFileSync(path.join(ROOT, "lib/email/email.ts"), "utf8"),
    );
    const start = src.indexOf("export async function sendEmail(");
    expect(start).toBeGreaterThan(-1);
    const signature = src.slice(
      start,
      src.indexOf("}: SendEmailOptions", start),
    );
    expect(signature).not.toMatch(/\blocale\s*=/);
    const body = src.slice(start, src.indexOf("\nexport ", start + 1));
    expect(body).toMatch(/resolveRecipientLocale\(\{\s*email:\s*to\s*\}\)/);
  });

  it("gives no builder in lib/email a default locale", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(ROOT, "lib/email"))) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/\blocale\??\s*:\s*Locale\s*=/.test(code)) {
        offenders.push(relativePath(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("makes every builder in lib/email/email.ts take a required locale", () => {
    const builders = emailBuilders();
    // A scanner that found nothing would pass for the wrong reason.
    expect(builders.size).toBeGreaterThan(60);
    const wrong = [...builders]
      .filter(([, b]) => b.localeIndex < 0 || b.localeOptional)
      .map(([name, b]) =>
        b.localeIndex < 0
          ? `${name}: no locale parameter`
          : `${name}: locale is optional or defaulted`,
      );
    expect(
      wrong,
      "A builder renders subject, preheader, text and html in the recipient's language, so it has to be told which one. sendEmail only dresses the shell: a builder with no locale sends English inside a translated frame.",
    ).toEqual([]);
  });

  it("gives no exported function in lib/email an optional or defaulted locale", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(ROOT, "lib/email"))) {
      const sf = parse(file);
      ts.forEachChild(sf, (node) => {
        if (!ts.isFunctionDeclaration(node) || !node.name) return;
        if (
          !node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        )
          return;
        for (const param of node.parameters) {
          if (param.name.getText(sf) !== "locale") continue;
          if (param.questionToken || param.initializer) {
            offenders.push(`${relativePath(file)}: ${node.name.text}`);
          }
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("passes the locale at every call of a builder in app/ and lib/", () => {
    const builders = emailBuilders();
    const offenders: string[] = [];
    let calls = 0;
    for (const dir of ["app", "lib"]) {
      for (const file of sourceFiles(path.join(ROOT, dir))) {
        const sf = parse(file);
        const visit = (node: ts.Node) => {
          if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const name = ts.isIdentifier(callee)
              ? callee.text
              : ts.isPropertyAccessExpression(callee)
                ? callee.name.text
                : undefined;
            const builder = name ? builders.get(name) : undefined;
            if (builder && relativePath(file) !== "lib/email/email.ts") {
              calls++;
              // The argument has to be a resolved locale: a value named for
              // one, or the lookup that produces it. Any other first argument
              // is a call written for the old signature, where the locale is
              // missing and the next argument has slid into its place.
              const arg = node.arguments[builder.localeIndex];
              if (!arg || !/locale/i.test(arg.getText(sf))) {
                const { line } = sf.getLineAndCharacterOfPosition(
                  node.getStart(sf),
                );
                offenders.push(`${relativePath(file)}:${line + 1} ${name}`);
              }
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(sf);
      }
    }
    expect(calls).toBeGreaterThan(60);
    expect(offenders).toEqual([]);
    // Parses every .ts and .tsx file in app/ and lib/.
  }, 60_000);

  it("never pins a message to English at the call site", () => {
    const offenders: string[] = [];
    forEachSource(["app", "lib"], (src, file) => {
      const code = stripComments(src);
      if (!SENDS_MAIL.test(code)) return;
      if (/\blocale\s*:\s*(?:DEFAULT_LOCALE|["']en["'])/.test(code)) {
        offenders.push(file);
      }
    });
    expect(offenders).toEqual([]);
  });
});
