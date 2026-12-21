import { describe, expect, it } from "vitest";
import { parseBillingDetails } from "@/lib/billing/billing-details";
import { BILLING } from "@/tests/_helpers/billing";

describe("parseBillingDetails", () => {
  it("keeps a complete address as Stripe takes it", () => {
    expect(parseBillingDetails(BILLING)).toEqual(BILLING);
  });

  it("trims, upper-cases the country, and sends absent fields empty so Stripe clears them", () => {
    expect(
      parseBillingDetails({
        name: "  Ada  ",
        phone: "+1 555 0100",
        address: { line1: " 1 Raffles Pl ", line2: null, country: "sg" },
      }),
    ).toEqual({
      name: "Ada",
      address: {
        line1: "1 Raffles Pl",
        line2: "",
        city: "",
        state: "",
        postal_code: "",
        country: "SG",
      },
    });
  });

  it.each([
    ["nothing", undefined],
    ["no name", { ...BILLING, name: "" }],
    ["no address", { name: "Ada" }],
    [
      "no first line",
      { ...BILLING, address: { ...BILLING.address, line1: " " } },
    ],
    [
      "no country",
      { ...BILLING, address: { ...BILLING.address, country: "" } },
    ],
    [
      "a country that is not a code",
      { ...BILLING, address: { ...BILLING.address, country: "Georgia" } },
    ],
    ["a name that is not text", { ...BILLING, name: 42 }],
  ])("refuses %s, without echoing the values", (_label, input) => {
    expect(() => parseBillingDetails(input)).toThrow(
      /^A billing name and address are required\.$/,
    );
  });
});
