import vm from "node:vm";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/** Time limit for one check. A healthy check on a 1 MB page needs far less. */
export const CHECK_TIME_LIMIT_MS = 250;

/** Longest one page may spend working in checks, all of them together. */
export const PAGE_TIME_LIMIT_MS = 5000;

/** Longest reading one whole page or document into a model may take. */
export const PARSE_TIME_LIMIT_MS = 1000;

const SLOT = "__vrGuardedCheck";
const slots = globalThis as unknown as Record<string, () => void>;
const script = new vm.Script(`globalThis.${SLOT}()`);

/**
 * The time this thread has worked, in ms. Unlike the clock it stands still
 * while a busy server runs something else, so waiting is not held against a
 * check.
 */
function workedMs(): number {
  // Older Node 22 releases only count the whole process.
  const { user, system } = (process.threadCpuUsage ?? process.cpuUsage)();
  return (user + system) / 1000;
}

/**
 * Run a check with a time limit. Throws when it is passed.
 *
 * The limit itself is on the clock. A check that was stopped after working for
 * less than half of it was mostly waiting its turn, and gets one more go.
 */
export function guardedCheck<T>(
  run: () => T,
  inputChars: number,
  ms = CHECK_TIME_LIMIT_MS,
): T {
  // Not worth it for a short input: the guard costs about 0.1 ms.
  if (inputChars < 1000) return run();
  const before = workedMs();
  try {
    return runLimited(run, ms);
  } catch (err) {
    if (!wasCutOff(err) || workedMs() - before >= ms / 2) throw err;
    return runLimited(run, ms);
  }
}

function runLimited<T>(run: () => T, ms: number): T {
  let result: T | undefined;
  const outer = slots[SLOT];
  slots[SLOT] = () => {
    result = run();
  };
  try {
    script.runInThisContext({ timeout: ms });
  } finally {
    slots[SLOT] = outer;
  }
  return result as T;
}

/** Longest a run of checks goes on before other requests get a turn. */
const YIELD_EVERY_MS = 50;

/** What a check returned, or why it did not. */
export type Outcome<T> = { value: T } | { error: unknown };

/** Runs checks under the guard and keeps the time they took together. */
export class CheckClock {
  private spentMs = 0;
  private sinceYieldMs = 0;

  constructor(private readonly limitMs = PAGE_TIME_LIMIT_MS) {}

  /** True once the checks have used their time up. What is left does not run. */
  get isUp(): boolean {
    return this.spentMs >= this.limitMs;
  }

  run<T>(check: () => T, inputChars: number): T {
    const startedAt = performance.now();
    const before = workedMs();
    try {
      return guardedCheck(check, inputChars);
    } finally {
      this.spentMs += workedMs() - before;
      this.sinceYieldMs += performance.now() - startedAt;
    }
  }

  /**
   * Runs checks from `from` on until other work is due a turn, and returns the
   * outcome of each one it got through, at least one. One guard for all of
   * them: it starts a thread, which on a busy server costs milliseconds, and
   * most checks take far less.
   */
  runSome<T>(
    checks: readonly (() => T)[],
    from: number,
    inputChars: number,
  ): Outcome<T>[] {
    const outcomes: Outcome<T>[] = [];
    const until = performance.now() + YIELD_EVERY_MS;
    try {
      this.run(() => {
        do {
          let outcome: Outcome<T>;
          try {
            outcome = { value: checks[from + outcomes.length]!() };
          } catch (error) {
            outcome = { error };
          }
          outcomes.push(outcome);
        } while (
          from + outcomes.length < checks.length &&
          performance.now() < until
        );
      }, inputChars);
    } catch (error) {
      // Only the first check had the whole limit. A later one that was stopped
      // goes first in the next group.
      if (outcomes.length === 0) outcomes.push({ error });
    }
    return outcomes;
  }

  /** True when it is time to let other work run, and starts the next stretch. */
  yieldDue(): boolean {
    if (this.sinceYieldMs < YIELD_EVERY_MS) return false;
    this.sinceYieldMs = 0;
    return true;
  }
}

/**
 * The checks on answers that arrive several at a time. They run one after
 * another, so that a pause between two checks is a pause for all of them.
 */
export class CheckQueue {
  private readonly clock = new CheckClock();
  private last: Promise<unknown> = Promise.resolve();

  /** Rejects with an error {@link wasCutOff} knows when the time is used up. */
  run<T>(check: () => T, inputChars: number): Promise<T> {
    const turn = this.last.then(async () => {
      if (this.clock.yieldDue()) await yieldToEventLoop();
      if (this.clock.isUp) throw cutOffError();
      return this.clock.run(check, inputChars);
    });
    this.last = turn.catch(() => {});
    return turn;
  }
}

const waiting = globalSingleton<(() => void)[]>(
  "vulnradar.check-guard.waiting",
  () => [],
);

function nextTurn(): void {
  waiting.shift()?.();
  if (waiting.length > 0) setImmediate(nextTurn);
}

/**
 * One macrotask, so a request that is waiting gets its turn. Scans that wait
 * together go on one per turn, because all of them in one turn is one pause.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (waiting.push(resolve) === 1) setImmediate(nextTurn);
  });
}

const CUT_OFF_CODE = "ERR_SCRIPT_EXECUTION_TIMEOUT";

function cutOffError(): Error {
  return Object.assign(new Error("No time left for this check"), {
    code: CUT_OFF_CODE,
  });
}

/** Whether an error is the guard stopping a check, not the check failing. */
export function wasCutOff(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === CUT_OFF_CODE;
}

/** How much text a check on this response can read. */
export function inputCharsOf(
  url: string,
  headers: Headers,
  body: string,
): number {
  let chars = url.length + body.length;
  headers.forEach((value, name) => {
    chars += name.length + value.length;
  });
  return chars;
}
