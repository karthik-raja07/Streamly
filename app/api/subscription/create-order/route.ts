import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type { PaymentOrderDocument } from "@/lib/models";
import {
  SUBSCRIPTION_PLANS,
  VALID_PLANS,
  VALID_BILLING_PERIODS,
  type SubscriptionPlan,
  type BillingPeriod,
} from "@/lib/subscription";
import { createRazorpayOrder, getRazorpayKeyId } from "@/lib/razorpay";

export const runtime = "nodejs";

/**
 * POST /api/subscription/create-order
 * Creates a secure Razorpay payment order in Test Mode.
 * Determines the authoritative price server-side from SUBSCRIPTION_PLANS.
 * Never trusts client-submitted prices.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to initiate subscription order." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const body = await request.json().catch(() => null);
    const { plan, billingPeriod } = (body || {}) as {
      plan?: string;
      billingPeriod?: string;
    };

    const cleanPlan = (plan || "").toLowerCase().trim() as SubscriptionPlan;
    const cleanPeriod = (billingPeriod || "").toLowerCase().trim() as BillingPeriod;

    // Validate plan
    if (!VALID_PLANS.includes(cleanPlan) || cleanPlan === "free") {
      return NextResponse.json(
        { error: "Invalid paid plan selected. Please choose Bronze, Silver, or Gold." },
        { status: 400 }
      );
    }

    // Validate billing period
    if (!VALID_BILLING_PERIODS.includes(cleanPeriod)) {
      return NextResponse.json(
        { error: "Invalid billing period. Please choose monthly, quarterly, or yearly." },
        { status: 400 }
      );
    }

    // Fetch authoritative server-side price in INR
    const planCfg = SUBSCRIPTION_PLANS[cleanPlan];
    const pricingOption = planCfg.pricing[cleanPeriod];
    if (!pricingOption) {
      return NextResponse.json(
        { error: "Pricing not configured for the selected plan and period." },
        { status: 400 }
      );
    }

    const priceINR = pricingOption.priceINR;
    if (priceINR <= 0) {
      return NextResponse.json(
        { error: "Paid orders must have a non-zero price." },
        { status: 400 }
      );
    }

    // Amount in paise (1 INR = 100 paise)
    const amountInPaise = priceINR * 100;
    const receipt = `rcpt_${cleanPlan}_${cleanPeriod}_${authUser.uid.slice(-6)}_${Date.now()}`.slice(0, 40);

    const order = await createRazorpayOrder({
      amountInPaise,
      currency: "INR",
      receipt,
      notes: {
        userId: authUser.uid,
        userEmail: authUser.email || "",
        plan: cleanPlan,
        planName: planCfg.name,
        billingPeriod: cleanPeriod,
      },
    });

    const db = await getDatabase();
    const now = new Date();
    const orderDoc: PaymentOrderDocument = {
      orderId: order.id,
      userId: authUser.uid,
      plan: cleanPlan as Exclude<SubscriptionPlan, "free">,
      billingPeriod: cleanPeriod,
      amountInPaise: order.amount,
      amountINR: priceINR,
      currency: "INR",
      status: "created",
      createdAt: now,
      updatedAt: now,
    };
    await db.collection<PaymentOrderDocument>("paymentOrders").insertOne(orderDoc);

    return NextResponse.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      amountINR: priceINR,
      currency: "INR",
      keyId: getRazorpayKeyId(),
      plan: cleanPlan,
      planName: planCfg.name,
      billingPeriod: cleanPeriod,
      durationDays: pricingOption.durationDays,
    });
  } catch (error) {
    console.error("Razorpay order creation error:", error);
    return NextResponse.json(
      { error: "Failed to initialize payment order. Please try again." },
      { status: 500 }
    );
  }
}
