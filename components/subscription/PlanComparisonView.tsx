"use client";

import React, { useState } from "react";
import type {
  SubscriptionPlan,
  BillingPeriod,
  SubscriptionPlanConfig,
} from "@/lib/subscription";
import Part2PreparationModal from "./Part2PreparationModal";

interface PlanComparisonViewProps {
  plans: SubscriptionPlanConfig[];
  currentPlanId?: SubscriptionPlan;
  onSelectPlan?: (planId: SubscriptionPlan, period: BillingPeriod) => void;
  showBreadcrumb?: boolean;
  onSuccess?: () => void;
}

export default function PlanComparisonView({
  plans,
  currentPlanId = "free",
  onSelectPlan,
  onSuccess,
}: PlanComparisonViewProps) {
  const [selectedPeriod, setSelectedPeriod] = useState<BillingPeriod>("monthly");
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    actionType: "upgrade" | "downgrade" | "renew" | "cancel";
    targetPlan: SubscriptionPlanConfig | null;
  }>({
    isOpen: false,
    actionType: "upgrade",
    targetPlan: null,
  });

  const currentPlanCfg = plans.find((p) => p.id === currentPlanId) || plans[0];

  if (plans.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
          Subscription plans are currently unavailable. Please refresh the page.
        </p>
      </div>
    );
  }

  function handleAction(targetPlan: SubscriptionPlanConfig) {
    if (onSelectPlan) {
      onSelectPlan(targetPlan.id, selectedPeriod);
    }

    if (targetPlan.id === currentPlanId) {
      setModalState({
        isOpen: true,
        actionType: "renew",
        targetPlan,
      });
      return;
    }

    const isUpgrade = targetPlan.tierLevel > (currentPlanCfg?.tierLevel ?? 0);
    setModalState({
      isOpen: true,
      actionType: isUpgrade ? "upgrade" : "downgrade",
      targetPlan,
    });
  }

  // Feature Comparison Table Rows
  const comparisonRows = [
    {
      category: "Content & Streaming",
      label: "Maximum Streaming Quality",
      free: "720p HD",
      bronze: "1080p Full HD",
      silver: "1440p 2K QHD",
      gold: "4K Ultra HD + HDR",
    },
    {
      category: "Content & Streaming",
      label: "Daily Download Limit",
      free: "1 video / day",
      bronze: "5 videos / day",
      silver: "10 videos / day",
      gold: "20 videos / day",
    },
    {
      category: "Content & Streaming",
      label: "Daily Watch-Time Limit",
      free: "3 Hours / Day",
      bronze: "Unlimited",
      silver: "Unlimited",
      gold: "Unlimited",
    },
    {
      category: "Content & Streaming",
      label: "Ad-Free Video Experience",
      free: false,
      bronze: false,
      silver: "100% Ad-Free",
      gold: "100% Ad-Free on All Devices",
    },
    {
      category: "Exclusive Access",
      label: "Premium Video Catalog Access",
      free: false,
      bronze: false,
      silver: "Select Premium Videos",
      gold: "Full VIP Originals & Catalog",
    },
    {
      category: "Exclusive Access",
      label: "Exclusive Masterclasses & Courses",
      free: false,
      bronze: false,
      silver: "Standard Courses Included",
      gold: "All Exclusive Masterclasses",
    },
    {
      category: "Exclusive Access",
      label: "Priority Content & Early Releases",
      free: false,
      bronze: false,
      silver: "24-Hour Early Access",
      gold: "VIP Immediate Release Access",
    },
    {
      category: "Performance & Devices",
      label: "Streaming Bandwidth Priority",
      free: "Standard",
      bronze: "Standard Plus",
      silver: "High Priority Low-Latency",
      gold: "Ultra VIP Dedicated Routing",
    },
    {
      category: "Performance & Devices",
      label: "Audio Streaming Quality",
      free: "Standard (128 kbps)",
      bronze: "Enhanced (192 kbps)",
      silver: "High-Fidelity (256 kbps)",
      gold: "Lossless Spatial (320 kbps)",
    },
    {
      category: "Performance & Devices",
      label: "Simultaneous Registered Devices",
      free: "1 Device",
      bronze: "2 Devices",
      silver: "3 Devices",
      gold: "5 Devices",
    },
    {
      category: "Performance & Devices",
      label: "Background & Audio-Only Playback",
      free: false,
      bronze: false,
      silver: true,
      gold: true,
    },
    {
      category: "Community & Support",
      label: "Community Supporter Badge",
      free: false,
      bronze: "Bronze Badge",
      silver: "Silver Member Badge",
      gold: "Gold VIP Crown Badge",
    },
    {
      category: "Community & Support",
      label: "Customer Support Level",
      free: "Community Help",
      bronze: "Standard Email Support",
      silver: "Priority Ticket Support",
      gold: "24/7 Dedicated VIP Concierge",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Title & Header Section */}
      <div className="text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-1 text-xs font-bold text-red-600 dark:text-red-400">
          <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse" />
          STREAMLY MEMBERSHIPS
        </div>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-zinc-900 sm:text-4xl md:text-5xl dark:text-white">
          Choose the Perfect Plan for Your Stream
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-zinc-600 dark:text-zinc-400">
          Unlock higher download quotas, 4K HDR playback, ad-free streaming, exclusive creator courses, and VIP priority bandwidth.
        </p>

        {/* Billing Period Selector Toggle */}
        <div className="mt-8 flex justify-center">
          <div className="relative inline-flex items-center rounded-2xl border border-zinc-200 bg-zinc-100 p-1.5 dark:border-zinc-800 dark:bg-zinc-900 shadow-inner">
            <button
              type="button"
              onClick={() => setSelectedPeriod("monthly")}
              className={`cursor-pointer rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
                selectedPeriod === "monthly"
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
              }`}
            >
              Monthly
            </button>

            <button
              type="button"
              onClick={() => setSelectedPeriod("quarterly")}
              className={`relative cursor-pointer rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
                selectedPeriod === "quarterly"
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
              }`}
            >
              <span>Quarterly</span>
              <span className="ml-1.5 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                Save 10%
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedPeriod("yearly")}
              className={`relative cursor-pointer rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
                selectedPeriod === "yearly"
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
              }`}
            >
              <span>Yearly</span>
              <span className="ml-1.5 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                Save 16%
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Plan Cards Grid: 4 distinct plans */}
      <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((plan) => {
          const isCurrent = plan.id === currentPlanId;
          const isRecommended = Boolean(plan.isRecommended);
          const pricing = plan.pricing[selectedPeriod];
          const price = pricing.priceINR;
          const perMonth = pricing.perMonthINR;

          // Theme styling based on tier
          const cardBorder = isRecommended
            ? "border-blue-500 ring-2 ring-blue-500/60 shadow-xl shadow-blue-500/10 dark:border-blue-500 dark:ring-blue-500/40"
            : plan.id === "gold"
            ? "border-amber-400/80 hover:border-amber-400 dark:border-amber-500/40 dark:hover:border-amber-400 shadow-lg shadow-amber-500/5"
            : plan.id === "bronze"
            ? "border-amber-700/50 hover:border-amber-600 dark:border-amber-800/60"
            : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700";

          const headerColor =
            plan.id === "gold"
              ? "text-amber-500 dark:text-amber-400"
              : plan.id === "silver"
              ? "text-blue-600 dark:text-blue-400"
              : plan.id === "bronze"
              ? "text-amber-700 dark:text-amber-500"
              : "text-zinc-700 dark:text-zinc-300";

          const buttonStyle = isCurrent
            ? "bg-zinc-100 text-zinc-500 border border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700 cursor-default"
            : isRecommended
            ? "bg-blue-600 text-white hover:bg-blue-700 shadow-md shadow-blue-600/30 active:scale-95"
            : plan.id === "gold"
            ? "bg-gradient-to-r from-amber-500 to-yellow-600 text-black font-extrabold hover:from-amber-400 hover:to-yellow-500 shadow-md shadow-amber-500/20 active:scale-95"
            : "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 active:scale-95";

          return (
            <div
              key={plan.id}
              className={`relative flex flex-col justify-between rounded-3xl border bg-white p-6 transition-all duration-200 dark:bg-[#141414] ${cardBorder}`}
            >
              {/* Badges: Recommended / Best Value / Current */}
              <div className="absolute -top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 whitespace-nowrap">
                {isRecommended && (
                  <span className="rounded-full bg-blue-600 px-3 py-0.5 text-[10px] font-black tracking-wider text-white uppercase shadow-sm">
                    ★ RECOMMENDED
                  </span>
                )}
                {plan.id === "gold" && (
                  <span className="rounded-full bg-amber-500 px-3 py-0.5 text-[10px] font-black tracking-wider text-black uppercase shadow-sm">
                    VIP BEST VALUE
                  </span>
                )}
                {isCurrent && (
                  <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase shadow-sm">
                    CURRENT PLAN
                  </span>
                )}
              </div>

              <div>
                {/* Plan Header */}
                <div className="pt-2">
                  <span className={`text-xs font-bold uppercase tracking-wider ${headerColor}`}>
                    {plan.name} Tier
                  </span>
                  <h3 className="mt-1 text-2xl font-black text-zinc-900 dark:text-white">
                    {plan.name}
                  </h3>
                  <p className="mt-1.5 min-h-[36px] text-xs text-zinc-500 dark:text-zinc-400 leading-snug">
                    {plan.tagline}
                  </p>
                </div>

                {/* Price Display */}
                <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl sm:text-4xl font-black text-zinc-900 dark:text-white">
                      ₹{price}
                    </span>
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      /{selectedPeriod === "monthly" ? "mo" : selectedPeriod === "quarterly" ? "3 mos" : "year"}
                    </span>
                  </div>

                  {selectedPeriod !== "monthly" && price > 0 && (
                    <p className="mt-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Equivalent to ₹{perMonth}/month
                    </p>
                  )}
                  {price === 0 && (
                    <p className="mt-1 text-[11px] font-medium text-zinc-500">
                      No credit card required
                    </p>
                  )}

                  <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                    {pricing.billingText}
                  </p>
                </div>

                {/* Key Plan Perks */}
                <div className="mt-5 space-y-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Key Features:
                  </p>
                  <ul className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                    {plan.highlightedPerks.map((perk, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <svg
                          className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span className="leading-tight">{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Action Button */}
              <div className="mt-7 pt-4 border-t border-zinc-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => handleAction(plan)}
                  className={`w-full cursor-pointer rounded-2xl py-3 text-center text-xs font-bold transition duration-150 ${buttonStyle}`}
                >
                  {isCurrent
                    ? "Your Active Plan"
                    : plan.tierLevel > (currentPlanCfg?.tierLevel ?? 0)
                    ? `Upgrade to ${plan.name}`
                    : `Downgrade to ${plan.name}`}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Feature Comparison Table */}
      <div className="mt-16 overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-[#141414]">
        <div className="border-b border-zinc-200 bg-zinc-50/70 px-6 py-5 dark:border-zinc-800 dark:bg-zinc-900/60">
          <h2 className="text-xl font-bold text-zinc-900 dark:text-white">
            Comprehensive Feature Comparison
          </h2>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Compare all four membership plans side-by-side across streaming quality, limits, and exclusive benefits.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-100/50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/40">
                <th className="py-3.5 pl-6 pr-4 font-bold text-zinc-700 dark:text-zinc-300 w-1/3">
                  Features & Entitlements
                </th>
                <th className="px-4 py-3.5 font-bold text-zinc-700 dark:text-zinc-300 text-center">
                  Free
                </th>
                <th className="px-4 py-3.5 font-bold text-amber-700 dark:text-amber-500 text-center">
                  Bronze
                </th>
                <th className="px-4 py-3.5 font-bold text-blue-600 dark:text-blue-400 text-center bg-blue-50/30 dark:bg-blue-950/20">
                  Silver (Recommended)
                </th>
                <th className="px-4 py-3.5 pr-6 font-bold text-amber-500 dark:text-amber-400 text-center">
                  Gold VIP
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {comparisonRows.map((row, idx) => (
                <tr
                  key={idx}
                  className="transition hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30"
                >
                  <td className="py-3.5 pl-6 pr-4 font-medium text-zinc-900 dark:text-zinc-200">
                    <span className="block text-[10px] uppercase font-bold text-zinc-400">
                      {row.category}
                    </span>
                    <span className="text-xs">{row.label}</span>
                  </td>

                  {/* Free */}
                  <td className="px-4 py-3.5 text-center text-zinc-600 dark:text-zinc-400">
                    {renderCellContent(row.free)}
                  </td>

                  {/* Bronze */}
                  <td className="px-4 py-3.5 text-center text-zinc-700 dark:text-zinc-300">
                    {renderCellContent(row.bronze)}
                  </td>

                  {/* Silver */}
                  <td className="px-4 py-3.5 text-center font-medium text-zinc-900 dark:text-zinc-100 bg-blue-50/20 dark:bg-blue-950/10">
                    {renderCellContent(row.silver)}
                  </td>

                  {/* Gold */}
                  <td className="px-4 py-3.5 pr-6 text-center font-bold text-amber-600 dark:text-amber-400">
                    {renderCellContent(row.gold)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Part 2 Preparation Modal */}
      <Part2PreparationModal
        isOpen={modalState.isOpen}
        onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
        actionType={modalState.actionType}
        targetPlan={modalState.targetPlan}
        currentPlan={currentPlanId}
        billingPeriod={selectedPeriod}
        onSuccess={() => {
          if (onSuccess) onSuccess();
        }}
      />
    </div>
  );
}

function renderCellContent(value: string | boolean) {
  if (value === true) {
    return (
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
        ✓
      </span>
    );
  }
  if (value === false) {
    return <span className="text-zinc-400 dark:text-zinc-600">—</span>;
  }
  return <span>{value}</span>;
}
