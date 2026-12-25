"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth, signInWithGoogle } from "@/lib/firebase";
import Header from "@/components/Header";
import Sidebar, { type PageType } from "@/components/Sidebar";
import SubscriptionDashboardView, {
  UserSubscriptionData,
  QuotaInfoData,
  BillingRecordData,
  SubscriptionNotificationData,
} from "@/components/subscription/SubscriptionDashboardView";
import PlanComparisonView from "@/components/subscription/PlanComparisonView";
import type { SubscriptionPlanConfig } from "@/lib/subscription";

export default function SubscriptionPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"overview" | "plans">("overview");
  const [search, setSearch] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const [currentUser, setCurrentUser] = useState<{
    uid: string;
    email: string | null;
    displayName: string | null;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [subscription, setSubscription] = useState<UserSubscriptionData | null>(null);
  const [quota, setQuota] = useState<QuotaInfoData | null>(null);
  const [billingHistory, setBillingHistory] = useState<BillingRecordData[]>([]);
  const [availablePlans, setAvailablePlans] = useState<SubscriptionPlanConfig[]>([]);
  const [notifications, setNotifications] = useState<SubscriptionNotificationData[]>([]);

  // Read URL tab parameter on initial load if present
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam === "plans") {
        setActiveTab("plans");
      }
    }
  }, []);

  // Fetch subscription data from secure server-side API
  async function loadSubscriptionData(targetUser: User | null = auth.currentUser) {
    setLoading(true);
    setError(null);

    if (!targetUser) {
      // If user is not authenticated, load public plans config so they can compare plans
      try {
        const res = await fetch("/api/subscription/plans", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setAvailablePlans(data.plans || []);
        }
      } catch (err) {
        console.error("Failed to load plans config:", err);
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const token = await targetUser.getIdToken();
      const res = await fetch("/api/subscription", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (!res.ok) {
        if (res.status === 401) {
          setError("Your session has expired. Please sign in again.");
          return;
        }
        throw new Error(`Failed to load subscription (HTTP ${res.status})`);
      }

      const data = await res.json();
      setSubscription(data.subscription);
      setQuota(data.quota);
      setBillingHistory(data.billingHistory || []);
      setAvailablePlans(data.availablePlans || []);
      setNotifications(data.notifications || []);
    } catch (err: unknown) {
      console.error("Subscription load error:", err);
      setError((err as Error)?.message || "Could not load subscription details.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        setCurrentUser({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
        });
      } else {
        setCurrentUser(null);
        setSubscription(null);
        setQuota(null);
        setBillingHistory([]);
      }
      loadSubscriptionData(user);
    });

    return () => unsubscribe();
  }, []);

  async function handleSignIn() {
    setIsSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      console.error("Sign-in error:", e);
    } finally {
      setIsSigningIn(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100 flex flex-col">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
      />

      <div className="flex flex-1">
        <Sidebar
          currentPage="Settings"
          onNavigate={(page: PageType) => {
            if (page === "Home") router.push("/");
            else if (page === "Downloads") router.push("/downloads");
            else if (page === "Watch Later") router.push("/watch-later");
            else router.push(`/?page=${encodeURIComponent(page)}`);
          }}
          isCollapsed={isSidebarCollapsed}
        />

        <main className="flex-1 overflow-y-auto pb-16">
          {/* Top Sub-Navigation Tabs */}
          <div className="sticky top-14 z-30 border-b border-zinc-200 bg-white/95 px-4 backdrop-blur-md dark:border-zinc-800 dark:bg-[#0f0f0f]/95 sm:px-8">
            <div className="mx-auto flex max-w-7xl items-center justify-between">
              <div className="flex items-center gap-6">
                <button
                  type="button"
                  onClick={() => setActiveTab("overview")}
                  className={`cursor-pointer py-3.5 text-xs sm:text-sm font-bold border-b-2 transition ${
                    activeTab === "overview"
                      ? "border-red-600 text-red-600 dark:text-red-500"
                      : "border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                  }`}
                >
                  My Subscription
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("plans")}
                  className={`cursor-pointer py-3.5 text-xs sm:text-sm font-bold border-b-2 transition ${
                    activeTab === "plans"
                      ? "border-red-600 text-red-600 dark:text-red-500"
                      : "border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                  }`}
                >
                  Compare All Plans
                </button>
              </div>

              <div className="hidden sm:flex items-center gap-3 text-xs">
                <Link
                  href="/downloads"
                  className="font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                >
                  Download Quota Settings
                </Link>
              </div>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="mx-auto mt-4 max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
                {error}
              </div>
            </div>
          )}

          {/* Loading Indicator */}
          {loading ? (
            <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
              <div className="h-9 w-9 animate-spin rounded-full border-3 border-red-600 border-t-transparent" />
              <p className="text-xs font-semibold text-zinc-500">Loading subscription details...</p>
            </div>
          ) : activeTab === "plans" ? (
            /* Tab 2: Compare All Plans */
            <PlanComparisonView
              plans={availablePlans}
              currentPlanId={subscription?.plan || "free"}
              onSuccess={loadSubscriptionData}
            />
          ) : !currentUser ? (
            /* Unauthenticated View for Overview Tab */
            <div className="mx-auto max-w-xl px-4 py-16 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-400">
                <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <h2 className="mt-4 text-2xl font-black text-zinc-900 dark:text-white">
                Sign in to View Your Subscription
              </h2>
              <p className="mt-2 text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Connect your account to access your active plan, live daily download limits, expiry schedule, and exclusive benefits.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={isSigningIn}
                  className="w-full sm:w-auto cursor-pointer rounded-2xl bg-red-600 px-6 py-3 text-xs font-bold text-white shadow-md shadow-red-600/30 transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
                >
                  {isSigningIn ? "Signing in..." : "Sign in with Google"}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("plans")}
                  className="w-full sm:w-auto cursor-pointer rounded-2xl border border-zinc-300 px-6 py-3 text-xs font-bold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Browse All Plans
                </button>
              </div>
            </div>
          ) : subscription && quota ? (
            /* Tab 1: Dashboard Overview */
            <SubscriptionDashboardView
              subscription={subscription}
              quota={quota}
              billingHistory={billingHistory}
              availablePlans={availablePlans}
              notifications={notifications}
              onOpenComparePlans={() => setActiveTab("plans")}
              onRefresh={loadSubscriptionData}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
