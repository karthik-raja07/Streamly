import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  SUBSCRIPTION_PLANS,
  VALID_PLANS,
  VALID_BILLING_PERIODS,
  type SubscriptionPlan,
  type BillingPeriod,
  activateSubscriptionOnPayment,
  recordFailedPayment,
} from "@/lib/subscription";
import { verifyRazorpayPaymentSignature } from "@/lib/razorpay";
import type { PaymentOrderDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * POST /api/subscription/verify-payment
 * Verifies Razorpay HMAC signature on the server and idempotently activates
 * the purchased subscription tier.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to verify payment." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const body = await request.json().catch(() => null);
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      plan,
      billingPeriod,
    } = (body || {}) as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      plan?: string;
      billingPeriod?: string;
    };

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json(
        { error: "Missing required Razorpay payment verification parameters." },
        { status: 400 }
      );
    }

    const cleanPlan = (plan || "").toLowerCase().trim() as SubscriptionPlan;
    const cleanPeriod = (billingPeriod || "").toLowerCase().trim() as BillingPeriod;

    if (!VALID_PLANS.includes(cleanPlan) || cleanPlan === "free") {
      return NextResponse.json(
        { error: "Invalid plan specified for payment verification." },
        { status: 400 }
      );
    }

    if (!VALID_BILLING_PERIODS.includes(cleanPeriod)) {
      return NextResponse.json(
        { error: "Invalid billing period specified for payment verification." },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const orderIdTrimmed = razorpay_order_id.trim();
    const paymentIdTrimmed = razorpay_payment_id.trim();

    // Verify order ownership and bind plan/amount strictly to server-created order
    const orderRecord = await db
      .collection<PaymentOrderDocument>("paymentOrders")
      .findOne({ orderId: orderIdTrimmed });

    if (!orderRecord) {
      return NextResponse.json(
        { error: "Payment order not found or expired." },
        { status: 404 }
      );
    }

    if (orderRecord.userId !== authUser.uid) {
      return NextResponse.json(
        { error: "Access denied: Payment order does not belong to this account." },
        { status: 403 }
      );
    }

    const expectedAmountINR =
      SUBSCRIPTION_PLANS[orderRecord.plan]?.pricing[orderRecord.billingPeriod]?.priceINR ?? 0;

    if (
      orderRecord.plan !== cleanPlan ||
      orderRecord.billingPeriod !== cleanPeriod ||
      orderRecord.amountINR !== expectedAmountINR
    ) {
      await recordFailedPayment({
        userId: authUser.uid,
        plan: cleanPlan,
        billingPeriod: cleanPeriod,
        razorpayOrderId: orderIdTrimmed,
        razorpayPaymentId: paymentIdTrimmed,
        failureReason: "Order plan or billing period mismatch detected during verification.",
        customerName: authUser.name,
        customerEmail: authUser.email,
      });

      return NextResponse.json(
        {
          error:
            "Payment verification failed: Order plan or amount does not match the created Razorpay order.",
        },
        { status: 400 }
      );
    }

    // Cryptographic Signature Verification
    const isValidSignature = verifyRazorpayPaymentSignature({
      orderId: orderIdTrimmed,
      paymentId: paymentIdTrimmed,
      signature: razorpay_signature.trim(),
    });

    if (!isValidSignature) {
      await db.collection<PaymentOrderDocument>("paymentOrders").updateOne(
        { orderId: orderIdTrimmed, userId: authUser.uid, status: "created" },
        { $set: { status: "failed", paymentId: paymentIdTrimmed, updatedAt: new Date() } }
      );

      // Record failed payment record without mutating active subscription
      await recordFailedPayment({
        userId: authUser.uid,
        plan: cleanPlan,
        billingPeriod: cleanPeriod,
        razorpayOrderId: orderIdTrimmed,
        razorpayPaymentId: paymentIdTrimmed,
        failureReason: "Cryptographic signature mismatch. Possible tampering attempt.",
        customerName: authUser.name,
        customerEmail: authUser.email,
      });

      return NextResponse.json(
        { error: "Payment verification failed: Invalid signature. Subscription was not activated." },
        { status: 400 }
      );
    }

    await db.collection<PaymentOrderDocument>("paymentOrders").updateOne(
      { orderId: orderIdTrimmed, userId: authUser.uid },
      { $set: { status: "paid", paymentId: paymentIdTrimmed, updatedAt: new Date() } }
    );

    // Idempotent Activation & Invoice Generation
    const result = await activateSubscriptionOnPayment({
      userId: authUser.uid,
      plan: orderRecord.plan,
      billingPeriod: orderRecord.billingPeriod,
      razorpayOrderId: orderIdTrimmed,
      razorpayPaymentId: paymentIdTrimmed,
      customerName: authUser.name,
      customerEmail: authUser.email,
    });

    return NextResponse.json({
      success: true,
      message: result.isRenewal
        ? "Subscription renewed successfully!"
        : result.isUpgrade
        ? "Subscription upgraded successfully!"
        : "Subscription activated successfully!",
      isDuplicate: Boolean(result.isDuplicate),
      isUpgrade: Boolean(result.isUpgrade),
      isRenewal: Boolean(result.isRenewal),
      subscription: {
        plan: result.subscription.plan,
        planName: result.subscription.planName,
        status: result.subscription.status,
        billingPeriod: result.subscription.billingPeriod,
        amount: result.subscription.amount,
        currency: result.subscription.currency,
        currentPeriodStart: result.subscription.currentPeriodStart.toISOString(),
        currentPeriodEnd: result.subscription.currentPeriodEnd.toISOString(),
        renewalDate: result.subscription.renewalDate?.toISOString() || null,
        autoRenew: result.subscription.autoRenew,
      },
      invoice: {
        id: result.invoice._id.toString(),
        invoiceNumber: result.invoice.invoiceNumber,
        plan: result.invoice.plan,
        planName: result.invoice.planName,
        billingPeriod: result.invoice.billingPeriod,
        amount: result.invoice.amount,
        currency: result.invoice.currency,
        status: result.invoice.status,
        razorpayOrderId: result.invoice.razorpayOrderId,
        razorpayPaymentId: result.invoice.razorpayPaymentId,
        paidAt: result.invoice.paidAt?.toISOString() || null,
        createdAt: result.invoice.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Payment verification server error:", error);
    return NextResponse.json(
      { error: "Failed to verify payment and activate subscription." },
      { status: 500 }
    );
  }
}
