// What the release scripts share: one request that never follows a redirect
// (a redirect is often the thing being checked), a reporter that prints one
// line per check and keeps the failures, and the main-module guard.

import { pathToFileURL } from "node:url";

/**
 * One request. `fetchImpl` is the global fetch unless a test passes its own.
 *
 * @returns {Promise<{ status: number, headers: Headers, body: string, bytes: Buffer }>}
 */
export async function send(
  url,
  { method = "GET", headers = {}, body, fetchImpl = fetch } = {},
) {
  const res = await fetchImpl(String(url), {
    method,
    headers,
    body,
    redirect: "manual",
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    headers: res.headers,
    body: bytes.toString("utf8"),
    bytes,
  };
}

export function reporter() {
  const failures = [];
  const warnings = [];
  return {
    failures,
    warnings,
    report(ok, line) {
      if (ok) {
        console.log(`ok    ${line}`);
      } else {
        console.error(`FAIL  ${line}`);
        failures.push(line);
      }
    },
    warn(line) {
      console.warn(`warn  ${line}`);
      warnings.push(line);
    },
  };
}

/** `--name value` pairs, bare `--flag`s as true, and the rest in `_`. */
export function flags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) {
      out._.push(args[i]);
      continue;
    }
    const name = args[i].slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out[name] = true;
    } else {
      out[name] = next;
      i++;
    }
  }
  return out;
}

export function isMain(moduleUrl) {
  return Boolean(
    process.argv[1] && moduleUrl === pathToFileURL(process.argv[1]).href,
  );
}
