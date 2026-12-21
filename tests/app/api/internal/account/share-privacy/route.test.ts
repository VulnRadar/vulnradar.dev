import { describe, expect, it } from "vitest";

import { GET, PUT } from "@/app/api/internal/account/share-privacy/route";

describe("account/share-privacy (retired)", () => {
  it("answers 410 to GET and says listing is per share", async () => {
    const res = GET();
    expect(res.status).toBe(410);
    expect((await res.json()).error).toMatch(/only when you turn on listing/);
  });

  it("answers 410 to PUT and changes nothing", async () => {
    expect(PUT().status).toBe(410);
  });
});
