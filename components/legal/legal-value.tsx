import {
  APP_URL as SITE_URL,
  LEGAL_ENTITY,
} from "@/lib/config/client-constants";
import * as operator from "@/lib/config/operator";
import { useFormatters } from "@/lib/i18n/hooks";
import { escapeRegExp } from "@/lib/utils/escape";

/**
 * Something this deployment fills in: a name, an address, a date. It prints
 * what is in it and nothing else. The translator (components/docs/
 * docs-translate.ts) never reads it, so the sentence around it has one key
 * whoever runs the site, and nobody's name or address reaches a translation
 * file.
 */
export function LegalValue({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** A date inside a legal sentence, the way the reader's language writes it. */
export function LegalDate({ date }: { /** YYYY-MM-DD. */ date: string }) {
  return <>{useFormatters({ timeZone: "UTC" }).longDate(date) ?? date}</>;
}

const { name, description, legalParty, addressLine } = operator.OPERATOR;

// The longer ones first: the legal party starts with the name.
const OWN = [
  name && [name, description].filter(Boolean).join(", "),
  name && legalParty,
  name,
  addressLine,
  LEGAL_ENTITY.governingState,
].filter(Boolean);
const OWN_VALUE = new RegExp(`(${OWN.map(escapeRegExp).join("|") || "(?!)"})`);

/** A sentence of lib/config/operator.ts, with what the owner set as values. */
function withValues(sentence: string) {
  return (
    <>
      {sentence
        .split(OWN_VALUE)
        .map((part, i) =>
          i % 2 ? <LegalValue key={i}>{part}</LegalValue> : part,
        )}
    </>
  );
}

/**
 * lib/config/operator.ts for a legal page. `name`, `description` and
 * `addressLine` are still text: put them in a LegalValue.
 */
export const OPERATOR = {
  name,
  description,
  addressLine,
  party: withValues(operator.OPERATOR.party),
  partyAtStart: withValues(operator.OPERATOR.partyAtStart),
  legalParty: withValues(legalParty),
  legalPartyAtStart: withValues(operator.OPERATOR.legalPartyAtStart),
  legalPartyInCapitals: name ? (
    <LegalValue>{legalParty.toUpperCase()}</LegalValue>
  ) : (
    legalParty.toUpperCase()
  ),
  operatedBy: withValues(operator.OPERATOR.operatedBy),
  /** Follows "contact us ...", so it starts with its space. Or "". */
  postalAddress:
    addressLine && withValues(` Our postal address is ${addressLine}.`),
} as const;

export const APP_URL = <LegalValue>{SITE_URL}</LegalValue>;
export const LEGAL_OPERATOR_SENTENCE = withValues(
  operator.LEGAL_OPERATOR_SENTENCE,
);
export const TERMS_GOVERNING_LAW = withValues(operator.TERMS_GOVERNING_LAW);
export const DISCLAIMER_GOVERNING_LAW = withValues(
  operator.DISCLAIMER_GOVERNING_LAW,
);
