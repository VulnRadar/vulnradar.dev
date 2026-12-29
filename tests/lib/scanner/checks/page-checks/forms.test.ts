import { describe } from "vitest";
import { formChecks } from "@/lib/scanner/checks/page-checks/forms";
import { runPageCheckTests, type PageCheckFixtures } from "./_test-harness";

const fixtures: PageCheckFixtures = {
  "page-password-field-prefilled-value": [
    {
      description:
        "the server echoed a submitted password back into the markup",
      body: '<form method="post"><input type="password" name="password" value="Tr0ub4dor3"></form>',
      expect: "fire",
      evidenceIncludes: "value attribute",
    },
    {
      description: "an empty value is the correct rendering",
      body: '<form method="post"><input type="password" name="password" value=""></form>',
      expect: "skip",
    },
    {
      description: "an unrendered template expression is a different bug",
      body: '<form method="post"><input type="password" name="password" value="{{ old(\'password\') }}"></form>',
      expect: "skip",
    },
    {
      description: "a masked stand-in the page drew itself",
      body: '<form method="post"><input type="password" name="password" value="********"></form>',
      expect: "skip",
    },
    {
      description: "a value on a text field is ordinary form repopulation",
      body: '<form method="post"><input type="email" name="email" value="a@b.test"><input type="password" name="password"></form>',
      expect: "skip",
    },
  ],

  "page-form-password-over-http": [
    {
      description: "password field posts to an http:// action on an https page",
      url: "https://example.com/login",
      body: `<form action="http://example.com/submit" method="post"><input type="password" name="pw"></form>`,
      expect: "fire",
      evidenceIncludes: "http",
    },
    {
      description: "password field posts over https",
      url: "https://example.com/login",
      body: `<form action="https://example.com/submit" method="post"><input type="password" name="pw"></form>`,
      expect: "skip",
    },
    {
      description: "form has no password field",
      url: "https://example.com/",
      body: `<form action="http://example.com/submit" method="post"><input type="text" name="q"></form>`,
      expect: "skip",
    },
  ],
  "page-form-missing-csrf-token": [
    {
      description:
        "an account form with a session cookie that has no SameSite attribute fires",
      body: `<form action="/account/email" method="post"><input name="email"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "fire",
      evidenceIncludes: "PHPSESSID",
    },
    {
      description:
        "a login form with no cookie at all fires, as login CSRF, with the low severity noted in the evidence",
      body: `<form action="/login" method="post"><input type="password" name="pw"></form>`,
      expect: "fire",
      evidenceIncludes: "login or password",
    },
    {
      description:
        "the same account form is skipped when the session cookie is SameSite=Lax",
      body: `<form action="/account/email" method="post"><input name="email"></form>`,
      cookies: ["sessionid=abc; Secure; HttpOnly; SameSite=Lax"],
      expect: "skip",
    },
    {
      description:
        "Shopify's anonymous cart form is skipped: nothing session-like to forge",
      body: `<form method="post" action="/cart/add"><input name="id" value="1"></form>`,
      cookies: [
        "_shopify_essential=abc; HttpOnly; Secure; SameSite=Lax",
        "localization=us; Path=/",
      ],
      expect: "skip",
    },
    {
      description:
        "a form without a cookie or a password field is skipped, so a newsletter or search box does not fire",
      body: `<form action="/subscribe" method="post"><input name="email"></form>`,
      expect: "skip",
    },
    {
      description: "Moodle's sesskey counts as a token",
      body: `<form action="/user/edit.php" method="post"><input type="hidden" name="sesskey" value="x"></form>`,
      cookies: ["MoodleSession=abc; path=/; secure; SameSite=None"],
      expect: "skip",
    },
    {
      description: "Magento's form_key counts as a token",
      body: `<form action="/checkout" method="post"><input type="hidden" name="form_key" value="x"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "skip",
    },
    {
      description: "WordPress's _wpnonce counts as a token",
      body: `<form action="/wp-admin/post.php" method="post"><input type="hidden" name="_wpnonce" value="x"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "skip",
    },
    {
      description: "ASP.NET's __RequestVerificationToken counts as a token",
      body: `<form action="/Account" method="post"><input type="hidden" name="__RequestVerificationToken" value="x"></form>`,
      cookies: ["ASP.NET_SessionId=abc; path=/"],
      expect: "skip",
    },
    {
      description: "Django's csrfmiddlewaretoken counts as a token",
      body: `<form action="/save" method="post"><input type="hidden" name="csrfmiddlewaretoken" value="x"></form>`,
      cookies: ["sessionid=abc; path=/"],
      expect: "skip",
    },
    {
      description:
        "a token matched by id rather than name still counts as a token",
      body: `<form action="/save" method="post"><input type="hidden" id="csrf_token" value="x"></form>`,
      cookies: ["sessionid=abc; path=/"],
      expect: "skip",
    },
    {
      description:
        "a form that posts to another origin is skipped: your token cannot protect their endpoint",
      body: `<form action="https://example.us1.list-manage.com/subscribe/post" method="post"><input name="EMAIL"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "skip",
    },
    {
      description: "POST form with a csrf token field",
      body: `<form action="/save" method="post"><input type="hidden" name="csrf_token" value="x"><input type="text" name="name"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "skip",
    },
    {
      description: "GET form is not state-changing",
      body: `<form action="/search" method="get"><input type="text" name="q"></form>`,
      cookies: ["PHPSESSID=abc; path=/"],
      expect: "skip",
    },
    {
      description:
        "a CSRF cookie is not a session cookie, so a form beside only XSRF-TOKEN is skipped",
      body: `<form action="/subscribe" method="post"><input name="email"></form>`,
      cookies: ["XSRF-TOKEN=abc; Secure; SameSite=None"],
      expect: "skip",
    },
  ],
  "page-form-cross-origin-action": [
    {
      description: "non-password form posts to a third-party origin",
      url: "https://example.com/",
      body: `<form action="https://payments.example.net/charge" method="post"><input name="amount"></form>`,
      expect: "fire",
      evidenceIncludes: "a different origin",
    },
    {
      description: "form posts to the same origin",
      url: "https://example.com/",
      body: `<form action="/save" method="post"><input name="amount"></form>`,
      expect: "skip",
    },
  ],
  "page-password-field-autocomplete-wrong": [
    {
      description: "password field with no autocomplete attribute",
      body: `<form><input type="password" name="pw"></form>`,
      expect: "fire",
    },
    {
      description: "password field with autocomplete=current-password",
      body: `<form><input type="password" name="pw" autocomplete="current-password"></form>`,
      expect: "skip",
    },
    {
      description: "password field with autocomplete=new-password",
      body: `<form><input type="password" name="pw" autocomplete="new-password"></form>`,
      expect: "skip",
    },
  ],
  "page-form-password-cross-origin": [
    {
      description: "password field posts to a third-party origin",
      url: "https://example.com/login",
      body: `<form action="https://auth.other.net/login" method="post"><input type="password" name="pw"></form>`,
      expect: "fire",
      evidenceIncludes: "a different origin",
    },
    {
      description: "password field posts to the site's own host over http",
      url: "https://example.com/login",
      body: `<form action="http://example.com/login" method="post"><input type="password" name="pw"></form>`,
      expect: "skip",
    },
    {
      description: "password field posts to another host over http",
      url: "https://example.com/login",
      body: `<form action="http://auth.other.net/login" method="post"><input type="password" name="pw"></form>`,
      expect: "fire",
    },
    {
      description: "password field posts to the same origin",
      url: "https://example.com/login",
      body: `<form action="/login" method="post"><input type="password" name="pw"></form>`,
      expect: "skip",
    },
    {
      description: "cross-origin form without a password field",
      url: "https://example.com/",
      body: `<form action="https://payments.example.net/charge" method="post"><input name="amount"></form>`,
      expect: "skip",
    },
  ],
};

describe("page-checks/forms", () => {
  runPageCheckTests(formChecks, fixtures);
});
