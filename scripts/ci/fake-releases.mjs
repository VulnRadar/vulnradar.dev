/**
 * Loaded into the app with --import by update-swap.mjs: answers the updater's
 * requests to GitHub from the releases in the folder after `?`. The signature files
 * have to be there but are empty, because nothing here can sign.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const dir = decodeURIComponent(new URL(import.meta.url).search.slice(1));
const LATEST = "v99.0.0";
const host = "https://releases.test/";
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const asked =
    /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/(?:tags\/)?([\w.]+)$/.exec(
      url,
    )?.[1];
  if (asked) {
    const tag = asked === "latest" ? LATEST : asked;
    const names = [`vulnradar-${tag}.tar.gz`, "sha256sums.txt"];
    return Response.json({
      tag_name: tag,
      assets: names
        .flatMap((name) => [name, `${name}.cert`])
        .map((name) => ({
          name,
          size: 1,
          browser_download_url: `${host}${tag}/${name}`,
        })),
    });
  }
  if (!url.startsWith(host)) return realFetch(input, init);
  const [tag, name] = url.slice(host.length).split("/");
  if (name.endsWith(".cert")) return new Response("unsigned");
  return new Response(
    await readFile(
      path.join(dir, name === "sha256sums.txt" ? `${tag}-${name}` : name),
    ),
  );
};
