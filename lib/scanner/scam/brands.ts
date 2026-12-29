/** Which brands a scam page is likely to pose as, and when an address does. */
import { domainToUnicode } from "node:url";
import { platformOf } from "../platform-hosts";
import { registrableDomain } from "../root-domain";

interface Brand {
  /** The name as one lowercase word, which is how it appears in an address. */
  word: string;
  name: string;
  /** Sites of its own beside `<word>.com` and its national domains. */
  domains?: readonly string[];
}

/**
 * Left out on purpose: names that are ordinary words or surnames (Chase, Wise,
 * Ledger) and products people host themselves under the vendor's name
 * (Outlook, WordPress, GitLab), because an honest page carries those too.
 */
const BRANDS: readonly Brand[] = [
  {
    word: "paypal",
    name: "PayPal",
    domains: ["paypal-community.com", "paypal-business.com"],
  },
  { word: "netflix", name: "Netflix" },
  { word: "amazon", name: "Amazon", domains: ["amazonaws.com", "aws.dev"] },
  { word: "apple", name: "Apple", domains: ["icloud.com"] },
  { word: "icloud", name: "iCloud", domains: ["apple.com"] },
  {
    word: "microsoft",
    name: "Microsoft",
    domains: [
      "microsoftonline.com",
      "live.com",
      "office.com",
      "outlook.com",
      "azure.com",
    ],
  },
  {
    word: "google",
    name: "Google",
    domains: ["youtube.com", "gmail.com", "withgoogle.com"],
  },
  { word: "gmail", name: "Gmail", domains: ["google.com"] },
  {
    word: "facebook",
    name: "Facebook",
    domains: ["fb.com", "meta.com", "messenger.com"],
  },
  {
    word: "instagram",
    name: "Instagram",
    domains: ["facebook.com", "meta.com"],
  },
  {
    word: "whatsapp",
    name: "WhatsApp",
    domains: ["facebook.com", "meta.com"],
  },
  { word: "linkedin", name: "LinkedIn" },
  { word: "dropbox", name: "Dropbox" },
  { word: "docusign", name: "Docusign", domains: ["docusign.net"] },
  { word: "spotify", name: "Spotify" },
  { word: "roblox", name: "Roblox" },
  { word: "coinbase", name: "Coinbase" },
  { word: "binance", name: "Binance", domains: ["binance.us"] },
  { word: "metamask", name: "MetaMask", domains: ["metamask.io"] },
  { word: "venmo", name: "Venmo", domains: ["paypal.com"] },
  { word: "revolut", name: "Revolut" },
  { word: "fedex", name: "FedEx" },
  { word: "wellsfargo", name: "Wells Fargo" },
  { word: "bankofamerica", name: "Bank of America", domains: ["bofa.com"] },
  { word: "citibank", name: "Citibank", domains: ["citi.com"] },
  { word: "hsbc", name: "HSBC" },
  { word: "barclays", name: "Barclays", domains: ["barclaycardus.com"] },
  { word: "santander", name: "Santander", domains: ["gruposantander.es"] },
  { word: "postbank", name: "Postbank", domains: ["deutsche-bank.de"] },
  { word: "bbva", name: "BBVA", domains: ["bbvanet.com.mx"] },
  { word: "nubank", name: "Nubank" },
  { word: "bradesco", name: "Bradesco", domains: ["bradesco.com.br"] },
  { word: "rakuten", name: "Rakuten", domains: ["rakuten-card.co.jp"] },
  { word: "mercari", name: "Mercari" },
  { word: "mercadolibre", name: "Mercado Libre" },
  { word: "mercadolivre", name: "Mercado Livre" },
];

/** Address words that turn a brand name into a pretence of being it. */
const BAIT = new Set([
  "login",
  "logon",
  "signin",
  "secure",
  "security",
  "verify",
  "verification",
  "account",
  "accounts",
  "update",
  "billing",
  "confirm",
  "unlock",
  "refund",
  "wallet",
  "payment",
]);

/** Words that say what a sign-in page is for and not whose blog it is. */
const SIGN_IN_WORDS = new Set(
  (
    "log login logon in sign signin into to on your my the an a account accounts id online banking " +
    "bank secure security verify verification welcome back official site website web home page " +
    "portal access center centre update confirm billing payment payments pay wallet continue " +
    "anmelden anmeldung einloggen konto mein ihr ihrem ihre bei zu " +
    "iniciar sesion inicia cuenta tu su en de la acceder acceso ingresar banca linea " +
    "connexion connectez vous connecter se votre compte identifiez espace client " +
    "entrar acessar acesse conta sua seu na no com www"
  ).split(" "),
);

/** Lowercase, no accents, straight quotes, single spaces, nothing invisible. */
export function plain(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/\s+/)
    .join(" ")
    .trim();
}

/** Letters from other alphabets that are drawn like a Latin one. */
const DRAWN_LIKE: Record<string, string> = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "l",
  ӏ: "l",
  ѕ: "s",
  ԁ: "d",
  ո: "n",
  ο: "o",
  α: "a",
  ν: "v",
  "0": "o",
  "1": "l",
  i: "l",
  "3": "e",
  "4": "a",
  "5": "s",
};

/** A name as the eye reads it, so paypa1 and paypal come out the same. */
function drawn(label: string): string {
  return Array.from(plain(label), (c) => DRAWN_LIKE[c] ?? c)
    .join("")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w");
}

function firstLabel(domain: string): string {
  return domain.split(".", 1)[0]!;
}

/** The brand's own site: its listed domains, or its name under .com or a
 *  national ending. */
function ownedBy(brand: Brand, domain: string): boolean {
  if (brand.domains?.includes(domain)) return true;
  if (firstLabel(domain) !== brand.word) return false;
  return domain.endsWith(".com") || domain.slice(-3, -2) === ".";
}

/**
 * The brand this address is dressed up as, or null: a look-alike spelling
 * (paypa1), the name joined to a sign-in word (paypal-login), or the brand's
 * real domain written in front of another one.
 *
 * The bare name under an ending we do not know is left alone, because brands
 * register those themselves.
 */
export function lookalikeOf(host: string): string | null {
  const domain = registrableDomain(host);
  const platform = platformOf(host);
  const inFront = platform
    ? host.slice(0, -platform.suffix.length - 1)
    : host.slice(0, Math.max(0, host.length - domain.length - 1));
  const label = domainToUnicode(
    platform ? inFront.split(".").at(-1)! : firstLabel(domain),
  );
  const parts = label.split("-");
  const lure = parts.some((p) => BAIT.has(plain(p)));
  for (const brand of BRANDS) {
    if (ownedBy(brand, domain)) continue;
    const look = drawn(brand.word);
    if (label !== brand.word && drawn(label) === look) return brand.name;
    if (lure && parts.some((p) => drawn(p) === look)) return brand.name;
    if (`.${inFront}.`.includes(`.${brand.word}.com.`)) return brand.name;
  }
  return null;
}

/** What a heading says once the sign-in words are gone. */
function claim(heading: string): string {
  return plain(heading.slice(0, 200))
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "" && !SIGN_IN_WORDS.has(w))
    .join("");
}

/**
 * The brand a heading claims the page to be, when the page is not on that
 * brand's site. "PayPal: Log in" claims it; "Log In - PayPal Tips" is a page
 * about it and does not.
 */
export function claimedBrand(heading: string, host: string): string | null {
  const said = claim(heading);
  const brand = BRANDS.find((b) => claim(b.name) === said);
  if (!brand || ownedBy(brand, registrableDomain(host))) return null;
  return brand.name;
}
