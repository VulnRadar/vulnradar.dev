/**
 * What the account holder gets when staff run a support action, so the
 * confirmation can say it first. Everything not listed here emails them.
 * tests/lib/admin/action-notice.test.ts holds both lists to the route.
 */
export const BELL_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "revoke_badge",
  "clear_rate_limits",
  "reset_daily_limit",
  "reset_ai_usage",
  "reset_github_review_usage",
  "reset_free_github_trial",
  "verify_email",
  "clear_avatar",
]);

export const SILENT_ACTIONS: ReadonlySet<string> = new Set(["impersonate"]);

export function actionSendsEmail(action: string): boolean {
  return !BELL_ONLY_ACTIONS.has(action) && !SILENT_ACTIONS.has(action);
}

/** `description` with a last sentence saying whether the person is emailed. */
export function withActionNotice(description: string, action: string): string {
  const notice = actionSendsEmail(action)
    ? "They get an email about this."
    : BELL_ONLY_ACTIONS.has(action)
      ? "No email is sent; they see a notice in the app."
      : "Nothing is sent to them.";
  return `${description.replace(/\.$/, "")}. ${notice}`;
}
