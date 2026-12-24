import { unstable_rethrow } from "next/navigation";

/** The longest a page waits for something it could also fetch from the browser.
 *  The first request after a start opens the connections, which took over 250ms. */
export const FIRST_PAINT_WAIT_MS = 1000;
/** Counted in ticks, not on the clock: loading a page's code for the first time
 *  blocks the server for up to half a second, when no answer can be read. */
const TICK_MS = 100;

/**
 * A server read that only improves the first HTML. A database that is slow or
 * gone costs the page that improvement and nothing else.
 */
export async function firstPaint<T>(
  label: string,
  load: () => Promise<T>,
  fallback: T,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => {
    let waited = 0;
    timer = setInterval(() => {
      waited += TICK_MS;
      if (waited < FIRST_PAINT_WAIT_MS) return;
      clearInterval(timer);
      console.error(`[FirstPaint] ${label} took over ${FIRST_PAINT_WAIT_MS}ms`);
      resolve(fallback);
    }, TICK_MS);
  });
  const read = (async () => {
    try {
      return await load();
    } catch (err) {
      // Next signals "this route is dynamic" by throwing: let it through.
      unstable_rethrow(err);
      console.error(`[FirstPaint] ${label} failed:`, err);
      return fallback;
    }
  })();
  try {
    return await Promise.race([read, late]);
  } finally {
    clearInterval(timer);
  }
}
