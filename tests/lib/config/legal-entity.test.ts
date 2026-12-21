import { describe, expect, it } from "vitest";
import {
  LEGAL_ENTITY,
  LEGAL_OPERATOR_SENTENCE,
} from "@/lib/config/client-constants";

describe("legal entity constants", () => {
  it("pins the company name, address and DMCA agent exactly", () => {
    expect(LEGAL_ENTITY.name).toBe("WSLATL LLC");
    expect(LEGAL_ENTITY.description).toBe(
      "a Missouri limited liability company",
    );
    expect(LEGAL_ENTITY.nameWithDba).toBe(
      "WSLATL LLC, doing business as VulnRadar",
    );
    expect(LEGAL_ENTITY.addressLine).toBe(
      "2414 County Road 1310, Moberly, MO 65270, United States",
    );
    expect(LEGAL_ENTITY.billedBy).toBe("Billed by WSLATL LLC (VulnRadar)");
    expect(LEGAL_ENTITY.dmcaAgent).toEqual({
      name: "Liam Henry",
      company: "WSLATL LLC",
      address: {
        street: "2414 County Road 1310",
        city: "Moberly",
        state: "MO",
        zip: "65270",
        country: "United States",
      },
      addressLine: "2414 County Road 1310, Moberly, MO 65270, United States",
      phone: "660-353-9467",
      email: "dmca@wslatl.com",
    });
  });

  it("builds the operator sentence the legal pages open with", () => {
    expect(LEGAL_OPERATOR_SENTENCE).toBe(
      'VulnRadar is operated by WSLATL LLC, a Missouri limited liability company ("VulnRadar", "we", "us"), 2414 County Road 1310, Moberly, MO 65270, United States.',
    );
  });
});
