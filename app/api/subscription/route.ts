import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  getUserActiveSubscription,
  getOrCreateUserQuota,
  getUserEntitlements,
  SUBSCRIPTION_PLANS,
  getAllPlansConfig,
  getUserSubscriptionNotifications,
} from "@/lib/subscription";
import type { SubscriptionBillingRecordDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/subscription
 * Retrieves the authenticated user's current subscription, entitlements,
 * daily download quota, and billing history (prepared for Part 2).
 * Unauthenticated requests return 401.
 */
export async function GET(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view subscription details." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const [subscription, entitlements, quota, notifDocs] = await Promise.all([
      getUserActiveSubscription(authUser.uid),
      getUserEntitlements(authUser.uid),
      getOrCreateUserQuota(authUser.uid),
      getUserSubscriptionNotifications(authUser.uid),
    ]);

    // Query real billing history from database (empty for users without prior transactions)
    const db = await getDatabase();
    const billingHistoryDocs = await db
      .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
      .find({ userId: authUser.uid })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();

    const billingHistory = billingHistoryDocs.map((rec) => ({
      id: rec._id.toString(),
      invoiceNumber: rec.invoiceNumber,
      plan: rec.plan,
      planName: rec.planName,
      billingPeriod: rec.billingPeriod,
      amount: rec.amount,
      currency: rec.currency,
      status: rec.status,
      razorpayOrderId: rec.razorpayOrderId || null,
      razorpayPaymentId: rec.razorpayPaymentId || null,
      startDate: rec.startDate ? rec.startDate.toISOString() : null,
      expiryDate: rec.expiryDate ? rec.expiryDate.toISOString() : null,
      failureReason: rec.failureReason || null,
      invoiceUrl: rec.invoiceUrl || null,
      paidAt: rec.paidAt ? rec.paidAt.toISOString() : null,
      createdAt: rec.createdAt.toISOString(),
    }));

    return NextResponse.json({
      user: {
        uid: authUser.uid,
        email: authUser.email || null,
        name: authUser.name || null,
      },
      subscription: {
        plan: subscription.plan,
        planName: subscription.planName,
        status: subscription.status,
        billingPeriod: subscription.billingPeriod,
        amount: subscription.amount,
        currency: subscription.currency,
        dailyLimit: subscription.dailyLimit,
        isActive: subscription.isActive,
        isExpired: subscription.isExpired,
        isFallback: subscription.isFallback,
        autoRenew: subscription.autoRenew,
        cancelAtPeriodEnd: Boolean(subscription.cancelAtPeriodEnd),
        scheduledDowngrade: subscription.scheduledDowngrade || null,
        currentPeriodStart: subscription.currentPeriodStart?.toISOString() || null,
        currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() || null,
        renewalDate: subscription.renewalDate?.toISOString() || null,
        daysRemaining: subscription.daysRemaining ?? null,
        razorpayOrderId: subscription.razorpayOrderId || null,
        razorpayPaymentId: subscription.razorpayPaymentId || null,
        invoiceNumber: subscription.invoiceNumber || null,
        paymentStatus: subscription.paymentStatus || null,
      },
      entitlements,
      quota: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
        quotaPeriodStart: quota.quotaPeriodStart.toISOString(),
        quotaResetAt: quota.quotaResetAt.toISOString(),
        timezone: "Asia/Kolkata",
      },
      notifications: notifDocs.map((n) => ({
        id: n._id.toString(),
        type: n.type,
        title: n.title,
        message: n.message,
        data: n.data || null,
        isRead: n.isRead,
        createdAt: n.createdAt.toISOString(),
      })),
      billingHistory,
      availablePlans: getAllPlansConfig(),
    });
  } catch (error) {
    console.error("Subscription retrieval error:", error);
    return NextResponse.json(
      { error: "Failed to load subscription information." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/subscription/action
 * Handles non-payment lifecycle preferences or prepares upgrade/downgrade/cancel
 * intents for Razorpay integration in Part 2.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to manage subscription." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    const { action, plan, billingPeriod } = (body || {}) as {
      action?: "upgrade" | "downgrade" | "renew" | "cancel";
      plan?: string;
      billingPeriod?: string;
    };

    if (!action || !["upgrade", "downgrade", "renew", "cancel"].includes(action)) {
      return NextResponse.json(
        { error: "Invalid action. Supported: upgrade, downgrade, renew, cancel." },
        { status: 400 }
      );
    }

    if (action === "cancel") {
      return NextResponse.json(
        {
          success: false,
          error: "Use POST /api/subscription/cancel to cancel auto-renewal.",
        },
        { status: 400 }
      );
    }

    if (["upgrade", "downgrade", "renew"].includes(action)) {
      const targetPlan = (plan && SUBSCRIPTION_PLANS[plan as keyof typeof SUBSCRIPTION_PLANS])
        ? SUBSCRIPTION_PLANS[plan as keyof typeof SUBSCRIPTION_PLANS]
        : null;

      return NextResponse.json(
        {
          success: false,
          error:
            action === "downgrade"
              ? "Use POST /api/subscription/downgrade to schedule a downgrade."
              : "Use POST /api/subscription/create-order and /api/subscription/verify-payment for Razorpay checkout.",
          action,
          targetPlan: targetPlan ? targetPlan.name : plan,
          billingPeriod: billingPeriod || "monthly",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Subscription action error:", error);
    return NextResponse.json(
      { error: "Failed to process subscription action." },
      { status: 500 }
    );
  }
}
