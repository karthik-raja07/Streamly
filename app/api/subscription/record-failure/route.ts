import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  recordFailedPayment,
  type SubscriptionPlan,
  type BillingPeriod,
} from "@/lib/subscription";
import type { PaymentOrderDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * POST /api/subscription/record-failure
 * Records a payment failure or cancellation without modifying existing subscriptions.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to log transaction." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const body = await request.json().catch(() => null);
    const {
      plan,
      billingPeriod,
      razorpayOrderId,
      razorpayPaymentId,
      failureReason,
    } = (body || {}) as {
      plan?: string;
      billingPeriod?: string;
      razorpayOrderId?: string;
      razorpayPaymentId?: string;
      failureReason?: string;
    };

    const cleanPlan = (plan || "bronze").toLowerCase().trim() as SubscriptionPlan;
    const cleanPeriod = (billingPeriod || "monthly").toLowerCase().trim() as BillingPeriod;

    if (razorpayOrderId && typeof razorpayOrderId === "string") {
      const db = await getDatabase();
      await db.collection<PaymentOrderDocument>("paymentOrders").updateOne(
        {
          orderId: razorpayOrderId.trim(),
          userId: authUser.uid,
          status: "created",
        },
        {
          $set: {
            status: "failed",
            paymentId: razorpayPaymentId || null,
            updatedAt: new Date(),
          },
        }
      );
    }

    const failedRecord = await recordFailedPayment({
      userId: authUser.uid,
      plan: cleanPlan,
      billingPeriod: cleanPeriod,
      razorpayOrderId,
      razorpayPaymentId,
      failureReason: failureReason || "Payment transaction could not be completed.",
      customerName: authUser.name,
      customerEmail: authUser.email,
    });

    return NextResponse.json({
      success: true,
      message: "Payment failure recorded. Your existing subscription remains unchanged.",
      transactionId: failedRecord.invoiceNumber,
    });
  } catch (error) {
    console.error("Error recording payment failure:", error);
    return NextResponse.json(
      { error: "Failed to record payment transaction state." },
      { status: 500 }
    );
  }
}
