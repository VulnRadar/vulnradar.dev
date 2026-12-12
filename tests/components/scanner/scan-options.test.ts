import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  changedOptions,
  type ScanOptionsState,
} from "@/components/scanner/scan-options";

const t = createTranslator({
  locale: "en",
  messages: CATALOG.en,
  namespace: "scanForm",
});

const BASE: ScanOptionsState = {
  keepPrivate: false,
  defaultPrivate: false,
  forcedByLogin: false,
  screenshot: false,
  ports: false,
  enabledFamilies: 17,
  totalFamilies: 17,
  activeProbes: 0,
  signedIn: false,
};

const ids = (over: Partial<ScanOptionsState>) =>
  changedOptions({ ...BASE, ...over }, t).map((o) => o.id);

describe("changedOptions", () => {
  it("is empty when nothing differs from the defaults", () => {
    expect(changedOptions(BASE, t)).toEqual([]);
  });

  it("names each option that was changed", () => {
    expect(
      ids({
        screenshot: true,
        ports: true,
        enabledFamilies: 12,
        activeProbes: 3,
        signedIn: true,
      }),
    ).toEqual(["screenshot", "ports", "families", "probes", "signin"]);
  });

  it("reads privacy against the account default, not against off", () => {
    expect(ids({ keepPrivate: true, defaultPrivate: true })).toEqual([]);
    expect(ids({ keepPrivate: true, defaultPrivate: false })).toEqual([
      "privacy",
    ]);
    expect(ids({ keepPrivate: false, defaultPrivate: true })).toEqual([
      "privacy",
    ]);
  });

  it("labels a privacy change by what it now is", () => {
    const on = changedOptions({ ...BASE, keepPrivate: true }, t);
    const off = changedOptions(
      {
        ...BASE,
        keepPrivate: false,
        defaultPrivate: true,
      },
      t,
    );
    expect(on[0].label).toBe("Private");
    expect(off[0].label).toBe("Public");
  });

  it("does not count privacy while the default is unknown or a login forced it", () => {
    expect(ids({ keepPrivate: true, defaultPrivate: undefined })).toEqual([]);
    expect(ids({ keepPrivate: null, defaultPrivate: false })).toEqual([]);
    expect(
      ids({ keepPrivate: true, defaultPrivate: false, forcedByLogin: true }),
    ).toEqual([]);
  });

  it("says how many probes with the right plural", () => {
    expect(changedOptions({ ...BASE, activeProbes: 1 }, t)[0].label).toBe(
      "1 active probe",
    );
    expect(changedOptions({ ...BASE, activeProbes: 4 }, t)[0].label).toBe(
      "4 active probes",
    );
  });
});
