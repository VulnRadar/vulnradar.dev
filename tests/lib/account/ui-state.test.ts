import { describe, it, expect } from "vitest";
import {
  MAX_UI_STATE_BYTES,
  MAX_UI_STATE_TOURS,
  parseUiState,
  parseUiStateChange,
  readUiState,
} from "@/lib/account/ui-state";

/**
 * users.ui_state is written from the browser one change at a time, so the
 * shape is closed: anything outside it is refused rather than stored.
 */

const EMPTY = { tours: {}, tourHints: {}, checklistDismissed: false };

function tours(count: number) {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`tour-${i}`, "done"]),
  );
}

describe("parseUiState", () => {
  it("fills the defaults in for the column's starting value", () => {
    expect(parseUiState({})).toEqual(EMPTY);
  });

  it("keeps a valid state as it is", () => {
    const state = {
      tours: { dashboard: "done", history: "dismissed" },
      tourHints: { history: true },
      checklistDismissed: true,
    };
    expect(parseUiState(state)).toEqual(state);
  });

  it("refuses an unknown key, including one inherited from Object", () => {
    expect(parseUiState({ theme: "dark" })).toBeNull();
    expect(parseUiState({ toString: "x" })).toBeNull();
  });

  it("refuses a bad tour id or a state outside the enum", () => {
    expect(parseUiState({ tours: { Dashboard: "done" } })).toBeNull();
    expect(parseUiState({ tours: { d: "done" } })).toBeNull();
    expect(parseUiState({ tours: { ["a".repeat(42)]: "done" } })).toBeNull();
    expect(parseUiState({ tours: { dashboard: "started" } })).toBeNull();
    expect(parseUiState({ tourHints: { dashboard: false } })).toBeNull();
    expect(parseUiState({ checklistDismissed: "yes" })).toBeNull();
  });

  it("refuses a value that is not an object", () => {
    for (const value of [null, [], "x", 1, { tours: [] }]) {
      expect(parseUiState(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("caps the number of tours and the serialized size", () => {
    expect(parseUiState({ tours: tours(MAX_UI_STATE_TOURS) })).not.toBeNull();
    expect(parseUiState({ tours: tours(MAX_UI_STATE_TOURS + 1) })).toBeNull();
    const long = Object.fromEntries(
      Array.from({ length: MAX_UI_STATE_TOURS }, (_, i) => [
        `t${i}`.padEnd(41, "x"),
        "dismissed",
      ]),
    );
    const hints = Object.fromEntries(Object.keys(long).map((k) => [k, true]));
    const state = { tours: long, tourHints: hints };
    expect(JSON.stringify(state).length).toBeGreaterThan(MAX_UI_STATE_BYTES);
    expect(parseUiState(state)).toBeNull();
  });
});

describe("readUiState", () => {
  it("shows the empty state for a stored value that is not valid", () => {
    expect(readUiState(undefined)).toEqual(EMPTY);
    expect(readUiState({ tours: { dashboard: "nope" } })).toEqual(EMPTY);
  });
});

describe("parseUiStateChange", () => {
  it("accepts each of the three changes", () => {
    expect(parseUiStateChange({ tour: "dashboard", state: "done" })).toEqual({
      ok: true,
      change: { kind: "tour", tour: "dashboard", state: "done" },
    });
    expect(parseUiStateChange({ tourHint: "history" })).toEqual({
      ok: true,
      change: { kind: "tourHint", tour: "history" },
    });
    expect(parseUiStateChange({ checklistDismissed: false })).toEqual({
      ok: true,
      change: { kind: "checklistDismissed", value: false },
    });
  });

  it("refuses an unknown key, a second change, a bad id or a bad state", () => {
    for (const body of [
      {},
      { theme: "dark" },
      { tour: "dashboard" },
      { tour: "dashboard", state: "done", tourHint: "dashboard" },
      { tour: "Dashboard!", state: "done" },
      { tour: "dashboard", state: "started" },
      { tourHint: 3 },
      { checklistDismissed: "true" },
    ]) {
      expect(parseUiStateChange(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});
