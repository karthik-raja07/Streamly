"use client";

import React, { useState } from "react";
import { auth } from "@/lib/firebase";
import type {
  SubscriptionPlan,
  BillingPeriod,
  SubscriptionPlanConfig,
} from "@/lib/subscription";

interface RazorpayCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  actionType: "upgrade" | "downgrade" | "renew" | "cancel";
  targetPlan?: SubscriptionPlanConfig | null;
  currentPlan?: SubscriptionPlan;
  billingPeriod?: BillingPeriod;
  onSuccess?: () => void;
  onViewInvoice?: (invoiceNumber: string) => void;
}

declare global {
  interface Window {
    Razorpay?: unknown;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    if ((window as unknown as { Razorpay?: unknown }).Razorpay) return resolve(true);

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function RazorpayCheckoutModal({
  isOpen,
  onClose,
  actionType,
  targetPlan,
  currentPlan = "free",
  billingPeriod = "monthly",
  onSuccess,
  onViewInvoice,
}: RazorpayCheckoutModalProps) {
  const [processing, setProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "idle" | "success" | "error" | "cancelled";
    text: string;
    invoiceNumber?: string;
  }>({
    type: "idle",
    text: "",
  });

  if (!isOpen) return null;

  const isCancel = actionType === "cancel";
  const isRenew = actionType === "renew";
  const isUpgrade = actionType === "upgrade";
  const isDowngrade = actionType === "downgrade";

  const pricing = targetPlan?.pricing[billingPeriod];
  const priceINR = pricing?.priceINR ?? 0;

  // Handles Cancellation
  async function handleConfirmCancel() {
    setProcessing(true);
    setStatusMessage({ type: "idle", text: "" });

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Authentication required.");

      const token = await user.getIdToken();
      const res = await fetch("/api/subscription/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to cancel auto-renewal.");

      setStatusMessage({
        type: "success",
        text: data.message || "Auto-renewal has been cancelled. Your active benefits remain available until period end.",
      });

      if (onSuccess) onSuccess();
    } catch (err) {
      setStatusMessage({
        type: "error",
        text: (err as Error).message || "Could not process cancellation.",
      });
    } finally {
      setProcessing(false);
    }
  }

  // Handles Downgrade Scheduling
  async function handleConfirmDowngrade() {
    setProcessing(true);
    setStatusMessage({ type: "idle", text: "" });

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Authentication required.");
      if (!targetPlan) throw new Error("Target plan required.");

      const token = await user.getIdToken();
      const res = await fetch("/api/subscription/downgrade", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ targetPlan: targetPlan.id }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to schedule downgrade.");

      setStatusMessage({
        type: "success",
        text: data.message || "Downgrade scheduled. It will take effect at the end of your current cycle.",
      });

      if (onSuccess) onSuccess();
    } catch (err) {
      setStatusMessage({
        type: "error",
        text: (err as Error).message || "Could not schedule downgrade.",
      });
    } finally {
      setProcessing(false);
    }
  }

  // Verifies Razorpay Payment with Server
  async function verifyPaymentOnServer(payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) {
    const user = auth.currentUser;
    if (!user) throw new Error("Authentication required.");

    const token = await user.getIdToken();
    const res = await fetch("/api/subscription/verify-payment", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...payload,
        plan: targetPlan?.id,
        billingPeriod,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Signature verification failed.");
    }

    setStatusMessage({
      type: "success",
      text: data.message || "Subscription activated successfully!",
      invoiceNumber: data.invoice?.invoiceNumber,
    });

    if (onSuccess) onSuccess();
  }

  // Initiates Official Razorpay Test Mode Checkout
  async function handleStartPayment() {
    if (!targetPlan) return;
    setProcessing(true);
    setStatusMessage({ type: "idle", text: "" });

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in first to purchase a subscription.");

      const token = await user.getIdToken();

      // Step 1: Create Authoritative Order securely on Backend
      const orderRes = await fetch("/api/subscription/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          plan: targetPlan.id,
          billingPeriod,
        }),
      });

      const orderData = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(orderData.error || "Order creation failed.");
      }

      // Step 2: Load & Open Official Razorpay Checkout Modal
      const isLoaded = await loadRazorpayScript();
      const rzpConstructor = (window as unknown as { Razorpay?: new (opts: unknown) => { open: () => void; on: (ev: string, fn: unknown) => void } }).Razorpay;

      if (!isLoaded || !rzpConstructor) {
        throw new Error(
          "Unable to load Razorpay Checkout (checkout.razorpay.com). Please check your network connection and retry."
        );
      }

      // Standard Razorpay Checkout
      const rzp = new rzpConstructor({
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "Streamly Platform",
        description: `${orderData.planName} Tier - ${orderData.billingPeriod}`,
        order_id: orderData.orderId,
        prefill: {
          name: user.displayName || "Streamly Member",
          email: user.email || "",
        },
        theme: { color: "#dc2626" },
        handler: async function (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) {
          try {
            await verifyPaymentOnServer(response);
          } catch (e) {
            setStatusMessage({
              type: "error",
              text: (e as Error).message || "Verification failed.",
            });
          }
        },
        modal: {
          ondismiss: function () {
            setStatusMessage({
              type: "cancelled",
              text: "Checkout was cancelled. No charges were made, and your current subscription is safe.",
            });
            setProcessing(false);
          },
        },
      });

      rzp.on("payment.failed", async function (failedResponse: {
        error?: { description?: string; code?: string };
      }) {
        const failureReason = failedResponse?.error?.description || "Payment failed or declined.";
        try {
          await fetch("/api/subscription/record-failure", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              plan: targetPlan.id,
              billingPeriod,
              razorpayOrderId: orderData.orderId,
              failureReason,
            }),
          });
        } catch {}

        setStatusMessage({
          type: "error",
          text: `Payment failed: ${failureReason}. Your existing plan remains untouched.`,
        });
        setProcessing(false);
      });

      rzp.open();
    } catch (err) {
      console.error("Payment flow error:", err);
      setStatusMessage({
        type: "error",
        text: (err as Error).message || "Could not complete payment process.",
      });
      setProcessing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs transition-opacity overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !processing) onClose();
      }}
    >
      <div className="relative my-8 w-full max-w-lg overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-2xl transition-all dark:border-zinc-800 dark:bg-zinc-900">
        {/* Header Accent Bar */}
        <div
          className={`h-2 w-full ${
            isCancel
              ? "bg-red-600"
              : targetPlan?.id === "gold"
              ? "bg-gradient-to-r from-yellow-500 via-amber-400 to-yellow-600"
              : targetPlan?.id === "silver"
              ? "bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600"
              : targetPlan?.id === "bronze"
              ? "bg-gradient-to-r from-amber-600 to-orange-600"
              : "bg-zinc-500"
          }`}
        />

        <div className="p-6 sm:p-7">
          {/* Title & Close */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">Secure Payment Checkout</span>
              </div>
              <h3 className="mt-2 text-xl font-extrabold text-zinc-900 dark:text-white">
                {isCancel
                  ? "Cancel Subscription Auto-Renewal"
                  : isDowngrade
                  ? `Schedule Downgrade to ${targetPlan?.name || "Lower Tier"}`
                  : isRenew
                  ? `Renew Streamly ${targetPlan?.name || "Tier"}`
                  : isUpgrade
                  ? `Upgrade to Streamly ${targetPlan?.name || "Tier"}`
                  : `Subscribe to Streamly ${targetPlan?.name || "Tier"}`}
              </h3>
            </div>
            <button
              onClick={onClose}
              disabled={processing}
              className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 disabled:opacity-50"
              aria-label="Close"
            >
              ✕
            </button>
          </div>

          {/* Feedback Status Alert */}
          {statusMessage.text && (
            <div
              className={`mt-4 rounded-2xl p-4 text-xs font-medium border ${
                statusMessage.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : statusMessage.type === "cancelled"
                  ? "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-300"
                  : "border-red-200 bg-red-50 text-red-800 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <span className="text-base">
                  {statusMessage.type === "success" ? "✓" : statusMessage.type === "cancelled" ? "ℹ" : "⚠"}
                </span>
                <div className="flex-1">
                  <p className="font-bold">{statusMessage.text}</p>
                  {statusMessage.invoiceNumber && (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="font-mono text-[11px]">Invoice: {statusMessage.invoiceNumber}</span>
                      {onViewInvoice && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onViewInvoice(statusMessage.invoiceNumber!);
                          }}
                          className="font-bold text-emerald-700 dark:text-emerald-400 underline hover:no-underline cursor-pointer"
                        >
                          View Tax Invoice →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Body Content */}
          <div className="mt-5 space-y-4">
            {isCancel ? (
              <div className="rounded-2xl border border-red-200 bg-red-50/50 p-4 dark:border-red-900/40 dark:bg-red-950/20 text-xs">
                <p className="font-bold text-red-600 dark:text-red-400">
                  Cancel Recurring Billing
                </p>
                <p className="mt-1.5 leading-relaxed text-zinc-600 dark:text-zinc-300">
                  Canceling will turn off automatic renewal for your active subscription. You will continue to enjoy your full {currentPlan.toUpperCase()} tier benefits, download quotas, and premium features until your current validity expires.
                </p>
              </div>
            ) : isDowngrade ? (
              <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/50 text-xs">
                <p className="font-bold text-zinc-900 dark:text-white">
                  Scheduled Downgrade to {targetPlan?.name}
                </p>
                <p className="mt-1.5 leading-relaxed text-zinc-600 dark:text-zinc-300">
                  Your downgrade to the {targetPlan?.name} tier will be recorded and take effect automatically at the end of your prepaid period. You will not lose your current higher-tier benefits until then.
                </p>
              </div>
            ) : (
              <>
                {/* Plan Summary Card */}
                {targetPlan && (
                  <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/50">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs font-medium text-zinc-500">Order Summary</span>
                        <div className="flex items-center gap-2">
                          <h4 className="text-lg font-black text-zinc-900 dark:text-white">
                            Streamly {targetPlan.name}
                          </h4>
                          <span className="rounded-md bg-zinc-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-zinc-700 dark:bg-zinc-700 dark:text-zinc-300">
                            {billingPeriod}
                          </span>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-medium text-zinc-500">Amount (INR)</span>
                        <p className="text-2xl font-black text-zinc-900 dark:text-white">
                          ₹{priceINR}
                        </p>
                        <span className="text-[11px] text-zinc-400">
                          {billingPeriod === "monthly"
                            ? "for 1 month"
                            : billingPeriod === "quarterly"
                            ? "for 3 months"
                            : "for 12 months"}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-700 text-xs text-zinc-600 dark:text-zinc-300">
                      <p className="font-semibold text-zinc-700 dark:text-zinc-200">Included Privileges:</p>
                      <ul className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                        <li className="flex items-center gap-1.5">
                          <span className="text-emerald-500">✓</span> {targetPlan.features.dailyDownloadLimit} daily downloads
                        </li>
                        <li className="flex items-center gap-1.5">
                          <span className="text-emerald-500">✓</span> {targetPlan.features.maxStreamingQuality} streaming quality
                        </li>
                        <li className="flex items-center gap-1.5">
                          <span className="text-emerald-500">✓</span> {targetPlan.features.isAdFree ? "100% Ad-Free viewing" : "Standard ads"}
                        </li>
                        <li className="flex items-center gap-1.5">
                          <span className="text-emerald-500">✓</span> {targetPlan.features.maxDevices} registered devices
                        </li>
                      </ul>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Action Buttons */}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={processing}
              className="cursor-pointer rounded-xl border border-zinc-300 px-4 py-2.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              {statusMessage.type === "success" ? "Done" : "Cancel"}
            </button>

            {isCancel ? (
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={processing || statusMessage.type === "success"}
                className="cursor-pointer rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
              >
                {processing ? "Cancelling..." : "Confirm Cancellation"}
              </button>
            ) : isDowngrade ? (
              <button
                type="button"
                onClick={handleConfirmDowngrade}
                disabled={processing || statusMessage.type === "success"}
                className="cursor-pointer rounded-xl bg-zinc-900 px-5 py-2.5 text-xs font-bold text-white dark:bg-white dark:text-zinc-900 transition hover:bg-zinc-800 active:scale-95 disabled:opacity-50"
              >
                {processing ? "Scheduling..." : "Confirm Downgrade"}
              </button>
            ) : statusMessage.type !== "success" ? (
              <button
                type="button"
                onClick={() => handleStartPayment()}
                disabled={processing}
                className="cursor-pointer rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-md shadow-red-600/30 transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
              >
                {processing ? "Connecting to Razorpay..." : `Pay ₹${priceINR} via Razorpay`}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
