/**
 * What one page asks its visitor for, read from the HTML we already have.
 *
 * The page is somebody else's and may be written to waste our time, so the
 * body is capped, the text is walked once per phrase with plain searches, and
 * every pattern below is anchored to one short word.
 */
import { buildPageContext, type PageContext } from "../page-context";
import { decodeEntities } from "../html/tokenizer";
import { claimedBrand, plain } from "./brands";
import type { PageUnread } from "./verdict";

const MAX_BODY = 512 * 1024;
const MAX_TEXT = 100_000;
/** Shorter than this with scripts on the page: the scripts draw the rest. */
const DRAWN_BY_SCRIPT = 80;
/** Text on either side of a mention that says what is meant by it. */
const AROUND = 120;
const MAX_MENTIONS = 40;

export interface PageSigns {
  /** A box to type a wallet's recovery phrase or private key into. */
  asksSeedPhrase: boolean;
  /** Asks for a shop's gift cards as the way to pay. */
  giftCardPayment: boolean;
  /** Card number and code typed into this page itself. */
  cardFields: boolean;
  /** Something from a known payment company is on the page. */
  knownProcessor: boolean;
  /** Asks for money to a person's own account: the name of the service. */
  personalPayment: string | null;
  passwordField: boolean;
  /** The brand the page says it is, on a site that is not that brand's. */
  claimsBrand: string | null;
  /** A link to a contact, company or policy page. */
  hasIdentity: boolean;
  /** A payment address under a title that says nothing else: that title. */
  genericPayment: string | null;
  /** Only the first part of the page was read. */
  cut: boolean;
}

const words = (list: string) => list.split("|").map(plain);

const SEED_PHRASE = words(
  "seed phrase|recovery phrase|secret phrase|mnemonic phrase|wiederherstellungsphrase|frase de recuperación|frase semilla|frase secreta|phrase de récupération|phrase secrète|frase de recuperação|リカバリーフレーズ|シードフレーズ|復元フレーズ",
);
const PRIVATE_KEY = words(
  "private key|privater schlüssel|privaten schlüssel|clave privada|clé privée|chave privada|秘密鍵",
);
/** A private key box is a wallet's only when the page is about wallets:
 *  certificate and SSH tools ask for a private key too. */
const WALLET = words(
  "wallet|bitcoin|ethereum|crypto|monedero|portefeuille|carteira|ウォレット",
);
const PHRASE_WORDS = 12;

const GIFT_CARD = words(
  "gift card|giftcard|geschenkkarte|gutscheinkarte|tarjeta regalo|tarjeta de regalo|tarjetas de regalo|carte cadeau|cartes cadeaux|cartão-presente|cartão presente|vale-presente|ギフトカード|ギフト券",
);
/** Shops whose cards are asked for by people who are not those shops. */
const CARD_SHOPS = words(
  "apple|itunes|steam|google play|amazon|razer|vanilla|walmart|target|ebay|playstation|xbox|アマゾン",
);
const PAY_WITH = words(
  "pay with|pay by|pay using|pay via|payment with|payment by|payment via|payable with|payable by|zahlen sie mit|bezahlen sie mit|zahlung mit|zahlung per|pague con|pagar con|pago con|payez avec|payer avec|payer par|paiement par|pague com|pagar com|pagamento com|で支払|でお支払",
);
const SEND_CODE = words(
  "send the code|send us the code|send me the code|send us the pin|text us the code|reply with the code|photo of the card|picture of the card|photo of the code|picture of the code|photo of the back|picture of the back|schicken sie uns den code|senden sie uns den code|envíenos el código|envoyez-nous le code|envie o código|コードを送",
);

const SEND_MONEY = words(
  "send payment|send money|send the payment|send exactly|send only|send btc|send bitcoin|send eth|send usdt|send to|pay to|pay with|pay via|payment to|payment via|payment address|deposit to|deposit address|transfer to|senden sie|überweisen sie|zahlen sie|envíe|envía|pague|envoyez|transférez|payez|envie|transfira|送金|送って|振り込",
);
/** Asking for a gift, or warning about the very thing: not a payment page. */
const GIFT = words(
  "donat|tip jar|support us|support my|buy me a coffee|spende|donacion|doação|doações|un don|寄付|投げ銭",
);
const WARNING = words(
  "scam|fraud|phishing|never |don't|do not|avoid|beware|if someone|asks you|asked you|betrug|niemals|estafa|nunca|jamais|arnaque|golpe|詐欺|決して",
);

/** Compared with a field's name once joined() has run over it. */
const CARD_NUMBER = words(
  "cardnumber|ccnumber|cardno|kartennummer|numerodetarjeta|numerotarjeta|numerodecarte|numerodocartao|カード番号",
);
const CARD_CODE = words(
  "cccsc|ccexp|cvv|cvc|securitycode|expiry|expiration|expdate|mm/yy|prüfziffer|gültigbis|caducidad|validade|有効期限",
);

/** Hosts whose script, frame or form means a payment company takes the card. */
const PROCESSORS = (
  "stripe.com stripe.network paypal.com paypalobjects.com braintreegateway.com adyen.com " +
  "squareup.com squarecdn.com square.link checkout.com worldpay.com authorize.net klarna.com " +
  "mollie.com razorpay.com shopify.com shopifycs.com mercadopago.com mercadolibre.com " +
  "pagseguro.com.br pagar.me paddle.com lemonsqueezy.com payments-amazon.com gocardless.com " +
  "cybersource.com globalpay.com payu.com recurly.com chargebee.com spreedly.com " +
  "basistheory.com verygoodvault.com sumup.com bluesnap.com nuvei.com 2checkout.com " +
  "fastspring.com xsolla.com datatrans.com saferpay.com redsys.es payplug.com pay.jp " +
  "mul-pay.jp komoju.com iugu.com wise.com"
).split(" ");

const IDENTITY = words(
  "contact|about|impressum|imprint|kontakt|legal|terms|privacy|policy|datenschutz|agb|refund|shipping|company|contacto|privacidad|condiciones|nosotros|empresa|mentions|propos|confidentialite|cgv|contato|privacidade|termos|sobre|お問い合わせ|会社概要|プライバシー|特定商取引|利用規約",
);

const PAYMENT_PATH = new Set(
  "pay payment payments checkout invoice bill billing zahlung bezahlen pago pagar paiement payer pagamento".split(
    " ",
  ),
);
const PAYMENT_TITLE = new Set(
  "instant payment payments pay secure now online checkout quick fast complete your the page zahlung sofort sicher pago pagos seguro paiement securise pagamento".split(
    " ",
  ),
);

const EMAIL = /^[^@]{1,64}@[a-z0-9-]{1,63}\.[a-z0-9.-]{2,}$/;
const PHONE = /^\+?[\d().-]{9,18}$/;
const CASHTAG = /^\$[a-z][a-z0-9_-]{1,20}[.,]?$/;
const COIN_ADDRESS =
  /^(?:bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|0x[a-fA-F0-9]{40}|T[1-9A-HJ-NP-Za-km-z]{33})$/;

const has = (text: string, list: readonly string[]) =>
  list.some((w) => text.includes(w));

/** The text around each mention of `find`, up to a fixed number of them. */
function* around(text: string, find: string): Generator<string> {
  let at = text.indexOf(find);
  for (let i = 0; at !== -1 && i < MAX_MENTIONS; i++) {
    yield text.slice(Math.max(0, at - AROUND), at + find.length + AROUND);
    at = text.indexOf(find, at + find.length);
  }
}

/** A request in earnest: it says to pay, and neither warns nor collects. */
const meansIt = (near: string) => !has(near, WARNING) && !has(near, GIFT);

function giftCardPayment(text: string): boolean {
  for (const card of GIFT_CARD) {
    for (const near of around(text, card)) {
      if (!meansIt(near)) continue;
      if (has(near, SEND_CODE)) return true;
      if (has(near, PAY_WITH) && has(near, CARD_SHOPS)) return true;
    }
  }
  return false;
}

function personalPayment(raw: string, text: string): string | null {
  const asks = (near: string, account: (word: string) => boolean) =>
    meansIt(near) && has(near, SEND_MONEY) && near.split(" ").some(account);
  const person = (w: string) => EMAIL.test(w) || PHONE.test(w);
  for (const near of around(text, "cash app")) {
    if (asks(near, (w) => CASHTAG.test(w))) return "Cash App";
  }
  for (const near of around(text, "zelle")) {
    if (asks(near, person)) return "Zelle";
  }
  for (const phrase of ["friends and family", "friends & family"]) {
    for (const near of around(text, phrase)) {
      if (near.includes("paypal") && asks(near, person)) return "PayPal";
    }
  }
  // Addresses are case-sensitive, so they are found in the page's own text.
  let seen = 0;
  for (const word of raw.split(/\s+/)) {
    if (word.length < 26 || word.length > 66 || !COIN_ADDRESS.test(word)) {
      continue;
    }
    if (++seen > MAX_MENTIONS) break;
    for (const near of around(text, word.toLowerCase())) {
      if (asks(near, () => true)) return "crypto";
    }
  }
  return null;
}

/** What a visitor reads, with a space where a tag was: ctx.text glues the end
 *  of one paragraph to the start of the next. */
function visibleText(ctx: PageContext): string {
  let out = "";
  let hidden = 0;
  for (const t of ctx.tokens) {
    if (out.length > MAX_TEXT) break;
    const script =
      t.kind !== "text" &&
      "tag" in t &&
      ["script", "style", "title"].includes(t.tag);
    if (t.kind === "start" && script) hidden += t.selfClosing ? 0 : 1;
    else if (t.kind === "end" && script) hidden = Math.max(0, hidden - 1);
    else if (t.kind === "text" && hidden === 0) out += ` ${t.text}`;
    else if (t.kind === "start" && t.tag === "input" && t.attrs.value) {
      // An address to copy usually sits in a read-only box.
      out += ` ${t.attrs.value.slice(0, 200)}`;
    }
  }
  return decodeEntities(out.slice(0, MAX_TEXT));
}

/** Everything a field says about itself, as one lowercase string. */
function fieldTexts(ctx: PageContext): { type: string; text: string }[] {
  const labels = new Map<string, string>();
  const wrapped: { start: number; end: number; text: string }[] = [];
  for (const el of ctx.elements) {
    if (el.tag !== "label") continue;
    const text = el.text.slice(0, 200);
    if (el.attrs.for) labels.set(el.attrs.for, text);
    else wrapped.push({ start: el.start, end: el.end, text });
  }
  const out: { type: string; text: string }[] = [];
  let label = 0;
  for (const el of ctx.elements) {
    if (el.tag !== "input" && el.tag !== "textarea") continue;
    const type = (el.attrs.type ?? "text").trim().toLowerCase();
    if (["hidden", "submit", "button", "checkbox", "radio"].includes(type)) {
      continue;
    }
    while (label < wrapped.length && wrapped[label]!.end <= el.start) label++;
    const around = wrapped[label];
    out.push({
      type,
      text: plain(
        [
          el.attrs.name,
          el.attrs.id,
          el.attrs.placeholder,
          el.attrs.autocomplete,
          el.attrs["aria-label"],
          el.attrs.id ? labels.get(el.attrs.id) : undefined,
          around && around.start < el.start ? around.text : undefined,
        ]
          .map((s) => (s ?? "").slice(0, 200))
          .join(" "),
      ),
    });
  }
  return out;
}

/** Spelling a field name any way it is written: card_number, cardNumber. */
const joined = (s: string) => s.replace(/[\s_.-]/g, "");

function hostIn(host: string, list: readonly string[]): boolean {
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

function hostOf(url: string | null): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

function identityLink(ctx: PageContext): boolean {
  const links = ctx.elements.filter((el) => el.tag === "a" && el.attrs.href);
  return links.some((el) => {
    const href = el.attrs.href!.trim().toLowerCase();
    // "#" and script links are what a copied page is left with.
    if (href === "" || href.startsWith("#") || href.startsWith("javascript:")) {
      return false;
    }
    return (
      has(plain(href.slice(0, 200)), IDENTITY) ||
      has(plain(el.text.slice(0, 200)), IDENTITY)
    );
  });
}

function genericPayment(path: string, title: string): string | null {
  if (!path.split("/").some((s) => PAYMENT_PATH.has(s.toLowerCase()))) {
    return null;
  }
  const said = plain(title);
  // Every word of it is one of ours, so the title is safe to show. Anything
  // but words and plain punctuation, such as a phone number, is not.
  return /^[a-z .,:|!-]{1,80}$/.test(said) &&
    said.match(/[a-z]+/g)?.every((w) => PAYMENT_TITLE.has(w))
    ? title.trim()
    : null;
}

/** The host a refresh tag sends the visitor on to, or "". */
function forwardsTo(ctx: PageContext): string {
  for (const m of ctx.metas) {
    if (m.httpEquiv?.trim() !== "refresh" || !m.content) continue;
    const content = m.content.slice(0, 4096);
    const at = content.toLowerCase().indexOf("url=");
    if (at === -1) continue;
    const to = content.slice(at + 4).replace(/['"]/g, "");
    if (URL.canParse(to, ctx.url)) return new URL(to, ctx.url).hostname;
  }
  return "";
}

export function readPageSigns(
  url: string,
  headers: Headers,
  body: string,
  cutBefore = false,
): { page: PageSigns | null; unread: PageUnread | null } {
  const ctx = buildPageContext(url, headers, body.slice(0, MAX_BODY));
  if (!ctx.isHtml) return { page: null, unread: "pageNotHtml" };

  const raw = visibleText(ctx);
  const text = plain(raw);
  const fields = fieldTexts(ctx);
  const names = fields.map((f) => joined(f.text));
  const title =
    ctx.elements.find((el) => el.tag === "title")?.text.slice(0, 200) ?? "";
  const heading =
    ctx.elements.find((el) => el.tag === "h1")?.text.slice(0, 200) ?? "";

  const phrases = SEED_PHRASE.map(joined);
  const keys = PRIVATE_KEY.map(joined);
  const aboutWallets = has(text, WALLET);
  const wordBoxes = fields.filter((f) =>
    ["text", "password"].includes(f.type),
  ).length;

  const processorHosts = [
    ...ctx.scripts.map((s) => s.resolved),
    ...ctx.frames.map((f) => f.resolved),
    ...ctx.forms.map((f) => f.resolvedAction),
    url,
  ];

  const forwards = forwardsTo(ctx);
  const unread: PageUnread | null =
    forwards !== "" && forwards !== ctx.hostname
      ? "pageForwards"
      : text.length < DRAWN_BY_SCRIPT &&
          ctx.scripts.length > 0 &&
          fields.length === 0
        ? "pageNeedsScript"
        : null;

  return {
    unread,
    page: {
      asksSeedPhrase:
        names.some((n) => has(n, phrases) || (aboutWallets && has(n, keys))) ||
        (wordBoxes >= PHRASE_WORDS &&
          SEED_PHRASE.some((p) =>
            Array.from(around(text, p)).some((near) => !has(near, WARNING)),
          )),
      giftCardPayment: giftCardPayment(text),
      cardFields:
        names.some((n) => has(n, CARD_NUMBER)) &&
        names.some((n) => has(n, CARD_CODE)),
      knownProcessor: processorHosts.some((u) => hostIn(hostOf(u), PROCESSORS)),
      personalPayment: personalPayment(raw, text),
      passwordField: fields.some((f) => f.type === "password"),
      claimsBrand:
        claimedBrand(title, ctx.hostname) ??
        claimedBrand(heading, ctx.hostname),
      hasIdentity: identityLink(ctx),
      genericPayment: genericPayment(ctx.path, title),
      cut: cutBefore || body.length > MAX_BODY,
    },
  };
}
