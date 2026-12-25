"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header";
import Sidebar, { type PageType } from "@/components/Sidebar";
import PlanComparisonView from "@/components/subscription/PlanComparisonView";
import type { SubscriptionPlan, SubscriptionPlanConfig } from "@/lib/subscription";

export default function SubscriptionPlansPage() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [plans, setPlans] = useState<SubscriptionPlanConfig[]>([]);
  const [currentPlanId, setCurrentPlanId] = useState<SubscriptionPlan>("free");
  const [loading, setLoading] = useState(true);

  async function loadPlans() {
    setLoading(true);
    try {
      const user = auth.currentUser;
      const headers: Record<string, string> = {};
      if (user) {
        const token = await user.getIdToken();
        headers["Authorization"] = `Bearer ${token}`;
      }

      const res = await fetch("/api/subscription/plans", {
        headers,
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans || []);
        if (data.currentPlanId) {
          setCurrentPlanId(data.currentPlanId);
        }
      }
    } catch (e) {
      console.error("Failed to load plans:", e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, () => {
      loadPlans();
    });

    return () => unsubscribe();
  }, []);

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
          {/* Breadcrumb / Top Bar */}
          <div className="border-b border-zinc-200 bg-white/95 px-4 py-3 dark:border-zinc-800 dark:bg-[#0f0f0f]/95 sm:px-8">
            <div className="mx-auto flex max-w-7xl items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400">
                <Link href="/" className="hover:text-zinc-900 dark:hover:text-white">
                  Home
                </Link>
                <span>/</span>
                <Link href="/subscription" className="hover:text-zinc-900 dark:hover:text-white">
                  Subscription
                </Link>
                <span>/</span>
                <span className="font-semibold text-zinc-900 dark:text-white">Plans</span>
              </div>

              <Link
                href="/subscription"
                className="font-bold text-red-600 hover:underline dark:text-red-400"
              >
                ← Back to Dashboard
              </Link>
            </div>
          </div>

          {loading ? (
            <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
              <div className="h-9 w-9 animate-spin rounded-full border-3 border-red-600 border-t-transparent" />
              <p className="text-xs font-semibold text-zinc-500">Loading plans comparison...</p>
            </div>
          ) : (
            <PlanComparisonView
              plans={plans}
              currentPlanId={currentPlanId}
              onSuccess={loadPlans}
            />
          )}
        </main>
      </div>
    </div>
  );
}
