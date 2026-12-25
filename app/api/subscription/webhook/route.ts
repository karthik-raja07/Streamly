import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyRazorpayWebhookSignature } from "@/lib/razorpay";
import {
  activateSubscriptionOnPayment,
  recordFailedPayment,
} from "@/lib/subscription";
import type { PaymentOrderDocument } from "@/lib/models";

export const runtime = "nodejs";

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        error_description?: string;
        error_reason?: string;
      };
    };
  };
}

/**
 * POST /api/subscription/webhook
 * Official Razorpay Webhook endpoint for production deployments:
 * https://<your-domain>/api/subscription/webhook
 *
 * Verifies HMAC-SHA256 signature with `RAZORPAY_WEBHOOK_SECRET` and
 * idempotently reconciles `payment.captured` / `order.paid` and `payment.failed`.
 */
export async function POST(request: Request) {
  try {
    const signature = request.headers.get("x-razorpay-signature");
    const rawBody = await request.text();

    if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
      return NextResponse.json(
        { error: "Invalid or missing Razorpay webhook signature." },
        { status: 400 }
      );
    }

    const parsed = JSON.parse(rawBody) as RazorpayWebhookPayload;
    const event = parsed.event || "";
    const payment = parsed.payload?.payment?.entity;
    const orderId = payment?.order_id?.trim();
    const paymentId = payment?.id?.trim();

    if (!orderId) {
      return NextResponse.json({ received: true, ignored: true });
    }

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const orderRecord = await db
      .collection<PaymentOrderDocument>("paymentOrders")
      .findOne({ orderId });

    if (!orderRecord) {
      return NextResponse.json({ received: true, unknownOrder: true });
    }

    if ((event === "payment.captured" || event === "order.paid") && paymentId) {
      await db.collection<PaymentOrderDocument>("paymentOrders").updateOne(
        { orderId, userId: orderRecord.userId },
        { $set: { status: "paid", paymentId, updatedAt: new Date() } }
      );

      await activateSubscriptionOnPayment({
        userId: orderRecord.userId,
        plan: orderRecord.plan,
        billingPeriod: orderRecord.billingPeriod,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
      });

      return NextResponse.json({ received: true, processed: "paid" });
    }

    if (event === "payment.failed") {
      await db.collection<PaymentOrderDocument>("paymentOrders").updateOne(
        { orderId, userId: orderRecord.userId, status: "created" },
        {
          $set: {
            status: "failed",
            paymentId: paymentId || null,
            updatedAt: new Date(),
          },
        }
      );

      await recordFailedPayment({
        userId: orderRecord.userId,
        plan: orderRecord.plan,
        billingPeriod: orderRecord.billingPeriod,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        failureReason:
          payment?.error_description ||
          payment?.error_reason ||
          "Payment failed via Razorpay webhook.",
      });

      return NextResponse.json({ received: true, processed: "failed" });
    }

    return NextResponse.json({ received: true, event });
  } catch (error) {
    console.error("Razorpay webhook error:", error);
    return NextResponse.json(
      { error: "Failed to process Razorpay webhook." },
      { status: 500 }
    );
  }
}
