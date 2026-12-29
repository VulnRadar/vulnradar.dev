import type { ScamVerdictId } from "@/lib/scanner/scam/verdict";

/**
 * Made-up pages the scam check has to tell apart, all on reserved names. The
 * honest ones come first on purpose: each is a page that shares words or shape
 * with a scam, and none of them may ever be called high risk.
 */
export interface ScamPage {
  name: string;
  url: string;
  /** Days since the domain was registered, or null when it is not known. */
  days: number | null;
  html: string;
  verdict: ScamVerdictId;
  /** Reason ids that must be there. */
  reasons?: string[];
}

const page = (title: string, body: string, head = "") =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;

const FOOTER = `<footer><a href="/about">About us</a> <a href="/contact">Contact</a> <a href="/privacy">Privacy policy</a></footer>`;

const CARD_FIELDS = `<form action="/charge" method="post"><label>Card number <input name="card_number" autocomplete="cc-number"></label><input name="expiry" placeholder="MM / YY"><input name="cvv" placeholder="CVV"><button>Pay</button></form>`;

const INTRO =
  "<p>Welcome. This page tells you what we do, how it works and what happens next, in a few plain sentences.</p>";

/** A valid-looking address that belongs to nobody we know: 40 hex digits. */
const ETH = `0x${"12ab".repeat(10)}`;

export const HONEST_PAGES: ScamPage[] = [
  {
    name: "a new shop that takes cards through a known processor",
    url: "https://new-shop.example/",
    days: 12,
    html: page(
      "Hand-made mugs",
      `${INTRO}<h1>Mugs from our kiln</h1><p>Every mug is thrown by hand. Add one to your basket.</p>${FOOTER}`,
      `<script src="https://js.stripe.com/v3/"></script>`,
    ),
    verdict: "no-signs",
    reasons: ["registeredDays"],
  },
  {
    name: "a new shop with its own card form that says who it is",
    url: "https://new-shop.example/checkout",
    days: 12,
    html: page("Checkout", `${INTRO}${CARD_FIELDS}${FOOTER}`),
    verdict: "no-signs",
  },
  {
    name: "a new shop whose checkout takes its own gift card codes",
    url: "https://new-shop.example/cart",
    days: 12,
    html: page(
      "Your basket",
      `${INTRO}<label>Gift card or discount code <input name="gift_card_code"></label><p>Pay with a gift card, credit card or bank transfer. We will send the gift card by email.</p>${FOOTER}`,
    ),
    verdict: "no-signs",
  },
  {
    name: "an invoice page with a known processor and no footer",
    url: "https://billing.shop.example/invoice/8841",
    days: 3200,
    html: page(
      "Invoice",
      `<h1>Invoice 8841</h1><p>Amount due 120.00. Pay this invoice by card. A receipt is sent to your inbox.</p>`,
      `<script src="https://js.stripe.com/v3/"></script>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a payment link on a young domain with a known processor",
    url: "https://studio.example/pay/8841",
    days: 40,
    html: page(
      "Payment",
      `<h1>Payment</h1><p>Amount due 120.00 for design work in March. You pay on the next page.</p><iframe src="https://checkout.stripe.com/c/x"></iframe>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "an article that warns about wallet and gift card scams",
    url: "https://crypto-blog.example/scams",
    days: 20,
    html: page(
      "How crypto scams work",
      `<h1>How crypto scams work</h1><p>Never type your seed phrase or private key into a website. Scammers ask you to pay with Apple gift cards and to send the codes. If someone asks you to send money by Zelle to help@example.com, stop. A scammer may say: send Bitcoin to this address: ${ETH}. Do not.</p><textarea name="comment" placeholder="Leave a comment"></textarea>${FOOTER}`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a wallet guide that explains what a recovery phrase is",
    url: "https://wallet-guide.example/recovery",
    days: 900,
    html: page(
      "What is a recovery phrase?",
      `<h1>What is a recovery phrase?</h1><p>A recovery phrase is a list of 12 words your wallet shows once. Write it on paper. Enter your recovery phrase only in the wallet app itself.</p><input type="search" name="q" placeholder="Search the guide">${FOOTER}`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a certificate tool that reads a private key",
    url: "https://tls-tools.example/key-matcher",
    days: 15,
    html: page(
      "Certificate key matcher",
      `${INTRO}<textarea name="private_key" placeholder="Paste your private key"></textarea><textarea name="cert"></textarea>`,
    ),
    verdict: "be-careful",
  },
  {
    name: "a charity that shows a crypto donation address",
    url: "https://cat-rescue.example/",
    days: 25,
    html: page(
      "Cat rescue",
      `${INTRO}<p>Donate: send Ethereum to ${ETH} and help us feed forty cats this winter.</p>${FOOTER}`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a gift card shop that sells named cards",
    url: "https://cards.example/",
    days: 2000,
    html: page(
      "Gift cards by email",
      `${INTRO}<p>Buy Apple gift cards and Steam gift cards. We accept PayPal and bank cards, and we will send your code by email.</p>${FOOTER}`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a brand signing in on its own site",
    url: "https://www.paypal.com/signin",
    days: 9000,
    html: page(
      "Log in to your PayPal account",
      `<h1>PayPal</h1><p>Enter your email address and your password to go on to your account.</p><form action="/signin" method="post"><input type="email" name="e"><input type="password" name="p"></form>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a bank signing in on its national site",
    url: "https://www.hsbc.co.uk/security/logon",
    days: null,
    html: page(
      "HSBC online banking: log on",
      `<p>Enter your username and your password to reach your accounts and your cards.</p><form method="post"><input name="u"><input type="password" name="p"></form>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a blog about a brand with its own admin sign-in",
    url: "https://paypal-tips.example/wp-login.php",
    days: 60,
    html: page(
      "Log In ‹ PayPal Tips — WordPress",
      `<h1>Powered by WordPress</h1><p>Type your username or email address and your password to manage this blog.</p><form method="post"><input name="log"><input type="password" name="pwd"></form>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a product's bare sign-in page",
    url: "https://app.saas.example/login",
    days: 1500,
    html: page(
      "Login",
      `<h1>Sign in</h1><p>Use your work email address and your password to open your projects.</p><form method="post"><input type="email" name="e"><input type="password" name="p"></form>`,
    ),
    verdict: "no-signs",
  },
  {
    name: "a library that asks for a card number",
    url: "https://library.example/account",
    days: 6000,
    html: page(
      "My library account",
      `${INTRO}<form method="post"><label>Library card number <input name="card_number"></label><input type="password" name="pin"></form>`,
    ),
    verdict: "no-signs",
  },
];

/** The shape of page people report: an ordinary link, a pushy payment page. */
const instantPayment = (request: string) =>
  page(
    "Instant Payment",
    `<h1>Instant Payment</h1><p>Your order is reserved for the next fifteen minutes. Complete it now.</p>${request}`,
  );

export const SUSPECT_PAGES: ScamPage[] = [
  {
    name: "a young payment page with no payment request we can read",
    url: "https://shop-order.example/pay/sam",
    days: 25,
    html: instantPayment("<button>Continue</button>"),
    verdict: "be-careful",
    reasons: ["registeredDays", "noContact", "genericPayment"],
  },
  {
    name: "the same page asking for a personal Cash App payment",
    url: "https://shop-order.example/pay/sam",
    days: 25,
    html: instantPayment(
      "<p>Send payment with Cash App to $samexample and keep the screenshot.</p>",
    ),
    verdict: "high-risk",
    reasons: ["personalPayment", "registeredDays"],
  },
  {
    name: "the same request on an old domain",
    url: "https://shop-order.example/pay/sam",
    days: 4000,
    html: instantPayment(
      "<p>Send payment with Cash App to $samexample and keep the screenshot.</p>",
    ),
    verdict: "be-careful",
    reasons: ["personalPayment"],
  },
  {
    name: "a fake wallet page that asks for the recovery phrase",
    url: "https://wallet-restore.example/",
    days: 400,
    html: page(
      "Restore wallet",
      `<h1>Restore your wallet</h1><p>Your wallet is out of sync. Enter your words below to connect it again.</p><textarea placeholder="Enter your 12-word secret recovery phrase"></textarea>`,
    ),
    verdict: "high-risk",
    reasons: ["asksSeedPhrase", "noContact"],
  },
  {
    name: "a wallet page with twelve word boxes, in German",
    url: "https://wallet-restore.example/",
    days: 5,
    html: page(
      "Wallet verbinden",
      `<p>Geben Sie Ihre Wiederherstellungsphrase ein, um Ihre Wallet wieder zu verbinden.</p>${'<input type="text" name="w">'.repeat(12)}${FOOTER}`,
    ),
    verdict: "high-risk",
    reasons: ["asksSeedPhrase", "registeredDays"],
  },
  {
    name: "a fine to be paid with gift cards",
    url: "https://tax-office.example/",
    days: 200,
    html: page(
      "Outstanding fine",
      `<h1>Outstanding fine</h1><p>You must settle this today. Pay with Apple gift cards and send the codes to our officer.</p>`,
    ),
    verdict: "high-risk",
    reasons: ["giftCardPayment", "noContact"],
  },
  {
    name: "card fields on a young page that does not say who runs it",
    url: "https://parcel-fee.example/",
    days: 3,
    html: page(
      "Delivery fee",
      `<h1>Your parcel is waiting</h1><p>A small fee of 1.99 is due before we can deliver your parcel.</p>${CARD_FIELDS}`,
    ),
    verdict: "high-risk",
    reasons: ["cardFields", "registeredDays"],
  },
  {
    name: "the same card fields when the age could not be checked",
    url: "https://parcel-fee.example/",
    days: null,
    html: page(
      "Delivery fee",
      `<h1>Your parcel is waiting</h1><p>A small fee of 1.99 is due before we can deliver your parcel.</p>${CARD_FIELDS}`,
    ),
    verdict: "be-careful",
    reasons: ["cardFields"],
  },
  {
    name: "a brand's sign-in on somebody else's domain",
    url: "https://account-check.example/",
    days: 700,
    html: page(
      "PayPal: Log in to your account",
      `<h1>PayPal</h1><p>Confirm your email address and your password to keep using your account.</p><form method="post"><input type="email"><input type="password"></form>`,
    ),
    verdict: "high-risk",
    reasons: ["brandSignIn", "noContact"],
  },
  {
    name: "a look-alike address with nothing on it yet",
    url: "https://paypa1.example/",
    days: 2,
    html: page("Coming soon", `${INTRO}<p>We are building something new.</p>`),
    verdict: "be-careful",
    reasons: ["lookalikeHost"],
  },
  {
    name: "a look-alike address with a password form",
    url: "https://paypal-login.example/",
    days: 2,
    html: page(
      "Welcome back",
      `${INTRO}<form method="post"><input type="email"><input type="password"></form>`,
    ),
    verdict: "high-risk",
    reasons: ["lookalikeHost", "registeredDays"],
  },
];
