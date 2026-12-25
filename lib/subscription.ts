/**
 * STREAMLY CENTRALIZED SUBSCRIPTION & DOWNLOAD QUOTA ENGINE
 *
 * Centralized subscription plans, daily download limit configuration,
 * Asia/Kolkata timezone quota reset logic, and server-side subscription validation.
 */

import { ObjectId } from "mongodb";
import { getDatabase } from "./database";
import type {
  SubscriptionPlan,
  SubscriptionStatus,
  BillingPeriod,
  PaymentStatus,
  UserSubscriptionDocument,
  DownloadQuotaDocument,
  UserDeviceDocument,
  SubscriptionBillingRecordDocument,
  SubscriptionNotificationDocument,
  SubscriptionNotificationType,
} from "./models";
import {
  sendSubscriptionActivationEmail,
  sendSubscriptionRenewalSuccessEmail,
  sendSubscriptionUpcomingExpiryEmail,
  sendSubscriptionCancellationEmail,
  sendSubscriptionExpiryDowngradeEmail,
} from "./email";
import { getVerifiedFirebaseUser } from "./verify-user";

export type {
  SubscriptionPlan,
  SubscriptionStatus,
  BillingPeriod,
  PaymentStatus,
};

export interface PlanBillingOption {
  period: BillingPeriod;
  label: string;
  durationMonths: number;
  durationDays: number;
  priceINR: number;
  savingsPercent?: number;
  perMonthINR: number;
  billingText: string;
}

export interface PlanFeatureConfig {
  maxStreamingQuality: "720p" | "1080p" | "1440p" | "4K";
  dailyDownloadLimit: number;
  hasPremiumVideoAccess: boolean;
  watchTimeLimit: string;
  watchTimeLimitMinutes: number | null;
  isAdFree: boolean;
  hasExclusiveCourseAccess: boolean;
  hasPriorityContentAccess: boolean;
  streamingPriority: "Standard" | "Standard Plus" | "High Priority" | "Ultra VIP Priority";
  maxDevices: number;
  audioQuality: string;
  backgroundPlayback: boolean;
  customBadges: boolean;
  vipSupport: boolean;
  otherBenefits: string[];
}

export interface SubscriptionPlanConfig {
  id: SubscriptionPlan;
  name: string;
  tagline: string;
  description: string;
  tierLevel: number;
  dailyDownloadLimit: number;
  isRecommended?: boolean;
  badge?: string;
  pricing: Record<BillingPeriod, PlanBillingOption>;
  features: PlanFeatureConfig;
  highlightedPerks: string[];
}

/**
 * Configurable pricing in INR for all membership plans.
 * Values are configurable via environment variables and provide clear default pricing
 * until actual production prices are finalized in Part 2.
 * Free plan is always 0 INR across all billing cycles without payment.
 */
const CONFIGURABLE_PRICING: Record<SubscriptionPlan, Record<BillingPeriod, number>> = {
  free: {
    monthly: 0,
    quarterly: 0,
    yearly: 0,
  },
  bronze: {
    monthly: Math.max(0, parseInt(process.env.PLAN_PRICE_BRONZE_MONTHLY || "99", 10)),
    quarterly: Math.max(0, parseInt(process.env.PLAN_PRICE_BRONZE_QUARTERLY || "269", 10)),
    yearly: Math.max(0, parseInt(process.env.PLAN_PRICE_BRONZE_YEARLY || "999", 10)),
  },
  silver: {
    monthly: Math.max(0, parseInt(process.env.PLAN_PRICE_SILVER_MONTHLY || "199", 10)),
    quarterly: Math.max(0, parseInt(process.env.PLAN_PRICE_SILVER_QUARTERLY || "539", 10)),
    yearly: Math.max(0, parseInt(process.env.PLAN_PRICE_SILVER_YEARLY || "1999", 10)),
  },
  gold: {
    monthly: Math.max(0, parseInt(process.env.PLAN_PRICE_GOLD_MONTHLY || "399", 10)),
    quarterly: Math.max(0, parseInt(process.env.PLAN_PRICE_GOLD_QUARTERLY || "1079", 10)),
    yearly: Math.max(0, parseInt(process.env.PLAN_PRICE_GOLD_YEARLY || "3999", 10)),
  },
};

/**
 * Centralized subscription plan configuration with configurable pricing,
 * daily download limits, quality caps, and entitlement features.
 */
export const SUBSCRIPTION_PLANS: Record<SubscriptionPlan, SubscriptionPlanConfig> = {
  free: {
    id: "free",
    name: "Free",
    tagline: "Essential video streaming & community access",
    description: "Basic Streamly access with 1 daily download and 720p HD streaming",
    tierLevel: 0,
    dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_FREE || "1", 10)),
    pricing: {
      monthly: {
        period: "monthly",
        label: "Monthly",
        durationMonths: 1,
        durationDays: 30,
        priceINR: CONFIGURABLE_PRICING.free.monthly,
        perMonthINR: 0,
        billingText: "Free forever",
      },
      quarterly: {
        period: "quarterly",
        label: "Quarterly",
        durationMonths: 3,
        durationDays: 90,
        priceINR: CONFIGURABLE_PRICING.free.quarterly,
        perMonthINR: 0,
        billingText: "Free forever",
      },
      yearly: {
        period: "yearly",
        label: "Yearly",
        durationMonths: 12,
        durationDays: 365,
        priceINR: CONFIGURABLE_PRICING.free.yearly,
        perMonthINR: 0,
        billingText: "Free forever",
      },
    },
    features: {
      maxStreamingQuality: "720p",
      dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_FREE || "1", 10)),
      hasPremiumVideoAccess: false,
      watchTimeLimit: "3 Hours / Day",
      watchTimeLimitMinutes: 180,
      isAdFree: false,
      hasExclusiveCourseAccess: false,
      hasPriorityContentAccess: false,
      streamingPriority: "Standard",
      maxDevices: 1,
      audioQuality: "Standard (128 kbps)",
      backgroundPlayback: false,
      customBadges: false,
      vipSupport: false,
      otherBenefits: [
        "Access to public video library",
        "Community commenting and reactions",
        "Public playlists and watch history",
      ],
    },
    highlightedPerks: [
      "1 Daily offline download",
      "720p HD streaming quality",
      "Single active device",
      "Standard audio quality",
    ],
  },

  bronze: {
    id: "bronze",
    name: "Bronze",
    tagline: "Elevated Full HD streaming for regular viewers",
    description: "Bronze tier membership with 5 daily downloads, 1080p streaming, and unlimited watch time",
    tierLevel: 1,
    dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_BRONZE || "5", 10)),
    pricing: {
      monthly: {
        period: "monthly",
        label: "Monthly",
        durationMonths: 1,
        durationDays: 30,
        priceINR: CONFIGURABLE_PRICING.bronze.monthly,
        perMonthINR: CONFIGURABLE_PRICING.bronze.monthly,
        billingText: `₹${CONFIGURABLE_PRICING.bronze.monthly} / month`,
      },
      quarterly: {
        period: "quarterly",
        label: "Quarterly",
        durationMonths: 3,
        durationDays: 90,
        priceINR: CONFIGURABLE_PRICING.bronze.quarterly,
        savingsPercent: 10,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.bronze.quarterly / 3),
        billingText: `₹${CONFIGURABLE_PRICING.bronze.quarterly} every 3 months`,
      },
      yearly: {
        period: "yearly",
        label: "Yearly",
        durationMonths: 12,
        durationDays: 365,
        priceINR: CONFIGURABLE_PRICING.bronze.yearly,
        savingsPercent: 16,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.bronze.yearly / 12),
        billingText: `₹${CONFIGURABLE_PRICING.bronze.yearly} every year`,
      },
    },
    features: {
      maxStreamingQuality: "1080p",
      dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_BRONZE || "5", 10)),
      hasPremiumVideoAccess: false,
      watchTimeLimit: "Unlimited",
      watchTimeLimitMinutes: null,
      isAdFree: false,
      hasExclusiveCourseAccess: false,
      hasPriorityContentAccess: false,
      streamingPriority: "Standard Plus",
      maxDevices: 2,
      audioQuality: "Enhanced (192 kbps)",
      backgroundPlayback: false,
      customBadges: true,
      vipSupport: false,
      otherBenefits: [
        "Bronze supporter badge on comments",
        "Unlimited daily watch time",
        "Enhanced audio clarity (192 kbps)",
        "2 simultaneous registered devices",
      ],
    },
    highlightedPerks: [
      "5 Daily offline downloads",
      "1080p Full HD streaming",
      "Unlimited daily watch time",
      "2 Active registered devices",
      "Bronze supporter badge",
    ],
  },

  silver: {
    id: "silver",
    name: "Silver",
    tagline: "The ultimate ad-free experience with 2K QHD & premium masterclasses",
    description: "Silver tier membership with 10 daily downloads, 100% ad-free viewing, and exclusive course access",
    tierLevel: 2,
    isRecommended: true,
    badge: "Most Popular",
    dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_SILVER || "10", 10)),
    pricing: {
      monthly: {
        period: "monthly",
        label: "Monthly",
        durationMonths: 1,
        durationDays: 30,
        priceINR: CONFIGURABLE_PRICING.silver.monthly,
        perMonthINR: CONFIGURABLE_PRICING.silver.monthly,
        billingText: `₹${CONFIGURABLE_PRICING.silver.monthly} / month`,
      },
      quarterly: {
        period: "quarterly",
        label: "Quarterly",
        durationMonths: 3,
        durationDays: 90,
        priceINR: CONFIGURABLE_PRICING.silver.quarterly,
        savingsPercent: 10,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.silver.quarterly / 3),
        billingText: `₹${CONFIGURABLE_PRICING.silver.quarterly} every 3 months`,
      },
      yearly: {
        period: "yearly",
        label: "Yearly",
        durationMonths: 12,
        durationDays: 365,
        priceINR: CONFIGURABLE_PRICING.silver.yearly,
        savingsPercent: 16,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.silver.yearly / 12),
        billingText: `₹${CONFIGURABLE_PRICING.silver.yearly} every year`,
      },
    },
    features: {
      maxStreamingQuality: "1440p",
      dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_SILVER || "10", 10)),
      hasPremiumVideoAccess: true,
      watchTimeLimit: "Unlimited",
      watchTimeLimitMinutes: null,
      isAdFree: true,
      hasExclusiveCourseAccess: true,
      hasPriorityContentAccess: true,
      streamingPriority: "High Priority",
      maxDevices: 3,
      audioQuality: "High-Fidelity (256 kbps)",
      backgroundPlayback: true,
      customBadges: true,
      vipSupport: true,
      otherBenefits: [
        "100% Ad-free streaming across all devices",
        "Select premium videos and creator courses",
        "24-hour priority early access to new releases",
        "Background playback and audio-only streaming",
        "High-fidelity 256 kbps audio",
        "3 simultaneous registered devices",
      ],
    },
    highlightedPerks: [
      "10 Daily offline downloads",
      "1440p 2K QHD streaming",
      "100% Ad-free video experience",
      "Exclusive premium courses included",
      "24h Priority content early access",
      "3 Simultaneous devices",
    ],
  },

  gold: {
    id: "gold",
    name: "Gold",
    tagline: "VIP unrestricted 4K HDR entertainment with full masterclass catalog",
    description: "Gold VIP membership with 20 daily downloads, 4K HDR playback, lossless audio, and dedicated priority streaming",
    tierLevel: 3,
    badge: "VIP Best Value",
    dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_GOLD || "20", 10)),
    pricing: {
      monthly: {
        period: "monthly",
        label: "Monthly",
        durationMonths: 1,
        durationDays: 30,
        priceINR: CONFIGURABLE_PRICING.gold.monthly,
        perMonthINR: CONFIGURABLE_PRICING.gold.monthly,
        billingText: `₹${CONFIGURABLE_PRICING.gold.monthly} / month`,
      },
      quarterly: {
        period: "quarterly",
        label: "Quarterly",
        durationMonths: 3,
        durationDays: 90,
        priceINR: CONFIGURABLE_PRICING.gold.quarterly,
        savingsPercent: 10,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.gold.quarterly / 3),
        billingText: `₹${CONFIGURABLE_PRICING.gold.quarterly} every 3 months`,
      },
      yearly: {
        period: "yearly",
        label: "Yearly",
        durationMonths: 12,
        durationDays: 365,
        priceINR: CONFIGURABLE_PRICING.gold.yearly,
        savingsPercent: 16,
        perMonthINR: Math.round(CONFIGURABLE_PRICING.gold.yearly / 12),
        billingText: `₹${CONFIGURABLE_PRICING.gold.yearly} every year`,
      },
    },
    features: {
      maxStreamingQuality: "4K",
      dailyDownloadLimit: Math.max(1, parseInt(process.env.DOWNLOAD_LIMIT_GOLD || "20", 10)),
      hasPremiumVideoAccess: true,
      watchTimeLimit: "Unlimited",
      watchTimeLimitMinutes: null,
      isAdFree: true,
      hasExclusiveCourseAccess: true,
      hasPriorityContentAccess: true,
      streamingPriority: "Ultra VIP Priority",
      maxDevices: 5,
      audioQuality: "Lossless Spatial (320 kbps)",
      backgroundPlayback: true,
      customBadges: true,
      vipSupport: true,
      otherBenefits: [
        "Unrestricted access to all premium videos & originals",
        "Complete catalog of exclusive creator courses",
        "Immediate VIP early access to premiere content",
        "Dedicated CDN bandwidth routing (Ultra VIP streaming)",
        "Lossless spatial 320 kbps audio",
        "5 simultaneous registered devices",
        "Gold VIP profile badge and 24/7 priority support",
      ],
    },
    highlightedPerks: [
      "20 Daily offline downloads",
      "4K Ultra HD + HDR streaming",
      "Complete ad-free across all devices",
      "Full VIP premium video & course catalog",
      "Immediate VIP content early access",
      "5 Simultaneous devices & 320kbps spatial audio",
    ],
  },
};

export const VALID_PLANS: SubscriptionPlan[] = ["free", "bronze", "silver", "gold"];
export const VALID_BILLING_PERIODS: BillingPeriod[] = ["monthly", "quarterly", "yearly"];

// Timezone offset for Asia/Kolkata (IST: UTC + 5 hours 30 minutes = +19,800,000 ms)
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Calculates start-of-day (00:00:00.000 IST) and reset time (next day 00:00:00.000 IST)
 * represented as UTC Date objects.
 */
export function getKolkataDayBounds(date: Date = new Date()): {
  periodStart: Date;
  resetAt: Date;
} {
  const utcMs = date.getTime();
  const istMs = utcMs + IST_OFFSET_MS;
  const istDate = new Date(istMs);

  const istYear = istDate.getUTCFullYear();
  const istMonth = istDate.getUTCMonth();
  const istDay = istDate.getUTCDate();

  // Period start: today at 00:00:00.000 IST converted to UTC
  const periodStart = new Date(Date.UTC(istYear, istMonth, istDay, 0, 0, 0, 0) - IST_OFFSET_MS);

  // Reset at: next day at 00:00:00.000 IST converted to UTC
  const resetAt = new Date(Date.UTC(istYear, istMonth, istDay + 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  return { periodStart, resetAt };
}

export interface UserActiveSubscription {
  plan: SubscriptionPlan;
  planName: string;
  status: SubscriptionStatus;
  billingPeriod: BillingPeriod;
  amount: number;
  currency: string;
  dailyLimit: number;
  isActive: boolean;
  isExpired: boolean;
  isFallback: boolean;
  autoRenew: boolean;
  cancelAtPeriodEnd?: boolean;
  scheduledDowngrade?: {
    targetPlan: SubscriptionPlan;
    targetPlanName: string;
    requestedAt: Date;
    effectiveDate: Date;
  } | null;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  renewalDate?: Date | null;
  daysRemaining?: number;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  invoiceNumber?: string | null;
  paymentStatus?: PaymentStatus | null;
}

/**
 * Determines a user's active subscription plan using server-side MongoDB records.
 * Never trusts client-supplied plan names.
 * If expired or missing, gracefully falls back to the Free plan.
 */
export async function getUserActiveSubscription(
  userId: string
): Promise<UserActiveSubscription> {
  const freeCfg = SUBSCRIPTION_PLANS.free;

  if (!userId || typeof userId !== "string") {
    return {
      plan: "free",
      planName: freeCfg.name,
      status: "active",
      billingPeriod: "monthly",
      amount: 0,
      currency: "INR",
      dailyLimit: freeCfg.dailyDownloadLimit,
      isActive: true,
      isExpired: false,
      isFallback: true,
      autoRenew: false,
    };
  }

  const db = await getDatabase();
  const subscription = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  const now = new Date();

  if (!subscription) {
    return {
      plan: "free",
      planName: freeCfg.name,
      status: "active",
      billingPeriod: "monthly",
      amount: 0,
      currency: "INR",
      dailyLimit: freeCfg.dailyDownloadLimit,
      isActive: true,
      isExpired: false,
      isFallback: true,
      autoRenew: false,
    };
  }

  const endMs = new Date(subscription.currentPeriodEnd).getTime();
  const startMs = new Date(subscription.currentPeriodStart).getTime();
  const nowMs = now.getTime();

  // Check if expired
  if (subscription.status !== "active" || nowMs > endMs || nowMs < startMs) {
    // If marked active in DB but endMs has passed, update status to expired asynchronously
    if (subscription.status === "active" && nowMs > endMs) {
      db.collection<UserSubscriptionDocument>("userSubscriptions")
        .updateOne({ _id: subscription._id }, { $set: { status: "expired", updatedAt: now } })
        .catch((err) => console.error("Failed to mark subscription expired:", err));
    }

    return {
      plan: "free",
      planName: freeCfg.name,
      status: "expired",
      billingPeriod: subscription.billingPeriod || "monthly",
      amount: 0,
      currency: subscription.currency || "INR",
      dailyLimit: freeCfg.dailyDownloadLimit,
      isActive: true,
      isExpired: true,
      isFallback: true,
      autoRenew: false,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      daysRemaining: 0,
    };
  }

  const planKey = (VALID_PLANS.includes(subscription.plan) ? subscription.plan : "free");
  const planCfg = SUBSCRIPTION_PLANS[planKey];
  const billingPeriod = subscription.billingPeriod || "monthly";
  const daysRemaining = Math.max(0, Math.ceil((endMs - nowMs) / (1000 * 60 * 60 * 24)));

  return {
    plan: planKey,
    planName: planCfg.name,
    status: subscription.status || "active",
    billingPeriod,
    amount: typeof subscription.amount === "number" ? subscription.amount : planCfg.pricing[billingPeriod]?.priceINR || 0,
    currency: subscription.currency || "INR",
    dailyLimit: planCfg.dailyDownloadLimit,
    isActive: true,
    isExpired: false,
    isFallback: false,
    autoRenew: Boolean(subscription.autoRenew),
    cancelAtPeriodEnd: Boolean(subscription.cancelAtPeriodEnd),
    scheduledDowngrade: subscription.scheduledDowngrade || null,
    currentPeriodStart: subscription.currentPeriodStart,
    currentPeriodEnd: subscription.currentPeriodEnd,
    renewalDate: subscription.renewalDate || subscription.currentPeriodEnd,
    daysRemaining,
    razorpayOrderId: subscription.razorpayOrderId || null,
    razorpayPaymentId: subscription.razorpayPaymentId || null,
    invoiceNumber: subscription.invoiceNumber || null,
    paymentStatus: subscription.paymentStatus || "paid",
  };
}

export interface SetUserSubscriptionOptions {
  billingPeriod?: BillingPeriod;
  amount?: number;
  currency?: string;
  autoRenew?: boolean;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  invoiceNumber?: string;
  paymentStatus?: PaymentStatus;
}

/**
 * Sets or updates a user's subscription in MongoDB.
 * Reusable for administrative actions, manual upgrades, or automated tests.
 */
export async function setUserSubscription(
  userId: string,
  plan: SubscriptionPlan,
  durationDays = 30,
  options?: SetUserSubscriptionOptions
): Promise<UserSubscriptionDocument> {
  const db = await getDatabase();
  const now = new Date();
  const currentPeriodStart = now;
  const currentPeriodEnd = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

  const planKey = VALID_PLANS.includes(plan) ? plan : "free";
  const planCfg = SUBSCRIPTION_PLANS[planKey];

  const billingPeriod: BillingPeriod =
    options?.billingPeriod ||
    (durationDays >= 300 ? "yearly" : durationDays >= 75 ? "quarterly" : "monthly");

  const amount = options?.amount ?? planCfg.pricing[billingPeriod]?.priceINR ?? 0;
  const currency = options?.currency || "INR";
  const autoRenew = options?.autoRenew ?? (planKey !== "free");
  const renewalDate = autoRenew ? currentPeriodEnd : null;

  await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
    { userId },
    {
      $set: {
        userId,
        plan: planKey,
        planName: planCfg.name,
        status: "active",
        billingPeriod,
        amount,
        currency,
        autoRenew,
        renewalDate,
        currentPeriodStart,
        currentPeriodEnd,
        updatedAt: now,
        ...(options?.razorpayOrderId ? { razorpayOrderId: options.razorpayOrderId } : {}),
        ...(options?.razorpayPaymentId ? { razorpayPaymentId: options.razorpayPaymentId } : {}),
        ...(options?.invoiceNumber ? { invoiceNumber: options.invoiceNumber } : {}),
        ...(options?.paymentStatus ? { paymentStatus: options.paymentStatus } : {}),
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true }
  );

  const updated = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  return updated!;
}

/**
 * Generates an official unique invoice number format: INV-YYYYMMDD-XXXX
 */
export function generateInvoiceNumber(): string {
  const d = new Date();
  const dateStr = d.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${dateStr}-${rand}`;
}

/**
 * Calculates GST breakdown for India SaaS tax invoices (18% inclusive).
 */
export function calculateGstBreakdown(totalAmountINR: number) {
  const gstRate = 0.18;
  const baseAmount = Math.round((totalAmountINR / (1 + gstRate)) * 100) / 100;
  const gstAmount = Math.round((totalAmountINR - baseAmount) * 100) / 100;
  return {
    baseAmount,
    gstAmount,
    totalAmount: totalAmountINR,
    gstRatePercent: 18,
    currency: "INR",
  };
}

export interface ActivatePaymentParams {
  userId: string;
  plan: SubscriptionPlan;
  billingPeriod: BillingPeriod;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  customerName?: string | null;
  customerEmail?: string | null;
}

export interface ActivatePaymentResult {
  success: boolean;
  isDuplicate?: boolean;
  isUpgrade?: boolean;
  isRenewal?: boolean;
  subscription: UserSubscriptionDocument;
  invoice: SubscriptionBillingRecordDocument;
}

/**
 * Idempotently activates or extends a paid subscription upon verified Razorpay payment.
 * Generates official transaction and invoice records in MongoDB.
 */
export async function activateSubscriptionOnPayment({
  userId,
  plan,
  billingPeriod,
  razorpayOrderId,
  razorpayPaymentId,
  customerName,
  customerEmail,
}: ActivatePaymentParams): Promise<ActivatePaymentResult> {
  const db = await getDatabase();
  const now = new Date();

  // 0. Authoritative Server-side Firebase Account Email Resolution
  // Retrieve the verified email from the authenticated Firebase user/server-side account record.
  // Never rely on hardcoded email addresses or manually entered frontend emails.
  const verifiedUser = await getVerifiedFirebaseUser(userId);
  const authoritativeEmail = verifiedUser?.email || customerEmail || null;
  const authoritativeName =
    verifiedUser?.name ||
    customerName ||
    (authoritativeEmail ? authoritativeEmail.split("@")[0] : null);

  // 1. Idempotency Check: Prevent duplicate processing if payment ID was already recorded as paid
  const existingInvoice = await db
    .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
    .findOne({ razorpayPaymentId, status: "paid" });

  if (existingInvoice) {
    const existingSub = await db
      .collection<UserSubscriptionDocument>("userSubscriptions")
      .findOne({ userId });

    return {
      success: true,
      isDuplicate: true,
      subscription: existingSub!,
      invoice: existingInvoice,
    };
  }

  // 2. Authoritative Server-side Plan & Pricing Configuration
  const planKey = (VALID_PLANS.includes(plan) && plan !== "free") ? plan : "bronze";
  const planCfg = SUBSCRIPTION_PLANS[planKey];
  const pricingOption = planCfg.pricing[billingPeriod] || planCfg.pricing.monthly;
  const amount = pricingOption.priceINR;
  const durationDays = pricingOption.durationDays;

  // 3. Inspect Current Subscription for Upgrade vs Renewal calculation
  const currentSub = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  let isRenewal = false;
  let isUpgrade = false;
  let currentPeriodStart = now;
  let currentPeriodEnd = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

  if (currentSub && currentSub.status === "active" && new Date(currentSub.currentPeriodEnd).getTime() > now.getTime()) {
    if (currentSub.plan === planKey) {
      // Same tier: Extend existing period
      isRenewal = true;
      currentPeriodStart = new Date(currentSub.currentPeriodStart);
      currentPeriodEnd = new Date(new Date(currentSub.currentPeriodEnd).getTime() + durationDays * 24 * 60 * 60 * 1000);
    } else {
      // Tier change (Upgrade or immediate switch)
      isUpgrade = planCfg.tierLevel > (SUBSCRIPTION_PLANS[currentSub.plan]?.tierLevel ?? 0);
      currentPeriodStart = now;
      currentPeriodEnd = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
    }
  }

  const invoiceNumber = generateInvoiceNumber();

  // 4. Create Transaction Record in subscriptionBillingHistory
  const invoiceDoc: SubscriptionBillingRecordDocument = {
    _id: new ObjectId(),
    userId,
    invoiceNumber,
    plan: planKey,
    planName: planCfg.name,
    billingPeriod,
    amount,
    currency: "INR",
    status: "paid",
    razorpayOrderId,
    razorpayPaymentId,
    startDate: currentPeriodStart,
    expiryDate: currentPeriodEnd,
    customerName: authoritativeName,
    customerEmail: authoritativeEmail,
    paidAt: now,
    createdAt: now,
  };

  await db
    .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
    .insertOne(invoiceDoc);

  // 5. Update or Upsert userSubscriptions
  await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
    { userId },
    {
      $set: {
        userId,
        plan: planKey,
        planName: planCfg.name,
        status: "active",
        billingPeriod,
        amount,
        currency: "INR",
        autoRenew: true,
        cancelAtPeriodEnd: false,
        scheduledDowngrade: null,
        currentPeriodStart,
        currentPeriodEnd,
        renewalDate: currentPeriodEnd,
        razorpayOrderId,
        razorpayPaymentId,
        invoiceNumber,
        paymentStatus: "paid",
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true }
  );

  // 6. Refresh user download quota immediately
  await getOrCreateUserQuota(userId, planKey);

  // 7. Dispatch In-App Notification (Idempotent)
  const notifEventKey = `${userId}_payment_${invoiceNumber}`;
  if (isRenewal) {
    await recordSubscriptionNotification({
      userId,
      type: "renewal_success",
      title: `Subscription Renewed: Streamly ${planCfg.name}`,
      message: `Your Streamly ${planCfg.name} subscription has been renewed through ${new Date(currentPeriodEnd).toLocaleDateString("en-IN")}. Tax Invoice: ${invoiceNumber}`,
      data: {
        plan: planKey,
        invoiceNumber,
        amount,
        currentPeriodEnd,
      },
      eventKey: notifEventKey,
    });
  } else {
    await recordSubscriptionNotification({
      userId,
      type: "activation",
      title: isUpgrade ? `Upgraded to Streamly ${planCfg.name}` : `Welcome to Streamly ${planCfg.name}`,
      message: `Your payment was verified. Streamly ${planCfg.name} benefits and download quotas are now active through ${new Date(currentPeriodEnd).toLocaleDateString("en-IN")}. Tax Invoice: ${invoiceNumber}`,
      data: {
        plan: planKey,
        invoiceNumber,
        amount,
        currentPeriodEnd,
      },
      eventKey: notifEventKey,
    });
  }

  // 8. Dispatch Confirmation Email to Verified Firebase Google Address (Non-blocking)
  if (authoritativeEmail) {
    const emailDetails = {
      userId,
      customerName: authoritativeName,
      customerEmail: authoritativeEmail,
      customerUid: userId,
      plan: planKey,
      planName: planCfg.name,
      billingPeriod,
      amount,
      currency: "INR",
      invoiceNumber,
      razorpayOrderId,
      razorpayPaymentId,
      startDate: currentPeriodStart,
      expiryDate: currentPeriodEnd,
      autoRenew: true,
      paidAt: now,
    };

    if (isRenewal) {
      sendSubscriptionRenewalSuccessEmail(emailDetails).catch((err) =>
        console.error("[Email Notification Error] Renewal email failed:", err)
      );
    } else {
      sendSubscriptionActivationEmail(emailDetails).catch((err) =>
        console.error("[Email Notification Error] Activation email failed:", err)
      );
    }
  }

  const updatedSub = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  return {
    success: true,
    isUpgrade,
    isRenewal,
    subscription: updatedSub!,
    invoice: invoiceDoc,
  };
}

/**
 * Records a failed payment attempt without altering or disrupting
 * the user's active subscription.
 */
export async function recordFailedPayment({
  userId,
  plan,
  billingPeriod,
  razorpayOrderId,
  razorpayPaymentId,
  failureReason,
  amount,
  customerName,
  customerEmail,
}: {
  userId: string;
  plan: SubscriptionPlan;
  billingPeriod: BillingPeriod;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  failureReason?: string;
  amount?: number;
  customerName?: string | null;
  customerEmail?: string | null;
}): Promise<SubscriptionBillingRecordDocument> {
  const db = await getDatabase();
  const now = new Date();
  const planCfg = SUBSCRIPTION_PLANS[plan] || SUBSCRIPTION_PLANS.bronze;
  const finalAmount = amount ?? planCfg.pricing[billingPeriod]?.priceINR ?? 0;
  const invoiceNumber = `FAIL-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

  const verifiedUser = await getVerifiedFirebaseUser(userId);
  const authoritativeEmail = verifiedUser?.email || customerEmail || null;
  const authoritativeName =
    verifiedUser?.name ||
    customerName ||
    (authoritativeEmail ? authoritativeEmail.split("@")[0] : null);

  const failedDoc: SubscriptionBillingRecordDocument = {
    _id: new ObjectId(),
    userId,
    invoiceNumber,
    plan,
    planName: planCfg.name,
    billingPeriod,
    amount: finalAmount,
    currency: "INR",
    status: "failed",
    razorpayOrderId: razorpayOrderId || null,
    razorpayPaymentId: razorpayPaymentId || null,
    failureReason: failureReason || "Payment transaction failed or was cancelled.",
    customerName: authoritativeName,
    customerEmail: authoritativeEmail,
    createdAt: now,
  };

  await db
    .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
    .insertOne(failedDoc);

  await recordSubscriptionNotification({
    userId,
    type: "renewal_failed",
    title: "Payment Transaction Declined",
    message: `Payment attempt of ₹${finalAmount} for Streamly ${planCfg.name} was not completed: ${failedDoc.failureReason}. Your existing plan remains untouched.`,
    data: {
      plan,
      amount: finalAmount,
      failureReason: failedDoc.failureReason,
      invoiceNumber,
    },
    eventKey: `${userId}_failed_${invoiceNumber}`,
  });

  return failedDoc;
}

/**
 * Cancels recurring auto-renewal for a user subscription.
 * Preserves the active benefits until the current period ends.
 */
export async function cancelSubscriptionAutoRenew(userId: string): Promise<UserSubscriptionDocument | null> {
  const db = await getDatabase();
  const now = new Date();

  const sub = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  if (!sub || sub.status !== "active") {
    return null;
  }

  await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
    { userId },
    {
      $set: {
        autoRenew: false,
        cancelAtPeriodEnd: true,
        renewalDate: null,
        updatedAt: now,
      },
    }
  );

  const lastBilling = await db
    .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
    .findOne({ userId, status: "paid" }, { sort: { createdAt: -1 } });

  // Resolve verified real email from Firebase Auth server record
  const verifiedUser = await getVerifiedFirebaseUser(userId);
  const recipientEmail = verifiedUser?.email || lastBilling?.customerEmail || null;
  const recipientName =
    verifiedUser?.name ||
    lastBilling?.customerName ||
    (recipientEmail ? recipientEmail.split("@")[0] : null);

  if (recipientEmail) {
    sendSubscriptionCancellationEmail({
      userId,
      customerName: recipientName,
      customerEmail: recipientEmail,
      plan: sub.plan,
      planName: sub.planName || SUBSCRIPTION_PLANS[sub.plan]?.name || sub.plan,
      amount: sub.amount || 0,
      currency: sub.currency || "INR",
      expiryDate: sub.currentPeriodEnd,
    }).catch((err) =>
      console.error("[Email Notification Error] Cancellation email failed:", err)
    );
  }

  return db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });
}

/**
 * Schedules a downgrade to a lower tier to take effect at current period end.
 */
export async function scheduleSubscriptionDowngrade(
  userId: string,
  targetPlan: SubscriptionPlan
): Promise<UserSubscriptionDocument | null> {
  const db = await getDatabase();
  const now = new Date();

  const sub = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  if (!sub) return null;

  const targetPlanCfg = SUBSCRIPTION_PLANS[targetPlan];

  if (targetPlan === "free") {
    await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
      { userId },
      {
        $set: {
          autoRenew: false,
          cancelAtPeriodEnd: true,
          scheduledDowngrade: {
            targetPlan: "free",
            targetPlanName: "Free",
            requestedAt: now,
            effectiveDate: sub.currentPeriodEnd,
          },
          updatedAt: now,
        },
      }
    );
  } else {
    await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
      { userId },
      {
        $set: {
          scheduledDowngrade: {
            targetPlan,
            targetPlanName: targetPlanCfg.name,
            requestedAt: now,
            effectiveDate: sub.currentPeriodEnd,
          },
          updatedAt: now,
        },
      }
    );
  }

  return db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });
}

// ==========================================
// Notifications & Automated Expiry Engine (Task 3 Part 3)
// ==========================================

/**
 * Records an in-app subscription notification with idempotency protection.
 */
export async function recordSubscriptionNotification({
  userId,
  type,
  title,
  message,
  data,
  eventKey,
}: {
  userId: string;
  type: SubscriptionNotificationType;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  eventKey: string;
}): Promise<SubscriptionNotificationDocument | null> {
  const db = await getDatabase();
  const existing = await db
    .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
    .findOne({ userId, eventKey });

  if (existing) return existing;

  const doc: SubscriptionNotificationDocument = {
    _id: new ObjectId(),
    userId,
    type,
    title,
    message,
    data,
    isRead: false,
    eventKey,
    createdAt: new Date(),
  };

  try {
    await db
      .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
      .insertOne(doc);
    return doc;
  } catch {
    // Unique key collision safe handling
    return db
      .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
      .findOne({ userId, eventKey });
  }
}

/**
 * Fetches recent in-app notifications for the user.
 */
export async function getUserSubscriptionNotifications(
  userId: string
): Promise<SubscriptionNotificationDocument[]> {
  const db = await getDatabase();
  return db
    .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
    .find({ userId })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
}

/**
 * Marks an in-app notification as read.
 */
export async function markSubscriptionNotificationRead(
  notificationId: string,
  userId: string
): Promise<boolean> {
  const db = await getDatabase();
  try {
    const res = await db
      .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
      .updateOne(
        { _id: new ObjectId(notificationId), userId },
        { $set: { isRead: true } }
      );
    return res.modifiedCount > 0;
  } catch {
    return false;
  }
}

/**
 * Enables or disables subscription auto-renewal.
 */
export async function toggleSubscriptionAutoRenew(
  userId: string,
  enable: boolean
): Promise<{ success: boolean; subscription: UserSubscriptionDocument | null; message: string }> {
  const db = await getDatabase();
  const now = new Date();

  const sub = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .findOne({ userId });

  if (!sub || sub.plan === "free") {
    return {
      success: false,
      subscription: sub,
      message: "Only active paid subscriptions support recurring auto-renewal configuration.",
    };
  }

  if (enable) {
    await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
      { userId },
      {
        $set: {
          autoRenew: true,
          cancelAtPeriodEnd: false,
          renewalDate: sub.currentPeriodEnd,
          updatedAt: now,
        },
      }
    );

    const updated = await db
      .collection<UserSubscriptionDocument>("userSubscriptions")
      .findOne({ userId });

    await recordSubscriptionNotification({
      userId,
      type: "renewal_success",
      title: "Auto-Renewal Enabled",
      message: `Automatic renewal has been enabled for your Streamly ${sub.planName || sub.plan} plan. Your next renewal is scheduled on ${new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN")}.`,
      eventKey: `${userId}_autorenew_enabled_${Date.now()}`,
    });

    return {
      success: true,
      subscription: updated,
      message: "Auto-renewal has been enabled successfully.",
    };
  } else {
    const updated = await cancelSubscriptionAutoRenew(userId);

    await recordSubscriptionNotification({
      userId,
      type: "cancellation",
      title: "Auto-Renewal Cancelled",
      message: `Automatic renewal has been turned off for your Streamly ${sub.planName || sub.plan} plan. You retain full tier privileges until ${new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN")}.`,
      eventKey: `${userId}_cancellation_${sub.currentPeriodEnd.toISOString()}`,
    });

    return {
      success: true,
      subscription: updated,
      message: "Auto-renewal has been disabled. Your active benefits remain until the end of your billing cycle.",
    };
  }
}

export interface ProcessExpiriesResult {
  processedCount: number;
  downgradedCount: number;
  upcomingRemindersCount: number;
  errors: string[];
}

/**
 * Automated Subscription Expiry & Maintenance Job.
 * - Runs reliably on schedule independently of client browsing.
 * - Downgrades expired paid subscriptions to Free (or scheduled lower tier).
 * - Restores Free plan download quotas and restrictions.
 * - Never deletes or affects user videos, comments, watch history, or billing records.
 * - Dispatches advance renewal reminders for plans expiring within 3 days.
 * - Idempotent execution: safe to run repeatedly.
 */
export async function processSubscriptionExpiries(): Promise<ProcessExpiriesResult> {
  const db = await getDatabase();
  const now = new Date();
  const result: ProcessExpiriesResult = {
    processedCount: 0,
    downgradedCount: 0,
    upcomingRemindersCount: 0,
    errors: [],
  };

  // 1. Process expired subscriptions: active paid plans where currentPeriodEnd <= now
  const expiredSubs = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .find({
      status: "active",
      plan: { $ne: "free" },
      currentPeriodEnd: { $lte: now },
    })
    .toArray();

  for (const sub of expiredSubs) {
    try {
      result.processedCount++;
      const oldPlan = sub.plan;
      const oldPlanName = sub.planName || SUBSCRIPTION_PLANS[oldPlan]?.name || oldPlan;

      // When a paid subscription expires, automatically downgrade the user to the Free plan
      const targetPlan: SubscriptionPlan = "free";
      const targetPlanCfg = SUBSCRIPTION_PLANS.free;

      // Update user subscription document
      await db.collection<UserSubscriptionDocument>("userSubscriptions").updateOne(
        { _id: sub._id },
        {
          $set: {
            plan: "free",
            planName: targetPlanCfg.name,
            status: "expired",
            autoRenew: false,
            cancelAtPeriodEnd: false,
            scheduledDowngrade: null,
            renewalDate: null,
            updatedAt: now,
          },
        }
      );

      // Restore download quota to target plan limit
      await getOrCreateUserQuota(sub.userId, targetPlan);

      // Record in-app notification
      const eventKey = `${sub.userId}_downgraded_${sub.currentPeriodEnd.toISOString()}`;
      await recordSubscriptionNotification({
        userId: sub.userId,
        type: "expiry_downgrade",
        title: `Subscription Expired: Streamly ${oldPlanName}`,
        message: `Your ${oldPlanName} subscription expired on ${new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN")}. Your account has transitioned to the ${targetPlanCfg.name} tier. All your uploads, watch history, and data remain completely preserved.`,
        data: {
          previousPlan: oldPlan,
          newPlan: targetPlan,
          expiryDate: sub.currentPeriodEnd,
        },
        eventKey,
      });

      // Dispatch expiry email to verified Firebase email
      const lastBilling = await db
        .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
        .findOne({ userId: sub.userId, status: "paid" }, { sort: { createdAt: -1 } });

      const verifiedUser = await getVerifiedFirebaseUser(sub.userId);
      const recipientEmail = verifiedUser?.email || lastBilling?.customerEmail || null;
      const recipientName =
        verifiedUser?.name ||
        lastBilling?.customerName ||
        (recipientEmail ? recipientEmail.split("@")[0] : null);

      if (recipientEmail) {
        sendSubscriptionExpiryDowngradeEmail({
          userId: sub.userId,
          customerName: recipientName,
          customerEmail: recipientEmail,
          plan: oldPlan,
          planName: oldPlanName,
          amount: sub.amount || 0,
          currency: sub.currency || "INR",
          expiryDate: sub.currentPeriodEnd,
        }).catch((err) =>
          console.error("[Email Notification Error] Expiry email failed:", err)
        );
      }

      result.downgradedCount++;
    } catch (err) {
      result.errors.push(`Error processing user ${sub.userId}: ${(err as Error).message}`);
    }
  }

  // 2. Upcoming expiry reminders (advance notice 3 days before expiry)
  const in3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const expiringSoonSubs = await db
    .collection<UserSubscriptionDocument>("userSubscriptions")
    .find({
      status: "active",
      plan: { $ne: "free" },
      currentPeriodEnd: { $gt: now, $lte: in3Days },
    })
    .toArray();

  for (const sub of expiringSoonSubs) {
    try {
      const expiryDateStr = new Date(sub.currentPeriodEnd).toISOString().slice(0, 10);
      const reminderKey = `${sub.userId}_upcoming_expiry_${expiryDateStr}`;

      const alreadyNotified = await db
        .collection<SubscriptionNotificationDocument>("subscriptionNotifications")
        .findOne({ userId: sub.userId, eventKey: reminderKey });

      if (!alreadyNotified) {
        const planName = sub.planName || SUBSCRIPTION_PLANS[sub.plan]?.name || sub.plan;
        await recordSubscriptionNotification({
          userId: sub.userId,
          type: "upcoming_expiry",
          title: `Subscription Expiring Soon: Streamly ${planName}`,
          message: `Your ${planName} subscription expires on ${new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN")}. ${
            sub.autoRenew
              ? "Auto-renewal is active."
              : "Renew today to maintain 4K streaming and high download quota without disruption."
          }`,
          data: {
            plan: sub.plan,
            expiryDate: sub.currentPeriodEnd,
            autoRenew: sub.autoRenew,
          },
          eventKey: reminderKey,
        });

        const lastBilling = await db
          .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
          .findOne({ userId: sub.userId, status: "paid" }, { sort: { createdAt: -1 } });

        const verifiedUser = await getVerifiedFirebaseUser(sub.userId);
        const recipientEmail = verifiedUser?.email || lastBilling?.customerEmail || null;
        const recipientName =
          verifiedUser?.name ||
          lastBilling?.customerName ||
          (recipientEmail ? recipientEmail.split("@")[0] : null);

        if (recipientEmail) {
          sendSubscriptionUpcomingExpiryEmail({
            userId: sub.userId,
            customerName: recipientName,
            customerEmail: recipientEmail,
            plan: sub.plan,
            planName,
            amount: sub.amount || 0,
            currency: sub.currency || "INR",
            expiryDate: sub.currentPeriodEnd,
            autoRenew: Boolean(sub.autoRenew),
          }).catch((err) =>
            console.error("[Email Notification Error] Upcoming expiry email failed:", err)
          );
        }

        result.upcomingRemindersCount++;
      }
    } catch (err) {
      result.errors.push(`Error creating upcoming reminder for ${sub.userId}: ${(err as Error).message}`);
    }
  }

  return result;
}

/**
 * Centralized Entitlements & Access Control Utilities.
 * Determines feature permissions according to the active plan.
 */
export function getPlanConfig(plan: SubscriptionPlan): SubscriptionPlanConfig {
  return SUBSCRIPTION_PLANS[plan] || SUBSCRIPTION_PLANS.free;
}

export function getAllPlansConfig(): SubscriptionPlanConfig[] {
  return [
    SUBSCRIPTION_PLANS.free,
    SUBSCRIPTION_PLANS.bronze,
    SUBSCRIPTION_PLANS.silver,
    SUBSCRIPTION_PLANS.gold,
  ];
}

export async function getUserEntitlements(userId: string) {
  const activeSub = await getUserActiveSubscription(userId);
  const planCfg = getPlanConfig(activeSub.plan);

  return {
    userId,
    plan: activeSub.plan,
    planName: planCfg.name,
    tierLevel: planCfg.tierLevel,
    isActive: activeSub.isActive,
    features: planCfg.features,
    limits: {
      dailyDownloadLimit: planCfg.features.dailyDownloadLimit,
      maxDevices: planCfg.features.maxDevices,
      watchTimeLimitMinutes: planCfg.features.watchTimeLimitMinutes,
    },
    permissions: {
      canStream4K: planCfg.features.maxStreamingQuality === "4K",
      canStream1440p: ["1440p", "4K"].includes(planCfg.features.maxStreamingQuality),
      canStream1080p: ["1080p", "1440p", "4K"].includes(planCfg.features.maxStreamingQuality),
      hasPremiumVideoAccess: planCfg.features.hasPremiumVideoAccess,
      isAdFree: planCfg.features.isAdFree,
      hasCourseAccess: planCfg.features.hasExclusiveCourseAccess,
      hasPriorityContent: planCfg.features.hasPriorityContentAccess,
      hasBackgroundPlayback: planCfg.features.backgroundPlayback,
    },
  };
}

export function canAccessQuality(userPlan: SubscriptionPlan, requestedQuality: string): boolean {
  const qualityLevels: Record<string, number> = {
    "360p": 1,
    "480p": 2,
    "720p": 3,
    "1080p": 4,
    "1440p": 5,
    "4k": 6,
    "4K": 6,
    "2160p": 6,
  };
  const planMax = SUBSCRIPTION_PLANS[userPlan]?.features.maxStreamingQuality || "720p";
  const userLevel = qualityLevels[planMax] || 3;
  const requestedLevel = qualityLevels[requestedQuality] || 3;
  return userLevel >= requestedLevel;
}

export function canAccessPremiumVideo(userPlan: SubscriptionPlan): boolean {
  return SUBSCRIPTION_PLANS[userPlan]?.features.hasPremiumVideoAccess ?? false;
}

export function isAdFreeEligible(userPlan: SubscriptionPlan): boolean {
  return SUBSCRIPTION_PLANS[userPlan]?.features.isAdFree ?? false;
}

export function canAccessCourses(userPlan: SubscriptionPlan): boolean {
  return SUBSCRIPTION_PLANS[userPlan]?.features.hasExclusiveCourseAccess ?? false;
}

export function getWatchTimeLimitMinutes(userPlan: SubscriptionPlan): number | null {
  return SUBSCRIPTION_PLANS[userPlan]?.features.watchTimeLimitMinutes ?? 180;
}

/**
 * Fetches or initializes the user's download quota for the current Asia/Kolkata day period.
 * Automatically resets the quota if the current time has crossed into a new day.
 */
export async function getOrCreateUserQuota(
  userId: string,
  planOverride?: SubscriptionPlan
): Promise<DownloadQuotaDocument> {
  const db = await getDatabase();
  const now = new Date();
  const { periodStart, resetAt } = getKolkataDayBounds(now);

  // Determine user active plan if not provided
  let plan = planOverride;
  if (!plan) {
    const sub = await getUserActiveSubscription(userId);
    plan = sub.plan;
  }

  const dailyLimit = SUBSCRIPTION_PLANS[plan].dailyDownloadLimit;

  const existing = await db
    .collection<DownloadQuotaDocument>("downloadQuotas")
    .findOne({ userId });

  // If no record exists, or if the stored quota period is before today's start in Asia/Kolkata, reset!
  if (!existing || new Date(existing.quotaPeriodStart).getTime() < periodStart.getTime()) {
    await db.collection<DownloadQuotaDocument>("downloadQuotas").updateOne(
      { userId },
      {
        $set: {
          plan,
          dailyLimit,
          completedDownloads: 0,
          remainingQuota: dailyLimit,
          quotaPeriodStart: periodStart,
          quotaResetAt: resetAt,
          lastUpdated: now,
        },
      },
      { upsert: true }
    );

    const doc = await db
      .collection<DownloadQuotaDocument>("downloadQuotas")
      .findOne({ userId });
    return doc!;
  }

  // If the user's plan changed during the current period, update the limit and remaining quota
  if (existing.plan !== plan) {
    const updatedRemaining = Math.max(0, dailyLimit - existing.completedDownloads);
    await db.collection<DownloadQuotaDocument>("downloadQuotas").updateOne(
      { userId },
      {
        $set: {
          plan,
          dailyLimit,
          remainingQuota: updatedRemaining,
          lastUpdated: now,
        },
      }
    );
    existing.plan = plan;
    existing.dailyLimit = dailyLimit;
    existing.remainingQuota = updatedRemaining;
  }

  return existing;
}

/**
 * Basic user agent parser to extract client browser, device type, and OS for audit records.
 */
export function parseClientDeviceInfo(userAgent: string | null | undefined): {
  browser: string;
  device: string;
} {
  if (!userAgent || typeof userAgent !== "string") {
    return { browser: "Unknown", device: "Desktop" };
  }

  const ua = userAgent.toLowerCase();

  // Device determination
  let device = "Desktop";
  if (/mobile|android|iphone|ipod|blackberry|iemobile|opera mini/i.test(ua)) {
    device = "Mobile";
  } else if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) {
    device = "Tablet";
  }

  // Browser determination
  let browser = "Other";
  if (ua.includes("edg/")) {
    browser = "Microsoft Edge";
  } else if (ua.includes("chrome") && !ua.includes("edg")) {
    browser = "Google Chrome";
  } else if (ua.includes("firefox")) {
    browser = "Mozilla Firefox";
  } else if (ua.includes("safari") && !ua.includes("chrome")) {
    browser = "Apple Safari";
  } else if (ua.includes("opera") || ua.includes("opr/")) {
    browser = "Opera";
  }

  return { browser, device };
}

/**
 * Maximum registered devices allowed simultaneously per subscription tier.
 */
export const DEVICE_LIMITS_BY_PLAN: Record<SubscriptionPlan, number> = {
  free: 1,
  bronze: 2,
  silver: 3,
  gold: 5,
};

export interface VerifyDeviceParams {
  userId: string;
  deviceId?: string;
  deviceName?: string;
  browser?: string;
  device?: string;
  ipAddress?: string;
  plan: SubscriptionPlan;
}

export interface VerifyDeviceResult {
  allowed: boolean;
  error?: string;
  deviceCount: number;
  deviceLimit: number;
  registeredDevice?: UserDeviceDocument;
}

/**
 * Verifies or registers a client device according to subscription plan limits.
 * Avoids invasive fingerprinting by using a persistent client UUID token + User-Agent parsing.
 */
export async function verifyAndRegisterDevice({
  userId,
  deviceId,
  deviceName,
  browser = "Other",
  device = "Desktop",
  ipAddress,
  plan,
}: VerifyDeviceParams): Promise<VerifyDeviceResult> {
  const db = await getDatabase();
  const limit = DEVICE_LIMITS_BY_PLAN[plan] || 1;
  const now = new Date();

  // If no deviceId provided, we treat as default device token derived from userId
  const safeDeviceId = deviceId && deviceId.trim() ? deviceId.trim() : `default_${userId}`;
  const safeDeviceName = deviceName && deviceName.trim() ? deviceName.trim() : `${browser} on ${device}`;

  // Check if device is already registered for this user
  const existingDevice = await db
    .collection<UserDeviceDocument>("userDevices")
    .findOne({ userId, deviceId: safeDeviceId });

  if (existingDevice) {
    // Update lastActiveAt and ipAddress
    await db.collection<UserDeviceDocument>("userDevices").updateOne(
      { _id: existingDevice._id },
      { $set: { lastActiveAt: now, ...(ipAddress ? { ipAddress } : {}) } }
    );

    const deviceCount = await db
      .collection<UserDeviceDocument>("userDevices")
      .countDocuments({ userId });

    return {
      allowed: true,
      deviceCount,
      deviceLimit: limit,
      registeredDevice: {
        ...existingDevice,
        lastActiveAt: now,
      },
    };
  }

  // Count registered devices for this user
  const currentCount = await db
    .collection<UserDeviceDocument>("userDevices")
    .countDocuments({ userId });

  if (currentCount >= limit) {
    const planName = SUBSCRIPTION_PLANS[plan]?.name || plan;
    return {
      allowed: false,
      error: `Device limit reached for your ${planName} plan (${limit} device${limit > 1 ? "s" : ""}). Deregister an inactive device from your Downloads settings or upgrade your plan.`,
      deviceCount: currentCount,
      deviceLimit: limit,
    };
  }

  // Register new device
  const newDevice: UserDeviceDocument = {
    _id: new ObjectId(),
    userId,
    deviceId: safeDeviceId,
    deviceName: safeDeviceName,
    deviceType: (device as "Desktop" | "Mobile" | "Tablet") || "Desktop",
    browser,
    ipAddress,
    registeredAt: now,
    lastActiveAt: now,
  };

  await db.collection<UserDeviceDocument>("userDevices").insertOne(newDevice);

  return {
    allowed: true,
    deviceCount: currentCount + 1,
    deviceLimit: limit,
    registeredDevice: newDevice,
  };
}

/**
 * Retrieves all registered devices for a user.
 */
export async function getUserRegisteredDevices(userId: string): Promise<UserDeviceDocument[]> {
  const db = await getDatabase();
  return db
    .collection<UserDeviceDocument>("userDevices")
    .find({ userId })
    .sort({ lastActiveAt: -1 })
    .toArray();
}

/**
 * Deregisters a device belonging to the user.
 */
export async function removeUserDevice(
  userId: string,
  deviceId: string
): Promise<{ success: boolean; deletedCount: number }> {
  const db = await getDatabase();
  const res = await db
    .collection<UserDeviceDocument>("userDevices")
    .deleteOne({ userId, deviceId });

  return {
    success: res.deletedCount > 0,
    deletedCount: res.deletedCount,
  };
}
