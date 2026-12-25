"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header";
import Sidebar from "@/components/Sidebar";
import DownloadModal, {
  DownloadVideoInfo,
  formatFileSize,
} from "@/components/DownloadModal";

type DownloadItem = {
  downloadId: string;
  videoId: string;
  videoTitle: string;
  thumbnailUrl?: string;
  durationSeconds?: number | null;
  category?: string;
  fileSize: number;
  plan: "free" | "bronze" | "silver" | "gold";
  status: "authorized" | "in_progress" | "completed" | "failed" | "interrupted" | "rejected";
  failureReason?: string | null;
  downloadUrl?: string | null;
  downloadUrlExpiresAt?: string | null;
  isExpired: boolean;
  createdAt: string;
  completedAt?: string | null;
};

type SubscriptionData = {
  plan: "free" | "bronze" | "silver" | "gold";
  name: string;
  isActive: boolean;
  dailyLimit: number;
};

type QuotaData = {
  dailyLimit: number;
  completedToday: number;
  remainingQuota: number;
  quotaResetAt: string;
};

type DeviceItem = {
  id: string;
  deviceId: string;
  deviceName: string;
  deviceType: string;
  browser: string;
  registeredAt: string;
  lastActiveAt: string;
};

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds)) return "00:00";
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return isoString;
  }
}

const planBadgeStyles: Record<string, string> = {
  free: "border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  bronze: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-400",
  silver: "border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300",
  gold: "border-yellow-300 bg-yellow-50 text-yellow-800 dark:border-yellow-700 dark:bg-yellow-950/40 dark:text-yellow-400",
};

export default function DownloadsPage() {
  const [search, setSearch] = useState("");
  const [sidebarExpanded, setSidebarExpanded] = useState(true);

  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [quota, setQuota] = useState<QuotaData | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "completed" | "failed">("all");

  // Re-download modal state
  const [activeModalVideo, setActiveModalVideo] = useState<DownloadVideoInfo | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Plan management modal
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [switchingPlan, setSwitchingPlan] = useState(false);

  // Registered devices modal (Task 2 Part 3)
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [deviceLimit, setDeviceLimit] = useState(1);
  const [isDevicesModalOpen, setIsDevicesModalOpen] = useState(false);
  const [loadingDevices, setLoadingDevices] = useState(false);

  // Load registered devices from API
  async function loadDevices() {
    const user = auth.currentUser;
    if (!user) return;
    setLoadingDevices(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/downloads/devices", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setDevices(data.devices || []);
        setDeviceLimit(data.deviceLimit || 1);
      }
    } catch (e) {
      console.error("Failed to load registered devices:", e);
    } finally {
      setLoadingDevices(false);
    }
  }

  // Deregister a device
  async function handleRemoveDevice(deviceIdToRemove: string) {
    const user = auth.currentUser;
    if (!user) return;
    if (!window.confirm("Deregister this device from your account? You will be able to register a new device on next download.")) return;

    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/downloads/devices?deviceId=${encodeURIComponent(deviceIdToRemove)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setDevices((prev) => prev.filter((d) => d.deviceId !== deviceIdToRemove));
      } else {
        const d = await res.json();
        alert(d.error || "Failed to deregister device.");
      }
    } catch (e) {
      console.error("Deregister error:", e);
      alert("Failed to deregister device.");
    }
  }

  // Load downloads from API
  async function loadDownloads() {
    setLoading(true);
    setError(null);

    const user = auth.currentUser;
    if (!user) {
      setLoading(false);
      return;
    }

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/downloads", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error(`Failed to load downloads (HTTP ${res.status})`);
      }

      const data = await res.json();
      setDownloads(data.downloads || []);
      setSubscription(data.subscription || null);
      setQuota(data.quota || null);
    } catch (err: unknown) {
      console.error("Error fetching downloads:", err);
      setError((err as Error)?.message || "Could not load download records.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, () => {
      loadDownloads();
    });

    return () => unsubscribe();
  }, []);

  // Handle plan tier upgrade/switch
  async function handleSwitchPlan(targetPlan: "free" | "bronze" | "silver" | "gold") {
    const user = auth.currentUser;
    if (!user) return;

    if (targetPlan !== "free") {
      setIsPlanModalOpen(false);
      window.location.href = "/subscription/plans";
      return;
    }

    setSwitchingPlan(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/downloads/quota", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan: targetPlan }),
      });

      if (res.ok) {
        setIsPlanModalOpen(false);
        await loadDownloads();
      } else {
        setIsPlanModalOpen(false);
        window.location.href = "/subscription";
      }
    } catch (e) {
      console.error("Plan switch error:", e);
      alert("Could not update plan.");
    } finally {
      setSwitchingPlan(false);
    }
  }

  // Handle delete single download record
  async function handleDeleteRecord(downloadId: string) {
    const user = auth.currentUser;
    if (!user) return;

    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/downloads?downloadId=${encodeURIComponent(downloadId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        setDownloads((prev) => prev.filter((d) => d.downloadId !== downloadId));
      }
    } catch (err) {
      console.error("Delete error:", err);
    }
  }

  // Handle clear entire download history
  async function handleClearAll() {
    if (!window.confirm("Are you sure you want to clear your download history?")) return;

    const user = auth.currentUser;
    if (!user) return;

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/downloads?all=true", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        setDownloads([]);
      }
    } catch (err) {
      console.error("Clear all error:", err);
    }
  }

  // Filter downloads
  const filteredDownloads = downloads.filter((item) => {
    const matchesFilter =
      filter === "all"
        ? true
        : filter === "completed"
        ? item.status === "completed"
        : item.status === "failed" || item.status === "rejected" || item.status === "interrupted";

    const matchesSearch = search
      ? item.videoTitle.toLowerCase().includes(search.toLowerCase()) ||
        item.plan.toLowerCase().includes(search.toLowerCase())
      : true;

    return matchesFilter && matchesSearch;
  });

  const user = auth.currentUser;

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={() => setSidebarExpanded((prev) => !prev)}
      />

      <div className="flex">
        {/* Responsive Sidebar */}
        <div className="hidden md:block">
          <Sidebar
            currentPage="Downloads"
            onNavigate={(page) => {
              if (page !== "Downloads") {
                window.location.href = `/?page=${encodeURIComponent(page)}`;
              }
            }}
            isCollapsed={!sidebarExpanded}
          />
        </div>

        {/* Main Content Stage */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 max-w-[1400px]">
          {/* Page Title & Navigation Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-5 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-600/10 text-red-600 dark:bg-red-600/20 dark:text-red-400">
                <svg
                  className="h-6 w-6"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight">Downloads</h1>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Manage your offline videos, download again, and monitor daily subscription quotas
                </p>
              </div>
            </div>

            {user && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    loadDevices();
                    setIsDevicesModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 shadow-xs transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <span>📱 Devices</span>
                </button>
                <button
                  onClick={() => setIsPlanModalOpen(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 shadow-xs transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <span>⚡ Manage Plan</span>
                </button>
                {downloads.length > 0 && (
                  <button
                    onClick={handleClearAll}
                    className="rounded-xl border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-950/30"
                  >
                    Clear History
                  </button>
                )}
              </div>
            )}
          </div>

          {/* SIGNED OUT STATE */}
          {!user && !loading && (
            <div className="my-12 flex flex-col items-center justify-center rounded-3xl border border-dashed border-zinc-300 bg-zinc-50/50 p-12 text-center dark:border-zinc-800 dark:bg-zinc-900/30">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </div>
              <h2 className="text-lg font-bold text-zinc-800 dark:text-zinc-200">
                Sign in to view your downloads
              </h2>
              <p className="mt-1 max-w-sm text-xs text-zinc-500">
                Streamly uses your Google account to authorize downloads and track daily quotas safely.
              </p>
              <button
                onClick={() => {
                  window.location.href = "/";
                }}
                className="mt-6 rounded-full bg-zinc-900 px-6 py-2.5 text-xs font-bold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
              >
                Go to Home to Sign In
              </button>
            </div>
          )}

          {/* SIGNED IN USER CONTENT */}
          {user && (
            <>
              {/* SUBSCRIPTION & QUOTA OVERVIEW CARD */}
              <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {/* 1. Subscription Tier */}
                <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Subscription Tier
                  </span>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                      {subscription?.name || "Free"} Tier
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        planBadgeStyles[subscription?.plan || "free"]
                      }`}
                    >
                      Active
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">
                    Daily limit: {subscription?.dailyLimit ?? 1} download
                    {(subscription?.dailyLimit ?? 1) === 1 ? "" : "s"}/day
                  </p>
                  <Link
                    href="/subscription"
                    className="mt-2 block text-xs font-semibold text-red-600 hover:underline dark:text-red-400"
                  >
                    Manage Subscription →
                  </Link>
                </div>

                {/* 2. Used Today */}
                <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Used Today
                  </span>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-extrabold text-zinc-900 dark:text-zinc-100">
                      {quota?.completedToday ?? 0}
                    </span>
                    <span className="text-xs text-zinc-500">
                      of {quota?.dailyLimit ?? 1} downloads
                    </span>
                  </div>
                  {/* Progress bar */}
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-red-600 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((quota?.completedToday ?? 0) /
                              Math.max(1, quota?.dailyLimit ?? 1)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                {/* 3. Remaining Quota */}
                <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Remaining Quota
                  </span>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span
                      className={`text-2xl font-extrabold ${
                        (quota?.remainingQuota ?? 0) > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {quota?.remainingQuota ?? 0}
                    </span>
                    <span className="text-xs text-zinc-500">downloads remaining</span>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">
                    {(quota?.remainingQuota ?? 0) > 0
                      ? "Ready for authorized download"
                      : "Quota exhausted for today"}
                  </p>
                </div>

                {/* 4. Reset Time */}
                <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Daily Reset Window
                  </span>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                      12:00 AM IST
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">
                    Resets automatically at midnight (Asia/Kolkata timezone)
                  </p>
                </div>
              </div>

              {/* FILTER & SEARCH ROW */}
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-100/60 p-1 dark:border-zinc-800 dark:bg-zinc-900">
                  {(["all", "completed", "failed"] as const).map((tab) => (
                    <button
                      key={tab}
                      onClick={() => setFilter(tab)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                        filter === tab
                          ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100"
                          : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>

                <span className="text-xs font-medium text-zinc-500">
                  {filteredDownloads.length} record{filteredDownloads.length === 1 ? "" : "s"} found
                </span>
              </div>

              {/* SKELETON LOADING STATE */}
              {loading && (
                <div className="space-y-4">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="animate-pulse flex items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <div className="h-20 w-32 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-1/3 rounded bg-zinc-200 dark:bg-zinc-800" />
                        <div className="h-3 w-1/4 rounded bg-zinc-200 dark:bg-zinc-800" />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* ERROR STATE */}
              {error && !loading && (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center dark:border-red-900/40 dark:bg-red-950/30">
                  <p className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>
                  <button
                    onClick={loadDownloads}
                    className="mt-3 rounded-xl bg-red-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* EMPTY STATE */}
              {!loading && !error && filteredDownloads.length === 0 && (
                <div className="my-12 flex flex-col items-center justify-center rounded-3xl border border-zinc-200 bg-white p-12 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                    <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                  </div>
                  <h3 className="text-base font-bold text-zinc-800 dark:text-zinc-200">
                    No downloads recorded yet
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-zinc-500">
                    Open any video from your home feed and click the Download button to save it for offline watching.
                  </p>
                  <Link
                    href="/"
                    className="mt-6 rounded-full bg-zinc-900 px-5 py-2 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                  >
                    Explore Videos
                  </Link>
                </div>
              )}

              {/* DOWNLOAD RECORDS LIST */}
              {!loading && !error && filteredDownloads.length > 0 && (
                <div className="space-y-3">
                  {filteredDownloads.map((item) => (
                    <div
                      key={item.downloadId}
                      className="group flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs transition hover:border-zinc-300 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
                    >
                      {/* Left: Thumbnail & Video Info */}
                      <div className="flex items-center gap-4 min-w-0">
                        {item.thumbnailUrl ? (
                          <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-800">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={item.thumbnailUrl}
                              alt={item.videoTitle}
                              className="h-full w-full object-cover transition group-hover:scale-105 duration-200"
                            />
                            {item.durationSeconds && (
                              <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.2 text-[9px] font-semibold text-white">
                                {formatDuration(item.durationSeconds)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex h-20 w-36 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <polygon points="23 7 16 12 23 17 23 7" />
                              <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                            </svg>
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/watch/${item.videoId}`}
                            className="font-bold text-sm text-zinc-900 hover:text-red-600 dark:text-zinc-100 dark:hover:text-red-400 line-clamp-1 transition"
                            title={item.videoTitle}
                          >
                            {item.videoTitle}
                          </Link>

                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                            <span>{formatDate(item.createdAt)}</span>
                            <span>•</span>
                            <span>{formatFileSize(item.fileSize)}</span>
                            <span>•</span>
                            <span
                              className={`rounded-md border px-1.5 py-0.2 text-[10px] font-bold uppercase ${
                                planBadgeStyles[item.plan] || planBadgeStyles.free
                              }`}
                            >
                              {item.plan}
                            </span>
                          </div>

                          {/* Failure Reason if any */}
                          {item.failureReason && (
                            <p className="mt-1 text-[11px] text-red-500 truncate">
                              Reason: {item.failureReason}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Right: Status Pill & Action Buttons */}
                      <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                        {/* Status Badge */}
                        {item.status === "completed" && (
                          <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            Completed
                          </span>
                        )}

                        {item.status === "in_progress" && (
                          <span className="flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 dark:bg-blue-950/40 dark:text-blue-400">
                            <span className="h-2 w-2 rounded-full bg-blue-600 animate-ping" />
                            In Progress
                          </span>
                        )}

                        {item.status === "authorized" && (
                          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
                            Authorized
                          </span>
                        )}

                        {(item.status === "failed" || item.status === "rejected" || item.status === "interrupted") && (
                          <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-red-700 dark:bg-red-950/40 dark:text-red-400">
                            {item.status === "rejected" ? "Rejected" : "Failed"}
                          </span>
                        )}

                        {/* Download Again Button */}
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModalVideo({
                              id: item.videoId,
                              title: item.videoTitle,
                              thumbnailUrl: item.thumbnailUrl,
                              duration: item.durationSeconds ? formatDuration(item.durationSeconds) : undefined,
                              fileSize: item.fileSize,
                            });
                            setIsModalOpen(true);
                          }}
                          title="Download this video again"
                          className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-bold text-zinc-800 transition hover:bg-zinc-100 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="7 10 12 15 17 10" />
                            <line x1="12" y1="15" x2="12" y2="3" />
                          </svg>
                          <span>Download Again</span>
                        </button>

                        {/* Watch Page Link */}
                        <Link
                          href={`/watch/${item.videoId}`}
                          title="Watch video"
                          className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition"
                        >
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                            <polygon points="5 3 19 12 5 21 5 3" />
                          </svg>
                        </Link>

                        {/* Delete Record Button */}
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(item.downloadId)}
                          title="Remove from download records"
                          className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition"
                        >
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* RE-DOWNLOAD MODAL */}
          {isModalOpen && activeModalVideo && (
            <DownloadModal
              isOpen={isModalOpen}
              onClose={() => {
                setIsModalOpen(false);
                setActiveModalVideo(null);
              }}
              video={activeModalVideo}
              onDownloadCompleted={() => {
                loadDownloads();
              }}
            />
          )}

          {/* SUBSCRIPTION PLAN TIER SELECTOR MODAL */}
          {isPlanModalOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
              onClick={(e) => {
                if (e.target === e.currentTarget && !switchingPlan) {
                  setIsPlanModalOpen(false);
                }
              }}
            >
              <div className="w-full max-w-lg rounded-3xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between pb-4 border-b border-zinc-100 dark:border-zinc-800">
                  <div>
                    <h3 className="text-lg font-bold">Subscription & Download Limits</h3>
                    <p className="text-xs text-zinc-500">
                      Select a tier to test and manage daily download quotas
                    </p>
                  </div>
                  <button
                    onClick={() => setIsPlanModalOpen(false)}
                    className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    ✕
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[
                    { id: "free", name: "Free Tier", limit: 1, desc: "1 daily download for basic access" },
                    { id: "bronze", name: "Bronze Tier", limit: 5, desc: "5 daily downloads for creators" },
                    { id: "silver", name: "Silver Tier", limit: 10, desc: "10 daily downloads for enthusiasts" },
                    { id: "gold", name: "Gold VIP", limit: 20, desc: "20 daily downloads for power users" },
                  ].map((p) => {
                    const isCurrent = subscription?.plan === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                          isCurrent
                            ? "border-red-600 bg-red-50/40 ring-1 ring-red-600 dark:border-red-600 dark:bg-red-950/20"
                            : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-sm">{p.name}</span>
                            {isCurrent && (
                              <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                Current
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xl font-extrabold text-zinc-900 dark:text-zinc-100">
                            {p.limit} <span className="text-xs font-normal text-zinc-500">dl/day</span>
                          </p>
                          <p className="mt-1 text-[11px] text-zinc-500 leading-snug">{p.desc}</p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSwitchPlan(p.id as "free" | "bronze" | "silver" | "gold")}
                          disabled={switchingPlan || isCurrent}
                          className={`mt-4 w-full rounded-xl py-2 text-xs font-bold transition ${
                            isCurrent
                              ? "bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500 cursor-default"
                              : "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 shadow-xs"
                          }`}
                        >
                          {switchingPlan ? "Updating..." : isCurrent ? "Current Plan" : "Switch Plan"}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800 text-center">
                  <Link
                    href="/subscription"
                    onClick={() => setIsPlanModalOpen(false)}
                    className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                  >
                    View Full Plan Benefits & Pricing on Subscription Dashboard →
                  </Link>
                </div>
              </div>
            </div>
          )}
          {/* REGISTERED DEVICES MODAL (Task 2 Part 3) */}
          {isDevicesModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
              <div className="w-full max-w-lg rounded-3xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between pb-4 border-b border-zinc-100 dark:border-zinc-800">
                  <div>
                    <h3 className="text-lg font-bold">Registered Devices</h3>
                    <p className="text-xs text-zinc-500">
                      Devices linked to your {subscription?.name || "Free"} plan ({devices.length} / {deviceLimit} allowed)
                    </p>
                  </div>
                  <button
                    onClick={() => setIsDevicesModalOpen(false)}
                    className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    ✕
                  </button>
                </div>

                <div className="mt-4">
                  {loadingDevices ? (
                    <div className="py-8 text-center text-xs text-zinc-500">Loading devices...</div>
                  ) : devices.length === 0 ? (
                    <div className="py-8 text-center text-xs text-zinc-500">
                      No devices currently registered. Your current device will register on your next download.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {devices.map((dev) => (
                        <div
                          key={dev.deviceId}
                          className="flex items-center justify-between rounded-2xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                        >
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                              {dev.deviceType === "Mobile" ? "📱" : dev.deviceType === "Tablet" ? "📟" : "💻"}
                            </div>
                            <div>
                              <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                                {dev.deviceName || `${dev.browser} on ${dev.deviceType}`}
                              </p>
                              <p className="text-[11px] text-zinc-400">
                                Last active: {formatDate(dev.lastActiveAt)}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveDevice(dev.deviceId)}
                            className="rounded-xl border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-950/30 transition"
                          >
                            Deregister
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-5 rounded-2xl bg-zinc-50 p-3.5 text-xs text-zinc-500 dark:bg-zinc-800/40 dark:text-zinc-400">
                    💡 <span className="font-semibold text-zinc-700 dark:text-zinc-300">Device Policy:</span>{" "}
                    Free: 1 device, Bronze: 2 devices, Silver: 3 devices, Gold: 5 devices. Deregistering an inactive device lets you download on a new device.
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
