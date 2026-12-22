/**
 * Who operates this instance, as the legal pages, the emails and the assistant
 * say it. Every value comes from the settings in .env.example section 11 and
 * ships empty, so an instance whose owner set nothing says "the operator of
 * this instance" and names nobody.
 *
 * SERVER ONLY. The address and the DMCA agent's details are rendered by the
 * pages that show them and are never sent to the browser for the rest. What a
 * client component prints (the name, the governing state, the host) is in
 * client-constants.ts.
 */
import { APP_NAME, LEGAL_ENTITY } from "@/lib/config/client-constants";
import {
  CONFIG_DMCA_AGENT_ADDRESS,
  CONFIG_DMCA_AGENT_EMAIL,
  CONFIG_DMCA_AGENT_NAME,
  CONFIG_DMCA_AGENT_PHONE,
  CONFIG_DMCA_DIRECTORY_NAMES,
  CONFIG_OPERATOR_ADDRESS,
  CONFIG_OPERATOR_DESCRIPTION,
} from "@/lib/config/config-values";
import { operatorSettings } from "@/lib/config/operator-env";

const env = operatorSettings({
  OPERATOR_DESCRIPTION: CONFIG_OPERATOR_DESCRIPTION,
  OPERATOR_ADDRESS: CONFIG_OPERATOR_ADDRESS,
  DMCA_AGENT_NAME: CONFIG_DMCA_AGENT_NAME,
  DMCA_AGENT_ADDRESS: CONFIG_DMCA_AGENT_ADDRESS,
  DMCA_AGENT_PHONE: CONFIG_DMCA_AGENT_PHONE,
  DMCA_AGENT_EMAIL: CONFIG_DMCA_AGENT_EMAIL,
  DMCA_DIRECTORY_NAMES: CONFIG_DMCA_DIRECTORY_NAMES,
});

/** An address setting is one line with " | " between the lines of the address. */
function addressLines(value: string): string[] {
  return value
    .split("|")
    .map((line) => line.trim())
    .filter(Boolean);
}

const { name, tradeName, governingState } = LEGAL_ENTITY;
const nameWithDba =
  name && tradeName ? `${name}, doing business as ${tradeName}` : name;
const addressLine = addressLines(env.OPERATOR_ADDRESS).join(", ");

export const OPERATOR = {
  name,
  /** "a ... limited liability company", or "". */
  description: env.OPERATOR_DESCRIPTION,
  addressLine,
  /** The operator inside a sentence, and at the start of one. */
  party: name || "the operator of this instance",
  partyAtStart: name || "The operator of this instance",
  /** The same with the trade name, for the clauses that bind someone. */
  legalParty: nameWithDba || "the operator of this instance",
  legalPartyAtStart: nameWithDba || "The operator of this instance",
  /** Follows "VulnRadar, ". */
  operatedBy: nameWithDba
    ? `operated by ${nameWithDba}`
    : "run by the operator of this instance",
  sentence: name
    ? `${APP_NAME} is operated by ${name}.`
    : `This instance of ${APP_NAME} is run by its own operator.`,
} as const;

/** The line under the title of every legal page. */
export const LEGAL_OPERATOR_SENTENCE = name
  ? `${APP_NAME} is operated by ${[name, OPERATOR.description].filter(Boolean).join(", ")} ("${APP_NAME}", "we", "us")${addressLine ? `, ${addressLine}` : ""}.`
  : `This instance of ${APP_NAME} is run by its own operator ("${APP_NAME}", "we", "us").`;

/** The governing-law clauses. Only a deployment that named its state has one. */
export const TERMS_GOVERNING_LAW = governingState
  ? `These Terms shall be governed by and construed in accordance with the laws of the State of ${governingState}, United States. Any legal action shall be brought exclusively in the state or federal courts located in ${governingState}.`
  : `${OPERATOR.partyAtStart} has not named a governing law for these Terms.`;
export const DISCLAIMER_GOVERNING_LAW = governingState
  ? `This Disclaimer shall be governed by the laws of the State of ${governingState}, United States. Any disputes shall be subject to the exclusive jurisdiction of the courts located in ${governingState}.`
  : `${OPERATOR.partyAtStart} has not named a governing law for this Disclaimer.`;

/**
 * The designated DMCA agent, or null when no name and email are set.
 * `directoryNames` are the alternate names on the agent's listing in the U.S.
 * Copyright Office directory; empty means the page claims no listing.
 */
export const DMCA_AGENT =
  env.DMCA_AGENT_NAME && env.DMCA_AGENT_EMAIL
    ? {
        name: env.DMCA_AGENT_NAME,
        addressLines: addressLines(env.DMCA_AGENT_ADDRESS),
        phone: env.DMCA_AGENT_PHONE,
        email: env.DMCA_AGENT_EMAIL,
        directoryNames: name ? env.DMCA_DIRECTORY_NAMES : "",
      }
    : null;
