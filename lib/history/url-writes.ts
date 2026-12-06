/**
 * How often the History page may touch the address bar.
 *
 * Typing in the search box used to write the URL, re-filter and re-render the
 * whole page on every keystroke. Safari throws once a page makes more than 100
 * replaceState calls in 30 seconds, and a few searches got there, after which
 * the URL stopped following the filters.
 */

export const URL_WRITE_DELAY_MS = 250;

export interface DebouncedWriter<T> {
  /** Replaces whatever is waiting: only the last value inside the window lands. */
  call: (value: T) => void;
  cancel: () => void;
}

/** The write function is passed in, so this runs with no window and no React. */
export function createDebouncedWriter<T>(
  write: (value: T) => void,
  delayMs: number = URL_WRITE_DELAY_MS,
): DebouncedWriter<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    call(value) {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        write(value);
      }, delayMs);
    },
    cancel,
  };
}

/**
 * Write ?page= only when it would change. page=1 is the default and is left
 * out of the URL, so `current` is the page the URL already means (absent is 1).
 */
export function writePageParam(
  page: number,
  current: number | null,
  write: (value: string | null) => void,
): void {
  if ((current ?? 1) === page) return;
  write(page > 1 ? String(page) : null);
}
