"use client";

import React, { useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";
import type {
  SubscriptionPlan,
  BillingPeriod,
  SubscriptionPlanConfig,
} from "@/lib/subscription";
import RazorpayCheckoutModal from "./RazorpayCheckoutModal";
import InvoiceViewModal from "./InvoiceViewModal";

export interface UserSubscriptionData {
  plan: SubscriptionPlan;
  planName: string;
  status: string;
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
    requestedAt: string;
    effectiveDate: string;
  } | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  renewalDate?: string | null;
  daysRemaining?: number | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  invoiceNumber?: string | null;
  paymentStatus?: string | null;
}

export interface QuotaInfoData {
  plan: SubscriptionPlan;
  dailyLimit: number;
  completedToday: number;
  remainingQuota: number;
  quotaPeriodStart: string;
  quotaResetAt: string;
  timezone: string;
}

export interface BillingRecordData {
  id: string;
  invoiceNumber: string;
  plan: string;
  planName: string;
  billingPeriod: string;
  amount: number;
  currency: string;
  status: string;
  startDate?: string | null;
  expiryDate?: string | null;
  failureReason?: string | null;
  paidAt?: string | null;
  createdAt: string;
  invoiceUrl?: string | null;
}

export interface SubscriptionNotificationData {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  data?: Record<string, unknown> | null;
}

interface SubscriptionDashboardViewProps {
  subscription: UserSubscriptionData;
  quota: QuotaInfoData;
  billingHistory: BillingRecordData[];
  availablePlans: SubscriptionPlanConfig[];
  notifications?: SubscriptionNotificationData[];
  onOpenComparePlans: () => void;
  onRefresh?: () => void;
}

function formatDate(isoString?: string | null): string {
  if (!isoString) return "—";
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return isoString;
  }
}

export default function SubscriptionDashboardView({
  subscription,
  quota,
  billingHistory,
  availablePlans,
  notifications = [],
  onOpenComparePlans,
  onRefresh,
}: SubscriptionDashboardViewProps) {
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    actionType: "upgrade" | "downgrade" | "renew" | "cancel";
    targetPlan: SubscriptionPlanConfig | null;
  }>({
    isOpen: false,
    actionType: "upgrade",
    targetPlan: null,
  });

  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [autoRenewLoading, setAutoRenewLoading] = useState(false);
  const [autoRenewFeedback, setAutoRenewFeedback] = useState<string | null>(null);

  async function handleToggleAutoRenew(enable: boolean) {
    setAutoRenewLoading(true);
    setAutoRenewFeedback(null);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Authentication required.");
      const token = await user.getIdToken();
      const res = await fetch("/api/subscription/toggle-auto-renew", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: enable }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update auto-renewal.");
      setAutoRenewFeedback(data.message || "Updated successfully.");
      if (onRefresh) onRefresh();
    } catch (err) {
      setAutoRenewFeedback((err as Error).message);
    } finally {
      setAutoRenewLoading(false);
    }
  }

  const currentPlanCfg =
    availablePlans.find((p) => p.id === subscription.plan) || availablePlans[0];

  // Tier Theme Styles
  const tierBadges: Record<SubscriptionPlan, { bg: string; text: string; border: string; gradient: string }> = {
    free: {
      bg: "bg-zinc-100 dark:bg-zinc-800",
      text: "text-zinc-700 dark:text-zinc-300",
      border: "border-zinc-300 dark:border-zinc-700",
      gradient: "from-zinc-500 to-zinc-700",
    },
    bronze: {
      bg: "bg-amber-100 dark:bg-amber-950/40",
      text: "text-amber-800 dark:text-amber-400",
      border: "border-amber-300 dark:border-amber-800",
      gradient: "from-amber-600 to-orange-700",
    },
    silver: {
      bg: "bg-blue-100 dark:bg-blue-950/40",
      text: "text-blue-800 dark:text-blue-300",
      border: "border-blue-300 dark:border-blue-700",
      gradient: "from-blue-600 to-indigo-600",
    },
    gold: {
      bg: "bg-yellow-100 dark:bg-yellow-950/40",
      text: "text-yellow-900 dark:text-yellow-400",
      border: "border-yellow-400 dark:border-yellow-700",
      gradient: "from-yellow-500 to-amber-600",
    },
  };

  const currentTheme = tierBadges[subscription.plan] || tierBadges.free;

  // Quota percentage
  const quotaUsedPct = Math.min(
    100,
    Math.round((quota.completedToday / Math.max(1, quota.dailyLimit)) * 100)
  );

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Top Welcome & Summary Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-bold text-red-600 dark:bg-red-950/60 dark:text-red-400">
              MEMBERSHIP DASHBOARD
            </span>
          </div>
          <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-zinc-900 dark:text-white">
            Subscription & Benefits Overview
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Monitor your active membership, daily download quota, unlocked features, and verified billing history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenComparePlans}
            className="cursor-pointer rounded-2xl border border-zinc-300 bg-white px-4 py-2.5 text-xs font-bold text-zinc-800 transition hover:bg-zinc-100 active:scale-95 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700 shadow-xs"
          >
            Compare All Plans
          </button>

          {subscription.plan !== "gold" && (
            <button
              type="button"
              onClick={() => {
                const nextTier =
                  subscription.plan === "free"
                    ? availablePlans.find((p) => p.id === "silver") || availablePlans[2]
                    : availablePlans.find((p) => p.id === "gold") || availablePlans[3];
                setModalState({
                  isOpen: true,
                  actionType: "upgrade",
                  targetPlan: nextTier,
                });
              }}
              className="cursor-pointer rounded-2xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-red-600/20 transition hover:bg-red-700 active:scale-95"
            >
              Upgrade Membership
            </button>
          )}
        </div>
      </div>

      {/* Scheduled Downgrade Notice */}
      {subscription.scheduledDowngrade && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200 flex items-start gap-3">
          <span className="text-lg">⏳</span>
          <div>
            <p className="font-bold">Scheduled Downgrade: {subscription.scheduledDowngrade.targetPlanName}</p>
            <p className="mt-0.5 leading-relaxed">
              Your subscription is scheduled to transition to the {subscription.scheduledDowngrade.targetPlanName} tier on {formatDate(subscription.scheduledDowngrade.effectiveDate)}. Your active {subscription.planName} tier perks remain fully accessible until then.
            </p>
          </div>
        </div>
      )}

      {/* Auto-Renewal Cancelled Notice */}
      {subscription.cancelAtPeriodEnd && !subscription.scheduledDowngrade && (
        <div className="rounded-2xl border border-zinc-300 bg-zinc-50 p-4 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-200 flex items-start gap-3">
          <span className="text-lg">ℹ️</span>
          <div>
            <p className="font-bold">Auto-Renewal Cancelled</p>
            <p className="mt-0.5 leading-relaxed">
              Your subscription will not renew automatically. You will continue to have full access to your {subscription.planName} benefits until {formatDate(subscription.currentPeriodEnd)}.
            </p>
          </div>
        </div>
      )}

      {/* Auto-Renew Feedback Toast */}
      {autoRenewFeedback && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-900 dark:border-blue-900/40 dark:bg-blue-950/20 dark:text-blue-200 flex items-center justify-between">
          <span>{autoRenewFeedback}</span>
          <button
            type="button"
            onClick={() => setAutoRenewFeedback(null)}
            className="cursor-pointer font-bold text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400"
          >
            ✕
          </button>
        </div>
      )}

      {/* Upcoming Expiry Notice (Within 3 Days) */}
      {subscription.plan !== "free" &&
        subscription.daysRemaining !== null &&
        subscription.daysRemaining !== undefined &&
        subscription.daysRemaining <= 3 &&
        !subscription.isExpired && (
          <div className="rounded-2xl border border-amber-400 bg-amber-500/10 p-4 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="text-xl">⚠️</span>
              <div>
                <p className="font-bold text-amber-300">
                  Subscription Expiring in {subscription.daysRemaining} Day{subscription.daysRemaining === 1 ? "" : "s"}
                </p>
                <p className="mt-0.5 text-zinc-300 leading-relaxed">
                  Your Streamly {subscription.planName} tier expires on {formatDate(subscription.currentPeriodEnd)}.
                  {subscription.autoRenew
                    ? " Recurring payment is scheduled to renew automatically."
                    : " Auto-renewal is disabled. Renew today to maintain 4K quality and elevated download quotas."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setModalState({
                  isOpen: true,
                  actionType: "renew",
                  targetPlan: currentPlanCfg,
                })
              }
              className="shrink-0 cursor-pointer rounded-xl bg-amber-500 hover:bg-amber-600 px-4 py-2 text-xs font-bold text-black transition active:scale-95 shadow-sm"
            >
              Renew Membership
            </button>
          </div>
        )}

      {/* Primary KPI Cards Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {/* Card 1: Active Membership Tier */}
        <div className="relative overflow-hidden rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
          <div className="flex items-start justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Active Plan
              </span>
              <div className="mt-1.5 flex items-center gap-2">
                <h2 className="text-2xl font-black text-zinc-900 dark:text-white">
                  Streamly {subscription.planName}
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase border ${currentTheme.border} ${currentTheme.bg} ${currentTheme.text}`}
                >
                  {subscription.cancelAtPeriodEnd ? "Cancels Soon" : subscription.status}
                </span>
              </div>
            </div>

            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${currentTheme.gradient} text-white font-black shadow-md`}
            >
              {subscription.plan.charAt(0).toUpperCase()}
            </div>
          </div>

          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-snug">
            {currentPlanCfg?.description}
          </p>

          <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Billing Cycle:</span>
              <span className="font-bold text-zinc-800 dark:text-zinc-200 capitalize">
                {subscription.billingPeriod} (₹{subscription.amount} {subscription.currency})
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-zinc-500">Auto-Renewal:</span>
              <div className="flex items-center gap-2">
                <span
                  className={`font-semibold ${
                    subscription.autoRenew
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {subscription.autoRenew ? "Enabled" : "Disabled"}
                </span>
                {subscription.plan !== "free" && (
                  <button
                    type="button"
                    onClick={() => handleToggleAutoRenew(!subscription.autoRenew)}
                    disabled={autoRenewLoading}
                    className="cursor-pointer rounded-lg bg-zinc-100 px-2 py-0.5 text-[11px] font-bold text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 transition disabled:opacity-50"
                  >
                    {autoRenewLoading
                      ? "..."
                      : subscription.autoRenew
                      ? "Turn Off"
                      : "Turn On"}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center gap-2">
            {subscription.plan !== "free" && !subscription.cancelAtPeriodEnd && (
              <button
                type="button"
                onClick={() =>
                  setModalState({
                    isOpen: true,
                    actionType: "cancel",
                    targetPlan: currentPlanCfg,
                  })
                }
                className="cursor-pointer text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
              >
                Cancel Auto-Renewal
              </button>
            )}
            <button
              type="button"
              onClick={onOpenComparePlans}
              className="ml-auto text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              Switch Plan →
            </button>
          </div>
        </div>

        {/* Card 2: Validity & Renewal */}
        <div className="relative overflow-hidden rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Validity & Expiry
          </span>
          <div className="mt-1.5 flex items-baseline gap-2">
            <h3 className="text-2xl font-black text-zinc-900 dark:text-white">
              {subscription.plan === "free"
                ? "Lifetime Free"
                : subscription.daysRemaining !== null && subscription.daysRemaining !== undefined
                ? `${subscription.daysRemaining} Days`
                : "Active"}
            </h3>
            {subscription.plan !== "free" && subscription.daysRemaining !== null && (
              <span className="text-xs text-zinc-500">remaining</span>
            )}
          </div>

          <div className="mt-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Start Date:</span>
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                {subscription.currentPeriodStart ? formatDate(subscription.currentPeriodStart) : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Expiry Date:</span>
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                {subscription.plan === "free"
                  ? "Permanent / No Expiration"
                  : subscription.currentPeriodEnd
                  ? formatDate(subscription.currentPeriodEnd)
                  : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Next Renewal:</span>
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                {subscription.plan === "free"
                  ? "N/A"
                  : subscription.autoRenew && subscription.renewalDate
                  ? formatDate(subscription.renewalDate)
                  : "Manual Renewal"}
              </span>
            </div>
          </div>

          <div className="mt-6 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <button
              type="button"
              onClick={() =>
                setModalState({
                  isOpen: true,
                  actionType: subscription.plan === "free" ? "upgrade" : "renew",
                  targetPlan: currentPlanCfg,
                })
              }
              className="w-full cursor-pointer rounded-xl bg-zinc-100 py-2 text-center text-xs font-bold text-zinc-800 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {subscription.plan === "free" ? "Upgrade to Paid Plan" : "Renew Subscription"}
            </button>
          </div>
        </div>

        {/* Card 3: Daily Download Quota */}
        <div className="relative overflow-hidden rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
          <div className="flex items-start justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Daily Download Quota
              </span>
              <div className="mt-1.5 flex items-baseline gap-2">
                <h3 className="text-2xl font-black text-zinc-900 dark:text-white">
                  {quota.remainingQuota}
                </h3>
                <span className="text-xs text-zinc-500">
                  of {quota.dailyLimit} remaining today
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-400">
              IST Midnight Reset
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-4">
            <div className="flex justify-between text-[11px] text-zinc-500 mb-1">
              <span>{quota.completedToday} completed today</span>
              <span>{quotaUsedPct}% used</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div
                className={`h-full transition-all duration-300 ${
                  quotaUsedPct >= 100
                    ? "bg-red-500"
                    : quotaUsedPct >= 70
                    ? "bg-amber-500"
                    : "bg-emerald-500"
                }`}
                style={{ width: `${quotaUsedPct}%` }}
              />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-zinc-500">
            <span>Next reset at:</span>
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              00:00:00 Asia/Kolkata
            </span>
          </div>

          <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800 flex items-center justify-between">
            <Link
              href="/downloads"
              className="text-xs font-semibold text-red-600 hover:underline dark:text-red-400"
            >
              View Downloaded Videos & Devices →
            </Link>
          </div>
        </div>
      </div>

      {/* Current Plan Benefits & Unlocked Features */}
      <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div>
            <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
              Unlocked Features & Entitlements
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Features active on your Streamly {subscription.planName} tier
            </p>
          </div>

          <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            Tier Level: {currentPlanCfg?.tierLevel} of 3
          </span>
        </div>

        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Quality */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <line x1="8" y1="21" x2="16" y2="21" />
                  <line x1="12" y1="17" x2="12" y2="21" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Streaming Quality</p>
                <p className="text-xs text-zinc-500 font-semibold">{currentPlanCfg?.features.maxStreamingQuality}</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Max resolution supported on all devices
            </p>
          </div>

          {/* Ad-Free */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Ad-Free Experience</p>
                <p className="text-xs text-zinc-500 font-semibold">
                  {currentPlanCfg?.features.isAdFree ? "100% Ad-Free" : "Standard Ads"}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              {currentPlanCfg?.features.isAdFree ? "Zero interruptions on videos" : "Upgrade to Silver for ad-free"}
            </p>
          </div>

          {/* Premium Videos */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Premium Content</p>
                <p className="text-xs text-zinc-500 font-semibold">
                  {currentPlanCfg?.features.hasPremiumVideoAccess ? "Unlocked" : "Locked (Silver+)"}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Access to exclusive creator productions
            </p>
          </div>

          {/* Masterclasses & Courses */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-purple-500/10 text-purple-600 dark:bg-purple-500/15 dark:text-purple-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                  <path d="M6 12v5c3 3 9 3 12 0v-5" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Creator Courses</p>
                <p className="text-xs text-zinc-500 font-semibold">
                  {currentPlanCfg?.features.hasExclusiveCourseAccess ? "Full Access" : "Locked (Silver+)"}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Exclusive masterclasses and tutorials
            </p>
          </div>

          {/* Watch Time */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Watch Time Limit</p>
                <p className="text-xs text-zinc-500 font-semibold">{currentPlanCfg?.features.watchTimeLimit}</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Daily playback duration allotment
            </p>
          </div>

          {/* Priority Content */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" />
                  <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" />
                  <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
                  <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Early Access</p>
                <p className="text-xs text-zinc-500 font-semibold">
                  {currentPlanCfg?.features.hasPriorityContentAccess ? "24h Early Access" : "Standard Release"}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Watch premiere drops before everyone else
            </p>
          </div>

          {/* Registered Devices */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-500/10 text-teal-600 dark:bg-teal-500/15 dark:text-teal-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                  <line x1="12" y1="18" x2="12.01" y2="18" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Active Devices</p>
                <p className="text-xs text-zinc-500 font-semibold">{currentPlanCfg?.features.maxDevices} Devices</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              Manage in Download Settings
            </p>
          </div>

          {/* Streaming Bandwidth */}
          <div className="rounded-2xl border border-zinc-100 bg-zinc-50/70 p-4 dark:border-zinc-800/60 dark:bg-zinc-900/40">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">Streaming Priority</p>
                <p className="text-xs text-zinc-500 font-semibold">{currentPlanCfg?.features.streamingPriority}</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-400">
              High-bandwidth dedicated CDN routing
            </p>
          </div>
        </div>
      </div>

      {/* Subscription Notifications & Alerts Feed */}
      <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-200 bg-zinc-50/70 px-6 py-5 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                Subscription Activity & Notifications
              </h3>
              {notifications.some((n) => !n.isRead) && (
                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-bold text-red-600 dark:bg-red-950/60 dark:text-red-400">
                  New Updates
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Real-time updates for activations, renewals, scheduled downgrades, and upcoming expiry schedules
            </p>
          </div>
        </div>

        {notifications && notifications.length > 0 ? (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {notifications.slice(0, 6).map((notif) => {
              const badgeStyle =
                notif.type === "activation" || notif.type === "renewal_success"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400"
                  : notif.type === "upcoming_expiry" || notif.type === "expiry_downgrade"
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400"
                  : notif.type === "renewal_failed"
                  ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-400"
                  : "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-400";

              return (
                <div
                  key={notif.id}
                  className="p-4 sm:px-6 hover:bg-zinc-50/60 dark:hover:bg-zinc-800/30 transition flex items-start gap-3.5"
                >
                  <div className="mt-0.5 shrink-0">
                    <span
                      className={`inline-block rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${badgeStyle}`}
                    >
                      {notif.type.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                        {notif.title}
                      </p>
                      <span className="text-[11px] text-zinc-400 shrink-0">
                        {formatDate(notif.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      {notif.message}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-zinc-400">
            <p className="font-semibold text-zinc-600 dark:text-zinc-300">
              No subscription notifications yet.
            </p>
            <p className="mt-1">
              Lifecycle alerts for verified purchases, renewals, and expiration schedules will appear here.
            </p>
          </div>
        )}
      </div>

      {/* Subscription Billing History Section */}
      <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-200 bg-zinc-50/70 px-6 py-5 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                Billing & Payment History
              </h3>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
                Verified Transactions
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Verified Razorpay transactions, downloadable GST tax invoices, and renewal records
            </p>
          </div>
        </div>

        {billingHistory && billingHistory.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-100/50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/40">
                  <th className="py-3 pl-6 pr-4 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Invoice #</th>
                  <th className="px-4 py-3 font-semibold">Plan</th>
                  <th className="px-4 py-3 font-semibold">Period</th>
                  <th className="px-4 py-3 font-semibold">Amount</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="py-3 pl-4 pr-6 font-semibold text-right">Tax Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {billingHistory.map((rec) => (
                  <tr key={rec.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                    <td className="py-3 pl-6 pr-4 text-zinc-900 dark:text-zinc-100 font-medium">
                      {formatDate(rec.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-zinc-500 font-mono text-[11px]">
                      {rec.invoiceNumber}
                    </td>
                    <td className="px-4 py-3 font-bold capitalize text-zinc-800 dark:text-zinc-200">
                      {rec.planName || rec.plan}
                    </td>
                    <td className="px-4 py-3 capitalize text-zinc-600 dark:text-zinc-400">
                      {rec.billingPeriod}
                    </td>
                    <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-zinc-100">
                      ₹{rec.amount} {rec.currency}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          rec.status === "paid"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400"
                            : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-400"
                        }`}
                      >
                        {rec.status}
                      </span>
                    </td>
                    <td className="py-3 pl-4 pr-6 text-right">
                      {rec.status === "paid" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveInvoiceId(rec.invoiceNumber);
                            setIsInvoiceModalOpen(true);
                          }}
                          className="cursor-pointer font-bold text-red-600 hover:underline dark:text-red-400 text-xs"
                        >
                          View Invoice →
                        </button>
                      ) : (
                        <span className="text-[11px] text-zinc-400">
                          {rec.failureReason || "Failed"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          /* Genuine Empty State (No fake transactions!) */
          <div className="px-6 py-12 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800/80">
              <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </div>
            <h4 className="mt-3 text-sm font-bold text-zinc-900 dark:text-white">
              No Billing History Found
            </h4>
            <p className="mx-auto mt-1 max-w-md text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              You are currently on the {subscription.planName} tier. Your verified Razorpay test transactions and official GST invoices will appear here once you upgrade.
            </p>
          </div>
        )}
      </div>

      {/* Razorpay Checkout Modal */}
      <RazorpayCheckoutModal
        isOpen={modalState.isOpen}
        onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
        actionType={modalState.actionType}
        targetPlan={modalState.targetPlan}
        currentPlan={subscription.plan}
        billingPeriod={subscription.billingPeriod}
        onSuccess={() => {
          if (onRefresh) onRefresh();
        }}
        onViewInvoice={(invNum) => {
          setActiveInvoiceId(invNum);
          setIsInvoiceModalOpen(true);
        }}
      />

      {/* Official Tax Invoice Modal */}
      <InvoiceViewModal
        isOpen={isInvoiceModalOpen}
        invoiceId={activeInvoiceId}
        onClose={() => {
          setIsInvoiceModalOpen(false);
          setActiveInvoiceId(null);
        }}
      />
    </div>
  );
}
