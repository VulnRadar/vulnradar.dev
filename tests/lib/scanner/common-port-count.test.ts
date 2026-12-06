import { describe, it, expect } from "vitest";
import { COMMON_PORT_COUNT as FOR_THE_BROWSER } from "@/lib/scanner/common-port-count";
import { COMMON_PORT_COUNT as SWEPT } from "@/lib/scanner/port-scan";

describe("COMMON_PORT_COUNT for the browser", () => {
  it("is the size of the list the sweep really probes", () => {
    expect(FOR_THE_BROWSER).toBe(SWEPT);
  });
});
