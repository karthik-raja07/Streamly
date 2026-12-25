import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import { toggleSubscriptionAutoRenew } from "@/lib/subscription";

export const runtime = "nodejs";

/**
 * POST /api/subscription/toggle-auto-renew
 * Enables or disables recurring auto-renewal for the active subscription.
 */
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to configure auto-renewal." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { enabled } = body;

    if (typeof enabled !== "boolean") {
      return NextResponse.json(
        { error: "The 'enabled' boolean field is required." },
        { status: 400 }
      );
    }

    await ensureDatabaseIndexes();

    const result = await toggleSubscriptionAutoRenew(authUser.uid, enabled);

    if (!result.success) {
      return NextResponse.json({ error: result.message }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      subscription: result.subscription
        ? {
            plan: result.subscription.plan,
            planName: result.subscription.planName,
            status: result.subscription.status,
            autoRenew: result.subscription.autoRenew,
            cancelAtPeriodEnd: result.subscription.cancelAtPeriodEnd,
            currentPeriodEnd: result.subscription.currentPeriodEnd.toISOString(),
            renewalDate: result.subscription.renewalDate
              ? result.subscription.renewalDate.toISOString()
              : null,
          }
        : null,
    });
  } catch (error) {
    console.error("Toggle auto-renew error:", error);
    return NextResponse.json(
      { error: "Failed to update auto-renewal preference." },
      { status: 500 }
    );
  }
}
