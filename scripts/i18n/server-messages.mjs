import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Every sentence an API route can answer an error with, read from the source:
 * what is passed to ApiResponse, and every `error:` a route or the library
 * behind it returns. A value in the sentence becomes a slot: "Try again in {0}
 * minutes." The translations in lib/i18n/server-text are keyed by these, and
 * tests/lib/i18n/server-text.test.ts holds the two together.
 */
const FOLDERS = ["app/api/internal", "app/api/v4", "lib"];
/**
 * What the code above puts together or puts into a slot, so no one line of it
 * holds the sentence.
 */
const PIECES = [
  "under a minute",
  "a minute",
  ...["second", "minute", "hour", "day", "team", "team member"].flatMap(
    (noun) => [`1 ${noun}`, `{0} ${noun}s`],
  ),
  "held",
  "released",
  "rejected",
  "reversed",
  "on hold",
  "signed up",
  "converted",
  "pending payout",
  "paid",
  "2FA attempts",
  "attempts",
  "domains added recently",
  "login attempts",
  "password attempts",
  "tag changes",
  "test deliveries",
  "verdicts",
  "verification attempts",
  "Teams",
  "API keys",
  "Verified domains",
  "Scheduled scans",
  "reset attempts",
  "signup attempts",
  "reset attempts for this email",
  "signup attempts for this email",
  "Webhooks",
  "Team members",
  "URLs per bulk scan",
  "Opening GitHub issues from findings",
  "Slack, Discord and Microsoft Teams alerts",
  "The custom badge builder",
  "name",
  "subject",
  "message",
  "{0} characters",
  "Too many {0}. Try again in {1}.",
];
/** Files whose fixed sentences reach a person through another route. */
const WHOLE_FILES = [
  "lib/scanner/failure-messages.ts",
  "lib/api/scan-error-message.ts",
];
/** The properties an answer keeps its sentence in, by where it is built. */
function sentenceProperties(file) {
  if (file === "lib/auth/password-strength.ts") return /^label$/;
  // A success message counts as well, where a page shows it.
  if (/^(app\/api\/internal|lib\/(admin|account))/.test(file)) {
    return /^(error|message|reason)$/;
  }
  // A reason that is stored, logged or shown by its code.
  if (
    /check-research|deprecation|stale-scan|evidence-class|classif|finding-recheck/.test(
      file,
    )
  ) {
    return /^error$/;
  }
  return /^(error|reason)$/;
}
/** Not answers to a browser: mail, logs, workers, and the AI's own prompts. */
const SKIPPED =
  /(^|\/)(node_modules|messages|docs|changelog|ai|email|updater|checks|checks-data|seo|marketing)\/|\/(deprecation|stale-scan-sweep)\.ts/;

function sourceFiles(root, dir) {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .map((file) => `${dir}/${file.replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".ts") && !SKIPPED.test(file));
}

/**
 * The sentences an expression can be; [] when only running it would tell. A
 * name is looked up among the constants (`LIMIT_MESSAGE`,
 * `ERROR_MESSAGES.NOT_FOUND`).
 */
function sentences(node, constants) {
  const of = (child) => sentences(child, constants);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    const text = constants.get(node.getText());
    return text === undefined ? [] : [text];
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return of(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...of(node.whenTrue), ...of(node.whenFalse)];
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    node.templateSpans.forEach((span, i) => {
      text += `{${i}}${span.literal.text}`;
    });
    return [text];
  }
  if (ts.isBinaryExpression(node)) {
    const left = of(node.left);
    const right = of(node.right);
    if (node.operatorToken.kind !== ts.SyntaxKind.PlusToken) {
      return [...left, ...right];
    }
    return left.length === 1 && right.length === 1 ? [left[0] + right[0]] : [];
  }
  return [];
}

/** `NAME = "text"` and `GROUP = { NAME: "text" }`, wherever they are. */
function textConstants(sources) {
  const constants = new Map();
  const text = (node) =>
    node && ts.isStringLiteralLike(node) ? node.text : "";
  for (const source of sources) {
    const visit = (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        /^[A-Z_\d]+$/.test(node.name.getText())
      ) {
        const name = node.name.getText();
        let value = node.initializer;
        while (
          value &&
          (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))
        )
          value = value.expression;
        if (text(value)) constants.set(name, text(value));
        if (value && ts.isObjectLiteralExpression(value)) {
          for (const property of value.properties) {
            if (ts.isPropertyAssignment(property) && text(property.initializer))
              constants.set(
                `${name}.${property.name.getText()}`,
                text(property.initializer),
              );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return constants;
}

export function serverMessages(root = process.cwd()) {
  const found = new Map(PIECES.map((piece) => [piece, "PIECES"]));
  const sources = FOLDERS.flatMap((dir) => sourceFiles(root, dir)).map((file) =>
    ts.createSourceFile(
      file,
      readFileSync(join(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
    ),
  );
  const constants = textConstants(sources);
  for (const source of sources) {
    const whole = WHOLE_FILES.includes(source.fileName);
    const properties = sentenceProperties(source.fileName);
    const take = (node) => {
      for (const text of sentences(node, constants)) {
        // "team_ownership" is a code, and "scanId is required" speaks to
        // somebody calling the API by hand: neither is a sentence on a page.
        if (/^[^A-Z{"]/.test(text) || !/[a-z,] [a-z{]/i.test(text)) continue;
        if (!found.has(text)) found.set(text, source.fileName);
      }
    };
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        /^ApiResponse\.(?!success)\w+$/.test(node.expression.getText())
      ) {
        const [first] = node.arguments;
        if (first && ts.isObjectLiteralExpression(first)) {
          const message = first.properties.find(
            (p) => ts.isPropertyAssignment(p) && p.name.getText() === "message",
          );
          if (message) take(message.initializer);
        } else if (first) take(first);
      }
      if (
        ts.isPropertyAssignment(node) &&
        properties.test(node.name.getText())
      ) {
        take(node.initializer);
      }
      // refuse(404, "Webhook not found"): a service's own shorthand.
      if (
        ts.isCallExpression(node) &&
        /^(bad|refuse|refused|refusedFor)$/.test(node.expression.getText())
      ) {
        node.arguments.forEach(take);
      }
      // planLimitMessage(...), and ERROR_MESSAGES.REQUIRED_FIELD("Name").
      if (
        ts.isFunctionDeclaration(node) &&
        node.name?.text.endsWith("Message")
      ) {
        const returned = (child) => {
          if (ts.isReturnStatement(child) && child.expression) {
            take(child.expression);
          } else ts.forEachChild(child, returned);
        };
        returned(node);
      }
      if (
        ts.isPropertyAssignment(node) &&
        ts.isArrowFunction(node.initializer) &&
        /^[A-Z_\d]+$/.test(node.name.getText())
      ) {
        take(node.initializer.body);
      }
      if (
        whole &&
        (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
      ) {
        take(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}
