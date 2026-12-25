import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import {
  scheduleSubscriptionDowngrade,
  VALID_PLANS,
  SUBSCRIPTION_PLANS,
  type SubscriptionPlan,
} from "@/lib/subscription";

export const runtime = "nodejs";

/**
 * POST /api/subscription/downgrade
 * Schedules a downgrade to take effect at the end of the current billing cycle.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to schedule downgrade." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const body = await request.json().catch(() => null);
    const { targetPlan } = (body || {}) as { targetPlan?: string };

    const cleanPlan = (targetPlan || "").toLowerCase().trim() as SubscriptionPlan;

    if (!VALID_PLANS.includes(cleanPlan)) {
      return NextResponse.json(
        { error: "Invalid target plan specified for downgrade." },
        { status: 400 }
      );
    }

    const updatedSub = await scheduleSubscriptionDowngrade(authUser.uid, cleanPlan);

    if (!updatedSub) {
      return NextResponse.json(
        { error: "No active subscription found to downgrade." },
        { status: 400 }
      );
    }

    const targetName = SUBSCRIPTION_PLANS[cleanPlan].name;
    const effectiveDateStr = updatedSub.currentPeriodEnd.toISOString();

    return NextResponse.json({
      success: true,
      message: `Downgrade to ${targetName} scheduled. It will take effect automatically on ${new Date(effectiveDateStr).toLocaleDateString("en-IN")}. Your current tier benefits remain active until then.`,
      scheduledDowngrade: updatedSub.scheduledDowngrade,
      currentPeriodEnd: effectiveDateStr,
    });
  } catch (error) {
    console.error("Downgrade scheduling error:", error);
    return NextResponse.json(
      { error: "Failed to schedule subscription downgrade." },
      { status: 500 }
    );
  }
}
