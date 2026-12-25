import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import {
  getAllPlansConfig,
  getUserActiveSubscription,
  VALID_BILLING_PERIODS,
} from "@/lib/subscription";

export const runtime = "nodejs";

/**
 * GET /api/subscription/plans
 * Returns all four configurable subscription plans with monthly, quarterly,
 * and yearly validity options, INR pricing, and feature comparison data.
 */
export async function GET(request: Request) {
  try {
    const plans = getAllPlansConfig();

    // Check optional auth to identify user's current plan (never fail plans list on DB error)
    let currentPlanId: string | null = null;
    const authUser = await verifyAuthUser(request).catch(() => null);
    if (authUser) {
      try {
        const activeSub = await getUserActiveSubscription(authUser.uid);
        currentPlanId = activeSub.plan;
      } catch (subErr) {
        console.warn("[Plans API] Could not load user subscription:", subErr);
      }
    }

    // Centralized feature comparison rows for table visualization
    const featureComparisonMatrix = [
      {
        category: "Content & Streaming",
        name: "Max Streaming Quality",
        free: "720p HD",
        bronze: "1080p Full HD",
        silver: "1440p 2K QHD",
        gold: "4K Ultra HD + HDR",
      },
      {
        category: "Content & Streaming",
        name: "Daily Download Limit",
        free: `${plans.find((p) => p.id === "free")?.features.dailyDownloadLimit} download/day`,
        bronze: `${plans.find((p) => p.id === "bronze")?.features.dailyDownloadLimit} downloads/day`,
        silver: `${plans.find((p) => p.id === "silver")?.features.dailyDownloadLimit} downloads/day`,
        gold: `${plans.find((p) => p.id === "gold")?.features.dailyDownloadLimit} downloads/day`,
      },
      {
        category: "Content & Streaming",
        name: "Watch-Time Limit",
        free: "3 Hours / Day",
        bronze: "Unlimited",
        silver: "Unlimited",
        gold: "Unlimited",
      },
      {
        category: "Content & Streaming",
        name: "Ad-Free Viewing",
        free: "No (Standard ads)",
        bronze: "No (Creator support ads)",
        silver: "Yes (100% Ad-Free)",
        gold: "Yes (100% Ad-Free Everywhere)",
      },
      {
        category: "Premium Perks",
        name: "Premium Video Catalog Access",
        free: false,
        bronze: false,
        silver: "Select Premium Videos",
        gold: "All VIP Originals & Premium",
      },
      {
        category: "Premium Perks",
        name: "Exclusive Masterclasses & Courses",
        free: false,
        bronze: false,
        silver: "Standard Courses Included",
        gold: "All Exclusive Masterclasses",
      },
      {
        category: "Premium Perks",
        name: "Priority Release Early Access",
        free: false,
        bronze: false,
        silver: "24-Hour Early Access",
        gold: "Immediate VIP Early Access",
      },
      {
        category: "Audio & Performance",
        name: "Streaming Priority",
        free: "Standard",
        bronze: "Standard Plus",
        silver: "High Priority",
        gold: "Ultra VIP Dedicated Priority",
      },
      {
        category: "Audio & Performance",
        name: "Audio Quality",
        free: "Standard (128 kbps)",
        bronze: "Enhanced (192 kbps)",
        silver: "High-Fidelity (256 kbps)",
        gold: "Lossless Spatial (320 kbps)",
      },
      {
        category: "Device & Convenience",
        name: "Registered Device Limit",
        free: "1 Device",
        bronze: "2 Devices",
        silver: "3 Devices",
        gold: "5 Devices",
      },
      {
        category: "Device & Convenience",
        name: "Background Playback",
        free: false,
        bronze: false,
        silver: true,
        gold: true,
      },
      {
        category: "Community & Support",
        name: "Supporter Badges",
        free: false,
        bronze: "Bronze Badge",
        silver: "Silver Badge",
        gold: "VIP Gold Badge",
      },
      {
        category: "Community & Support",
        name: "Support Tier",
        free: "Community Help",
        bronze: "Standard Support",
        silver: "Priority Ticket Support",
        gold: "24/7 Dedicated VIP Concierge",
      },
    ];

    return NextResponse.json({
      success: true,
      currentPlanId,
      recommendedPlanId: "silver",
      validBillingPeriods: VALID_BILLING_PERIODS,
      plans: plans.map((p) => ({
        ...p,
        isCurrent: currentPlanId === p.id,
      })),
      featureComparisonMatrix,
    });
  } catch (error) {
    console.error("Plans retrieval error:", error);
    return NextResponse.json(
      { error: "Failed to load subscription plans configuration." },
      { status: 500 }
    );
  }
}
