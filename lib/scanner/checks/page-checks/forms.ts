/**
 * Form security checks built on the parsed form/input structure.
 *
 * The legacy detectors in `checks/headers.ts` (`form-action-http`
 * and `form-no-action-https`) regex the raw body for
 * `<form`/`<input` substrings, so markup that appears inside a JavaScript
 * string literal is indistinguishable from a real form (see the engine audit,
 * section 2). These checks read `ctx.forms`, which comes from the tokenizer
 * and resolves the form's action URL against the page URL, so they only fire
 * on forms that actually exist in the markup.
 */

import type { PageCheck } from "../../check-types";
import { excerpt } from "../../check-types";
import { redactValueAttribute } from "../../page-context";
import { looksLikeCsrfFieldName } from "../../csrf-names";

export const formChecks: PageCheck[] = [
  {
    id: "page-form-password-over-http",
    title: "Password field submits over plain HTTP",
    category: "content",
    severity: "critical",
    method: "dom-structure",
    description:
      "A form containing a password field submits to an http:// URL, so credentials are sent unencrypted.",
    riskImpact:
      "Anyone on the network path between the browser and the server, or in control of an intermediate proxy, can read the submitted password in plaintext.",
    explanation:
      "The form's resolved action attribute uses the http scheme. Even when the page itself loads over HTTPS, the browser will submit this specific form over plain HTTP.",
    fixSteps: [
      "Change the form action to an https:// URL.",
      "Serve the entire site over HTTPS and redirect http:// to https://.",
    ],
    codeExamples: [],
    needs: ["forms"],
    dedupeGroup: "form-over-http",
    run(ctx) {
      const offending = ctx.forms.filter(
        (f) => f.passwordFields.length > 0 && f.submitsOverHttp,
      );
      if (offending.length === 0) return null;
      return {
        evidence: `${offending.length} form(s) with a password field submit over HTTP.`,
        excerpts: offending.map((f) =>
          excerpt("form action", f.resolvedAction ?? f.action ?? "(unset)"),
        ),
      };
    },
  },

  {
    id: "page-form-missing-csrf-token",
    title: "State-changing form has no visible anti-CSRF token",
    category: "content",
    severity: "medium",
    method: "dom-structure",
    confidence: 55,
    description:
      "A form that submits with POST, PUT, PATCH, or DELETE has no hidden field that looks like a CSRF token, on a page that sets a session cookie a cross-site request would carry, or on a form with a password field.",
    riskImpact:
      "Without a token the server must rely on another mechanism (SameSite cookies, custom headers checked server-side) to block cross-site submission; if it does not, an attacker's page can submit this form on a logged-in user's behalf, or log a visitor into the attacker's account.",
    explanation:
      "A missing token only matters when a forged request would carry something that authenticates the victim. This check therefore skips forms that post to another origin, forms with a token under any common name (csrf, sesskey, form_key, _wpnonce and so on), and pages whose session cookies are all SameSite=Lax or Strict. It fires when a session-like cookie has SameSite=None or no SameSite attribute, or when the form has a password field. It is still a heuristic: it only sees the rendered HTML, not the server-side validation, so a framework that verifies a custom request header or an Origin check will trigger it without being vulnerable.",
    fixSteps: [
      "Include a per-session anti-CSRF token as a hidden form field and validate it server-side.",
      "Set SameSite=Lax or Strict on the session cookie, which stops most cross-site POSTs by itself.",
      "If CSRF protection is enforced another way (double-submit cookie, custom header, Origin check), confirm it applies to this form and disregard this finding.",
    ],
    codeExamples: [],
    references: ["https://owasp.org/www-community/attacks/csrf"],
    needs: ["forms"],
    run(ctx) {
      const sessionCookies = ctx.cookies.filter((c) => c.sessionLike);
      // Lax and Strict stop a cross-site POST from carrying the cookie, so the
      // token is defence in depth there, not a hole. An absent attribute counts
      // as exposed: Firefox and Safari do not apply Lax by default.
      if (
        sessionCookies.length > 0 &&
        sessionCookies.every(
          (c) => c.sameSite === "lax" || c.sameSite === "strict",
        )
      ) {
        return null;
      }
      const exposed = sessionCookies.find(
        (c) => c.sameSite === null || c.sameSite === "none",
      );
      const mutating = ctx.forms.filter(
        (f) =>
          ["post", "put", "patch", "delete"].includes(f.method) &&
          !f.crossOrigin,
      );
      const offending = mutating.filter(
        (f) =>
          !f.inputs.some(
            (i) =>
              looksLikeCsrfFieldName(i.name) || looksLikeCsrfFieldName(i.id),
          ) &&
          (exposed !== undefined || f.passwordFields.length > 0),
      );
      if (offending.length === 0) return null;
      return {
        severity: exposed ? "medium" : "low",
        evidence: exposed
          ? `${offending.length} of ${mutating.length} state-changing form(s) have no hidden CSRF-token-shaped field, and the session cookie ${exposed.name} would travel with a cross-site POST.`
          : `${offending.length} login or password form(s) have no hidden CSRF-token-shaped field, so a forged request could sign a visitor into another account.`,
        excerpts: offending.map((f) =>
          excerpt(
            "form",
            `method=${f.method} action=${f.action ?? "(page URL)"}`,
          ),
        ),
      };
    },
  },

  {
    id: "page-form-cross-origin-action",
    title: "Form submits to a different origin than the page",
    category: "content",
    severity: "low",
    method: "dom-structure",
    confidence: 65,
    description:
      "A form's action attribute points at an origin other than the page serving it.",
    riskImpact:
      "Data entered into the form, including anything auto-filled by the browser, is sent to a third party. This is expected for hosted payment or newsletter widgets, but unexpected on a form that looks first-party.",
    explanation:
      "The resolved action URL's origin differs from the page's origin. This is common and legitimate for payment processors and embedded widgets, so it is reported at low severity and confidence rather than treated as a defect.",
    fixSteps: [
      "Confirm the third-party origin is an intended integration.",
      "If the form should stay first-party, correct the action attribute.",
    ],
    codeExamples: [],
    needs: ["forms"],
    run(ctx) {
      const offending = ctx.forms.filter(
        (f) =>
          f.crossOrigin &&
          f.passwordFields.length === 0 &&
          // Signing in through another site ends with a form of this kind.
          !f.inputs.some((i) =>
            /^(?:SAMLRe(?:quest|sponse)|wresult|id_token)$/.test(i.name ?? ""),
          ),
      );
      if (offending.length === 0) return null;
      return {
        evidence: `${offending.length} form(s) submit to a different origin.`,
        excerpts: offending.map((f) =>
          excerpt("form action", f.resolvedAction ?? f.action ?? "(unset)"),
        ),
      };
    },
  },

  {
    id: "page-password-field-autocomplete-wrong",
    title: "Password field uses the wrong autocomplete token",
    category: "content",
    severity: "low",
    method: "dom-structure",
    confidence: 75,
    description:
      'A password input does not declare autocomplete="current-password" or autocomplete="new-password", so the browser cannot offer its built-in password manager integration or breach-checked new password generation.',
    riskImpact:
      "Not a direct vulnerability, but it degrades the browser and password manager's ability to warn about reused or breached passwords and to generate strong ones on signup.",
    explanation:
      'WHATWG HTML defines autocomplete="current-password" for login forms and autocomplete="new-password" for registration and password-change forms. autocomplete="off" or an absent attribute disables this integration.',
    fixSteps: [
      'Add autocomplete="current-password" to login password fields.',
      'Add autocomplete="new-password" to signup and password-change fields.',
    ],
    codeExamples: [
      {
        label: "Login field",
        language: "html",
        code: '<input type="password" name="password" autocomplete="current-password">',
      },
    ],
    needs: ["forms"],
    run(ctx) {
      const offending = ctx.forms.flatMap((f) =>
        f.passwordFields.filter(
          (p) =>
            p.autocomplete !== "current-password" &&
            p.autocomplete !== "new-password",
        ),
      );
      if (offending.length === 0) return null;
      return {
        evidence: `${offending.length} password field(s) missing autocomplete="current-password" or "new-password".`,
        excerpts: offending.map((p) =>
          excerpt("input", redactValueAttribute(p.raw)),
        ),
      };
    },
  },

  {
    id: "page-form-password-cross-origin",
    title: "Password field submits to a different origin than the page",
    category: "content",
    severity: "high",
    method: "dom-structure",
    confidence: 70,
    description:
      "A form containing a password field submits to an origin other than the one serving the page.",
    riskImpact:
      "The credential is sent directly to a third party rather than to the site the user believes they are logging into. This is expected for a small number of legitimate identity-provider integrations, but on a form that otherwise looks first-party, it is a strong phishing/credential-harvesting indicator, or at minimum a third-party dependency for handling raw passwords.",
    explanation:
      "The form's resolved action origin differs from the page origin, and the form contains at least one password field. `page-form-cross-origin-action` deliberately excludes forms with a password field to avoid double-reporting; this check exists specifically for that excluded case, because a cross-origin password submission is a materially different risk than a cross-origin newsletter signup. Legitimate cases include a hosted login widget (Auth0, Okta) deliberately posting to its own domain; confirm the third-party origin is an intended identity provider before treating this as a defect.",
    fixSteps: [
      "Confirm the third-party origin is a trusted, intended authentication provider.",
      "If not, correct the form action to submit to the site's own backend, or proxy the login request server-side.",
    ],
    codeExamples: [],
    needs: ["forms"],
    run(ctx) {
      const offending = ctx.forms.filter(
        (f) =>
          f.crossOrigin &&
          f.passwordFields.length > 0 &&
          // Its own host over http is page-form-password-over-http.
          !(f.submitsOverHttp && new URL(f.resolvedAction!).host === ctx.host),
      );
      if (offending.length === 0) return null;
      return {
        evidence: `${offending.length} form(s) with a password field submit to a different origin.`,
        excerpts: offending.map((f) =>
          excerpt("form action", f.resolvedAction ?? f.action ?? "(unset)"),
        ),
      };
    },
  },
  {
    id: "page-password-field-prefilled-value",
    title: "Password field rendered with a pre-filled value",
    category: "content",
    severity: "high",
    method: "dom-structure",
    description:
      "A password input carries a value attribute, which means the server wrote a password back into the markup it sent.",
    riskImpact:
      "That password is now in the page, and the page goes everywhere a page goes: the browser's disk cache, the back-forward history entry, any proxy that logs bodies, any HTML the user saves or emails, and the screenshot they attach to a support ticket. It usually arrives here through a well-meaning form-redisplay path that echoes every submitted field back after a validation error, which means it happens on exactly the requests where the user typed the real password.",
    explanation:
      "Browsers never need a password field to be pre-filled: the password manager fills it client-side, without the value ever being in the document the server sent. A value attribute on a password input is always the server having put it there.",
    fixSteps: [
      "Never echo a submitted password back into the form, even on a validation error. Re-render the field empty.",
      "Exclude password fields from any generic old-input or form-repopulation helper the framework provides.",
      "Send Cache-Control: no-store on any response that renders a login or password-change form.",
    ],
    codeExamples: [
      {
        label: "Repopulate everything except the password",
        language: "html",
        code: '<input type="email" name="email" value="{{ old(\'email\') }}">\n<!-- The password field is rendered empty, always. -->\n<input type="password" name="password" autocomplete="current-password">',
      },
    ],
    references: [
      "https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html",
    ],
    run(ctx) {
      const bad = ctx.inputs.filter(
        (i) =>
          i.type === "password" &&
          i.value !== null &&
          i.value.trim().length >= 4 &&
          // A template expression that never rendered is a different bug, and
          // reporting it as a leaked password would be wrong.
          !/^\s*(?:\{\{|\{%|\$\{|<%|<\?|\[\[|%\(|#\{)/.test(i.value) &&
          // A masked stand-in the page draws so the field looks populated.
          !/^[*•.●]+$/.test(i.value.trim()),
      );
      if (bad.length === 0) return null;
      return {
        evidence: `${bad.length === 1 ? "A password field is" : `${bad.length} password fields are`} rendered with a value attribute: ${bad.map((b) => b.name ?? b.id ?? "(unnamed)").join(", ")}.`,
        excerpts: bad
          .slice(0, 2)
          .map((b) =>
            excerpt(
              "Field",
              `<input type="password" name="${b.name ?? ""}" value="***">`,
            ),
          ),
      };
    },
  },
];
