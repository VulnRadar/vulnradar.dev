import {
  CONFIG_LEGAL_EMAIL,
  CONFIG_SECURITY_EMAIL,
  CONFIG_SUPPORT_EMAIL,
} from "@/lib/config/config-values";
import { SUPPORT_EMAIL } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { serverAppUrl } from "@/lib/config/server-app-url";

const PROJECT_HOST = "vulnradar.dev";

const SHIPPED = {
  LEGAL_EMAIL: CONFIG_LEGAL_EMAIL,
  SECURITY_EMAIL: CONFIG_SECURITY_EMAIL,
  SUPPORT_EMAIL: CONFIG_SUPPORT_EMAIL,
};

/**
 * The address people should write to about this instance, or null when its
 * owner has set none. The shipped addresses are vulnradar.dev's, so on any
 * other host they would send notices about somebody else's server to us.
 * Whatever an owner set, in the panel, the environment or the constant, is
 * returned as it is.
 */
export async function ownEmail(
  key: keyof typeof SHIPPED,
): Promise<string | null> {
  const email = await getSetting(key);
  if (email !== SHIPPED[key] || !email.endsWith(`@${PROJECT_HOST}`))
    return email;
  const { hostname } = new URL(await serverAppUrl());
  return hostname === PROJECT_HOST || hostname.endsWith(`.${PROJECT_HOST}`)
    ? email
    : null;
}

/**
 * Where this instance's staff are told about a ticket or a contact message.
 * Throws when its owner has set no support address: these carry a user's own
 * words and email address, and the shipped one would post them to
 * vulnradar.dev. The message itself is in the admin inbox either way.
 */
export async function staffAlertAddress(): Promise<string> {
  const email =
    SUPPORT_EMAIL === CONFIG_SUPPORT_EMAIL
      ? await ownEmail("SUPPORT_EMAIL")
      : SUPPORT_EMAIL;
  if (!email)
    throw new Error(
      "SUPPORT_EMAIL is not set, so staff were not emailed. The message is in the admin panel.",
    );
  return email;
}
