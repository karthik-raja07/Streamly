import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import { cancelSubscriptionAutoRenew } from "@/lib/subscription";

export const runtime = "nodejs";

/**
 * POST /api/subscription/cancel
 * Cancels auto-renewal for the user's active paid subscription.
 * Benefits remain active until currentPeriodEnd.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to cancel subscription auto-renewal." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const updatedSub = await cancelSubscriptionAutoRenew(authUser.uid);
    if (!updatedSub) {
      return NextResponse.json(
        { error: "No active paid subscription found to cancel." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message:
        "Recurring subscription auto-renewal has been cancelled. You will retain all tier benefits until your current period ends.",
      subscription: {
        plan: updatedSub.plan,
        planName: updatedSub.planName,
        status: updatedSub.status,
        autoRenew: updatedSub.autoRenew,
        cancelAtPeriodEnd: updatedSub.cancelAtPeriodEnd,
        currentPeriodEnd: updatedSub.currentPeriodEnd.toISOString(),
      },
    });
  } catch (error) {
    console.error("Cancellation error:", error);
    return NextResponse.json(
      { error: "Failed to cancel subscription auto-renewal." },
      { status: 500 }
    );
  }
}
