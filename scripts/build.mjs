#!/usr/bin/env node
/**
 * `npm run build`: next build, with enough heap for its type check.
 *
 * Node sizes its heap from the machine's memory, about 2 GB on a small server
 * and less on a very small one, and the type check needs most of that. This
 * raises the limit when Node's own is lower. A limit already in NODE_OPTIONS
 * is the operator's and stays. It is a script because `NODE_OPTIONS=... next
 * build` in package.json does not run on Windows.
 */
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";

const HEAP_MB = 3072;

/** NODE_OPTIONS for the build: unchanged, or with a heap limit added. */
export function buildNodeOptions(
  current = "",
  heapLimitMb = getHeapStatistics().heap_size_limit / 1024 / 1024,
) {
  if (/--max[-_]old[-_]space[-_]size/.test(current)) return current;
  if (heapLimitMb >= HEAP_MB) return current;
  return `${current} --max-old-space-size=${HEAP_MB}`.trim();
}

// realpath: started through a linked folder, the two differ and nothing would run.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
  const { status, signal, error } = spawnSync(
    process.execPath,
    [next, "build", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_OPTIONS: buildNodeOptions(process.env.NODE_OPTIONS),
      },
    },
  );
  if (error) throw error;
  if (signal) {
    console.error(
      `The build was stopped (${signal}). On a server with under 8 GB of memory that is usually the system running out: build on a bigger machine or use the Docker image.`,
    );
  }
  // status is null when a signal ended it, which is not a success either.
  process.exit(status ?? 1);
}
