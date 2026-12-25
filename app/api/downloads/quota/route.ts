import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import {
  getUserActiveSubscription,
  getOrCreateUserQuota,
  SUBSCRIPTION_PLANS,
} from "@/lib/subscription";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view download quota." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const subscription = await getUserActiveSubscription(authUser.uid);
    const quota = await getOrCreateUserQuota(authUser.uid, subscription.plan);

    return NextResponse.json({
      userId: authUser.uid,
      subscription: {
        plan: subscription.plan,
        name: subscription.planName,
        status: subscription.status,
        billingPeriod: subscription.billingPeriod,
        amount: subscription.amount,
        currency: subscription.currency,
        daysRemaining: subscription.daysRemaining,
        isActive: subscription.isActive,
        isExpired: subscription.isExpired,
        autoRenew: subscription.autoRenew,
        currentPeriodStart: subscription.currentPeriodStart?.toISOString() || null,
        currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() || null,
        renewalDate: subscription.renewalDate?.toISOString() || null,
      },
      quota: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
        quotaPeriodStart: quota.quotaPeriodStart.toISOString(),
        quotaResetAt: quota.quotaResetAt.toISOString(),
        timezone: "Asia/Kolkata",
      },
      availablePlans: Object.values(SUBSCRIPTION_PLANS).map((p) => ({
        id: p.id,
        name: p.name,
        dailyDownloadLimit: p.dailyDownloadLimit,
        description: p.description,
        isRecommended: p.isRecommended,
        badge: p.badge,
        pricing: p.pricing,
        features: p.features,
      })),
    });
  } catch (error) {
    console.error("Quota retrieval error:", error);
    return NextResponse.json(
      { error: "Failed to load download quota." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/downloads/quota
 * Change or upgrade current user's subscription tier.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to update subscription." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    const { plan, durationDays } = (body || {}) as {
      plan?: string;
      durationDays?: number;
    };

    if (!plan || typeof plan !== "string") {
      return NextResponse.json(
        { error: "Valid plan required: free, bronze, silver, gold." },
        { status: 400 }
      );
    }

    const cleanPlan = plan.toLowerCase().trim();
    if (!["free", "bronze", "silver", "gold"].includes(cleanPlan)) {
      return NextResponse.json(
        { error: "Valid plan required: free, bronze, silver, gold." },
        { status: 400 }
      );
    }

    // Security check: Prevent frontend from activating paid plans without verified Razorpay payment
    if (cleanPlan !== "free") {
      return NextResponse.json(
        {
          error: "Paid plans require verified Razorpay checkout on the Subscription Dashboard.",
          requiresPayment: true,
          selectedPlan: cleanPlan,
        },
        { status: 403 }
      );
    }

    const activeSub = await getUserActiveSubscription(authUser.uid);
    if (activeSub.plan !== "free" && activeSub.isActive && !activeSub.isExpired) {
      return NextResponse.json(
        {
          error:
            "Active paid memberships must be downgraded or cancelled via the Subscription Dashboard.",
        },
        { status: 400 }
      );
    }

    const { setUserSubscription } = await import("@/lib/subscription");
    const updatedSub = await setUserSubscription(
      authUser.uid,
      "free",
      typeof durationDays === "number" && durationDays > 0 ? durationDays : 365
    );

    const quota = await getOrCreateUserQuota(authUser.uid, updatedSub.plan);

    return NextResponse.json({
      success: true,
      subscription: {
        plan: updatedSub.plan,
        name: SUBSCRIPTION_PLANS[updatedSub.plan].name,
        status: updatedSub.status,
        billingPeriod: updatedSub.billingPeriod || "monthly",
        currentPeriodStart: updatedSub.currentPeriodStart.toISOString(),
        currentPeriodEnd: updatedSub.currentPeriodEnd.toISOString(),
      },
      quota: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
        quotaResetAt: quota.quotaResetAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Subscription update error:", error);
    return NextResponse.json(
      { error: "Failed to update subscription tier." },
      { status: 500 }
    );
  }
}
