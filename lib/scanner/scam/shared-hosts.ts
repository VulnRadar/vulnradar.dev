import { platformOf } from "../platform-hosts";

/**
 * Hosts where anybody can publish under one address: link shorteners, file
 * and form hosting, page builders that use a path, social sites. A listing of
 * the host, or its age, says nothing about the one page somebody was sent.
 * Builders that give each site a subdomain are in ../platform-hosts.
 */
const SHARED = (
  "bit.ly tinyurl.com t.co goo.gl is.gd v.gd cutt.ly rb.gy ow.ly buff.ly rebrand.ly t.ly " +
  "shorturl.at lnkd.in s.id tiny.cc linktr.ee beacons.ai " +
  "sites.google.com docs.google.com drive.google.com forms.gle storage.googleapis.com " +
  "googleusercontent.com forms.office.com onedrive.live.com 1drv.ms sharepoint.com " +
  "dropbox.com amazonaws.com github.com githubusercontent.com gitlab.com notion.so canva.com " +
  "typeform.com jotform.com telegra.ph t.me medium.com pastebin.com wetransfer.com " +
  "mediafire.com mega.nz ipfs.io archive.org discord.com discordapp.com facebook.com " +
  "instagram.com youtube.com x.com twitter.com reddit.com"
).split(" ");

/** True when this host as a whole belongs to nobody in particular. A tenant's
 *  own subdomain (shop.vercel.app) is one site and is not shared. */
export function isSharedHost(host: string): boolean {
  if (SHARED.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  // The platform's own name, with no tenant in front of it.
  return platformOf(host) === null && platformOf(`x.${host}`) !== null;
}
