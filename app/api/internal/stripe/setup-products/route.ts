import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import { PRODUCTS } from "@/lib/billing/catalog";
import { parseBody, withErrorHandling } from "@/lib/api/api-utils";
import { getSetting } from "@/lib/config/runtime-config";
import { requireAdmin } from "@/lib/auth/authorization";
import { refuseWithoutStaffStepUp } from "@/lib/auth/staff-step-up";
import { ERROR_MESSAGES } from "@/lib/config/constants";

/**
 * POST /api/internal/stripe/setup-products
 *
 * Creates every subscription product and price in Stripe, reusing the ones
 * that already exist, and returns their IDs. A POST, not a GET, so the
 * middleware's Origin check applies: as a GET a link on any site could make a
 * signed-in admin's browser write to the live Stripe catalog.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  // requireAdmin, not a hand-rolled `session.role !== "admin"`: that skipped
  // ENFORCE_STAFF_2FA and excluded super_admin.
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json(
      { error: ERROR_MESSAGES.FORBIDDEN },
      { status: 403 },
    );
  }

  const parsed = await parseBody<Record<string, unknown>>(request);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const refused = await refuseWithoutStaffStepUp(
    admin.userId,
    parsed.data,
    "Stripe product setup",
  );
  if (refused) return refused;

  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) {
    return NextResponse.json(
      {
        success: false,
        error: "Billing is disabled in config.yaml",
      },
      { status: 400 },
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Stripe is not configured. Set STRIPE_SECRET_KEY in environment.",
      },
      { status: 500 },
    );
  }

  try {
    const results: Array<{
      productId: string;
      priceId: string;
      name: string;
      amount: number;
      interval: string;
      alreadyExists: boolean;
    }> = [];

    for (const product of PRODUCTS) {
      // Check if product already exists by searching for metadata
      const existingProducts = await stripe.products.search({
        query: `metadata['vulnradar_id']:'${product.id}'`,
      });

      let stripeProduct;
      let alreadyExists = false;

      if (existingProducts.data.length > 0) {
        stripeProduct = existingProducts.data[0];
        alreadyExists = true;
      } else {
        // Create the product
        stripeProduct = await stripe.products.create({
          name: product.name,
          description: product.description,
          metadata: {
            vulnradar_id: product.id,
            scans_per_day: product.scansPerDay.toString(),
          },
        });
      }

      // Check if price already exists
      const existingPrices = await stripe.prices.list({
        product: stripeProduct.id,
        active: true,
      });

      let stripePrice;
      const matchingPrice = existingPrices.data.find(
        (p: Stripe.Price) =>
          p.unit_amount === product.priceInCents &&
          p.recurring?.interval === product.interval,
      );

      if (matchingPrice) {
        stripePrice = matchingPrice;
      } else {
        // Create the price
        stripePrice = await stripe.prices.create({
          product: stripeProduct.id,
          unit_amount: product.priceInCents,
          currency: "usd",
          recurring: {
            interval: product.interval,
          },
          metadata: {
            vulnradar_id: product.id,
          },
        });
      }

      results.push({
        productId: stripeProduct.id,
        priceId: stripePrice.id,
        name: product.name,
        amount: product.priceInCents,
        interval: product.interval,
        alreadyExists,
      });
    }

    return NextResponse.json({
      success: true,
      message: "All products and prices are set up in Stripe",
      products: results,
      instructions: [
        "Products are now created in Stripe",
        "The checkout flow will use these price IDs automatically",
        "You can view them at: https://dashboard.stripe.com/products",
      ],
    });
  } catch (error) {
    console.error("[Stripe] Error setting up products:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
});
