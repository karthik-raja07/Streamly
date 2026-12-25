"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { auth, signInWithGoogle } from "@/lib/firebase";
import Header from "@/components/Header";
import Sidebar, { type PageType } from "@/components/Sidebar";
import {
  formatISTDateTime,
  formatLocationDisplay,
  formatIpDisplay,
  formatBrowserDisplay,
  formatOsDisplay,
  formatDeviceDisplay,
} from "@/lib/client-info";
import { getOrInitSessionId, trackLoginEvent } from "@/lib/session-client";
import type {
  LoginActivityDocument,
  OtpActivityLogDocument,
  TrustedDeviceDocument,
  UserSessionDocument,
} from "@/lib/models";

export default function SecurityPage() {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<{
    uid: string;
    email: string | null;
    displayName: string | null;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [search, setSearch] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Sessions state
  const [sessions, setSessions] = useState<UserSessionDocument[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [sessionToRevoke, setSessionToRevoke] = useState<UserSessionDocument | null>(null);
  const [isRevokingAllOthers, setIsRevokingAllOthers] = useState(false);
  const [showRevokeAllModal, setShowRevokeAllModal] = useState(false);

  // Login History state
  const [history, setHistory] = useState<LoginActivityDocument[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<"all" | "success" | "failed">("all");
  const [historyPage, setHistoryPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [totalHistoryCount, setTotalHistoryCount] = useState(0);

  // Trusted Devices & OTP Activity state (Part 3)
  const [trustedDevices, setTrustedDevices] = useState<
    Array<Omit<TrustedDeviceDocument, "deviceTokenHash">>
  >([]);
  const [otpActivity, setOtpActivity] = useState<OtpActivityLogDocument[]>([]);
  const [trustPeriodDays, setTrustPeriodDays] = useState<number>(30);
  const [trustedLoading, setTrustedLoading] = useState(false);
  const [trustedError, setTrustedError] = useState<string | null>(null);
  const [deviceToRemove, setDeviceToRemove] = useState<Omit<
    TrustedDeviceDocument,
    "deviceTokenHash"
  > | null>(null);
  const [removingDeviceId, setRemovingDeviceId] = useState<string | null>(null);

  // Banner feedback
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const currentSessionId = typeof window !== "undefined" ? getOrInitSessionId() : "";

  // 1. Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        setCurrentUser({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
        });
      } else {
        setCurrentUser(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // 2. Fetch Active Sessions
  const fetchSessions = useCallback(async () => {
    if (!auth.currentUser) return;
    setSessionsLoading(true);
    setSessionsError(null);

    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/sessions", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-session-id": currentSessionId,
        },
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error("Could not load active sessions");
      }

      const data = await res.json();
      setSessions(data.sessions || []);
    } catch (err) {
      setSessionsError((err as Error).message || "Failed to load sessions");
    } finally {
      setSessionsLoading(false);
    }
  }, [currentSessionId]);

  // 3. Fetch Login History
  const fetchHistory = useCallback(
    async (page: number, filter: "all" | "success" | "failed", append = false) => {
      if (!auth.currentUser) return;
      setHistoryLoading(true);
      setHistoryError(null);

      try {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(
          `/api/security/login-history?page=${page}&limit=10&status=${filter}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "x-session-id": currentSessionId,
            },
            cache: "no-store",
          }
        );

        if (!res.ok) {
          throw new Error("Could not load login history");
        }

        const data = await res.json();
        const newRecords = data.records || [];
        setHistory((prev) => (append ? [...prev, ...newRecords] : newRecords));
        setHasMoreHistory(Boolean(data.pagination?.hasMore));
        setTotalHistoryCount(data.pagination?.totalCount || 0);
      } catch (err) {
        setHistoryError((err as Error).message || "Failed to load history");
      } finally {
        setHistoryLoading(false);
      }
    },
    [currentSessionId]
  );

  const fetchTrustedDevices = useCallback(async () => {
    if (!auth.currentUser) return;
    setTrustedLoading(true);
    setTrustedError(null);

    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/trusted-devices", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-session-id": currentSessionId,
        },
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error("Could not load trusted devices");
      }

      const data = await res.json();
      setTrustedDevices(data.trustedDevices || []);
      setOtpActivity(data.otpActivity || []);
      if (typeof data.trustPeriodDays === "number") {
        setTrustPeriodDays(data.trustPeriodDays);
      }
    } catch (err) {
      setTrustedError((err as Error).message || "Failed to load trusted devices");
    } finally {
      setTrustedLoading(false);
    }
  }, [currentSessionId]);

  useEffect(() => {
    if (currentUser) {
      fetchSessions();
      fetchHistory(1, historyFilter, false);
      fetchTrustedDevices();
      setHistoryPage(1);
    }
  }, [currentUser, fetchSessions, fetchHistory, fetchTrustedDevices, historyFilter]);

  async function handleConfirmRemoveTrustedDevice() {
    if (!deviceToRemove?._id || !auth.currentUser) return;
    const idStr = deviceToRemove._id.toString();
    setRemovingDeviceId(idStr);

    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/trusted-devices/remove", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-session-id": currentSessionId,
        },
        body: JSON.stringify({ trustedDeviceId: idStr }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to remove trusted device");
      }

      const data = await res.json();
      setTrustedDevices((prev) =>
        prev.filter((d) => d._id?.toString() !== idStr)
      );
      setFeedback({
        type: "success",
        message:
          data.message ||
          "Trusted device removed. OTP verification will be required on its next login.",
      });
      setDeviceToRemove(null);
      await fetchTrustedDevices();
    } catch (err) {
      setFeedback({
        type: "error",
        message: (err as Error).message || "Error removing trusted device",
      });
    } finally {
      setRemovingDeviceId(null);
    }
  }

  // Handle Revoke Individual Session
  async function handleConfirmRevoke() {
    if (!sessionToRevoke || !auth.currentUser) return;
    setRevokingSessionId(sessionToRevoke.sessionId);

    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/sessions/revoke", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-session-id": currentSessionId,
        },
        body: JSON.stringify({ sessionId: sessionToRevoke.sessionId }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to revoke session");
      }

      setSessions((prev) =>
        prev.filter((s) => s.sessionId !== sessionToRevoke.sessionId)
      );
      setFeedback({
        type: "success",
        message: `Session on ${formatBrowserDisplay(sessionToRevoke.browser)} (${formatIpDisplay(sessionToRevoke.ipAddress)}) was revoked successfully.`,
      });
      setSessionToRevoke(null);
      await fetchSessions();
    } catch (err) {
      setFeedback({
        type: "error",
        message: (err as Error).message || "Error revoking session",
      });
    } finally {
      setRevokingSessionId(null);
    }
  }

  // Handle Revoke All Other Sessions
  async function handleConfirmRevokeOthers() {
    if (!auth.currentUser) return;
    setIsRevokingAllOthers(true);

    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/sessions/revoke-others", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-session-id": currentSessionId,
        },
        body: JSON.stringify({ currentSessionId }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to sign out of other sessions");
      }

      const data = await res.json();
      setSessions((prev) =>
        prev.filter((s) => s.isCurrent || s.sessionId === currentSessionId)
      );
      setFeedback({
        type: "success",
        message: data.message || "Signed out from all other devices successfully.",
      });
      setShowRevokeAllModal(false);
      await fetchSessions();
    } catch (err) {
      setFeedback({
        type: "error",
        message: (err as Error).message || "Error signing out of other sessions",
      });
    } finally {
      setIsRevokingAllOthers(false);
    }
  }

  // Sign in handler
  async function handleSignIn() {
    if (isSigningIn) return;
    setIsSigningIn(true);
    try {
      const { credential, redirected } = await signInWithGoogle();
      if (redirected || !credential) {
        return;
      }
      const token = await credential.user.getIdToken();
      await trackLoginEvent({ token, status: "success", forceRecord: true });
    } catch (error: unknown) {
      console.error("Sign-in failed:", error);
      const errorCode =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code)
          : "";
      const customEmail =
        typeof error === "object" &&
        error !== null &&
        "customData" in error &&
        typeof (error as { customData?: { email?: unknown } }).customData?.email === "string"
          ? (error as { customData: { email: string } }).customData.email
          : undefined;

      trackLoginEvent({
        status: "failed",
        failureReason: errorCode || "Google authentication popup was canceled or failed",
        attemptedEmail: customEmail,
        forceRecord: true,
      }).catch(() => {});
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

        <main className="min-w-0 flex-1 px-4 py-8 sm:px-8 max-w-6xl mx-auto w-full">
          {/* Header Breadcrumb & Title */}
          <div className="mb-8">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-2">
              <Link href="/" className="hover:text-zinc-900 dark:hover:text-zinc-200 transition">
                Home
              </Link>
              <span>/</span>
              <span>Settings</span>
              <span>/</span>
              <span className="text-zinc-900 dark:text-zinc-100 font-semibold">Account Security</span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400 border border-blue-500/20">
                    <svg
                      className="h-5 w-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    </svg>
                  </div>
                  Account Security
                </h1>
                <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                  Monitor active sessions, inspect device login attempts, and protect your Streamly account.
                </p>
              </div>

              {currentUser && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      fetchSessions();
                      fetchHistory(1, historyFilter, false);
                      fetchTrustedDevices();
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 shadow-2xs"
                    title="Refresh login records"
                  >
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="23 4 23 10 17 10" />
                      <polyline points="1 20 1 14 7 14" />
                      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                    </svg>
                    Refresh
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Feedback Alert */}
          {feedback && (
            <div
              className={`mb-6 flex items-center justify-between rounded-lg border p-3.5 text-xs font-medium ${
                feedback.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <svg
                  className="h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {feedback.type === "success" ? (
                    <polyline points="20 6 9 17 4 12" />
                  ) : (
                    <>
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </>
                  )}
                </svg>
                <span>{feedback.message}</span>
              </div>
              <button
                onClick={() => setFeedback(null)}
                className="text-xs font-semibold hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Loading or Unauthenticated Prompt */}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
              <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
                Checking security credentials...
              </p>
            </div>
          ) : !currentUser ? (
            <div className="my-10 flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-zinc-50/50 p-10 text-center dark:border-zinc-800 dark:bg-zinc-900/30">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400 mb-4 border border-blue-200 dark:border-blue-900/50">
                <svg
                  className="h-6 w-6"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <h2 className="text-lg font-bold">Sign In to View Security Dashboard</h2>
              <p className="mt-1.5 max-w-md text-xs text-zinc-500 dark:text-zinc-400">
                Sign in with your Google account to inspect active login sessions, monitor IP access history, and manage authorized devices.
              </p>
              <button
                onClick={handleSignIn}
                disabled={isSigningIn}
                className="mt-5 flex cursor-pointer items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 active:scale-95 disabled:opacity-50"
              >
                {isSigningIn ? "Signing in..." : "Sign In with Google"}
              </button>
            </div>
          ) : (
            <div className="space-y-8">
              {/* SECTION A: ACTIVE SESSIONS */}
              <section className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-2xs dark:border-zinc-800 dark:bg-[#121214]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                        Active Devices &amp; Sessions
                      </h2>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400 font-normal">
                        ({sessions.length} active)
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      Devices currently authorized to access your Streamly account.
                    </p>
                  </div>

                  {sessions.filter((s) => !s.isCurrent && s.sessionId !== currentSessionId).length > 0 && (
                    <button
                      onClick={() => setShowRevokeAllModal(true)}
                      className="self-start sm:self-auto inline-flex items-center gap-1.5 cursor-pointer rounded-lg border border-red-200 bg-red-50/50 px-3 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-100 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <svg
                        className="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                        <polyline points="16 17 21 12 16 7" />
                        <line x1="21" y1="12" x2="9" y2="12" />
                      </svg>
                      Sign Out From All Other Devices
                    </button>
                  )}
                </div>

                {sessionsLoading && sessions.length === 0 ? (
                  <div className="py-10 text-center">
                    <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
                    <p className="mt-2 text-xs text-zinc-500">Loading active sessions...</p>
                  </div>
                ) : sessionsError ? (
                  <div className="py-8 text-center text-red-500 text-xs">
                    {sessionsError}
                  </div>
                ) : sessions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500">
                    No active sessions found.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {sessions.map((sess) => {
                      const isCurrent = sess.isCurrent || sess.sessionId === currentSessionId;
                      return (
                        <div
                          key={sess.sessionId}
                          className="py-4 first:pt-4 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:bg-zinc-50/40 dark:hover:bg-zinc-800/20 -mx-5 sm:-mx-6 px-5 sm:px-6"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            {/* Device Icon */}
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                                isCurrent
                                  ? "border-blue-500/30 bg-blue-50 text-blue-600 dark:border-blue-500/20 dark:bg-blue-950/40 dark:text-blue-400"
                                  : "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-400"
                              }`}
                            >
                              {sess.device?.type === "Mobile" ? (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                                  <line x1="12" y1="18" x2="12.01" y2="18" />
                                </svg>
                              ) : sess.device?.type === "Tablet" ? (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
                                  <line x1="12" y1="18" x2="12.01" y2="18" />
                                </svg>
                              ) : (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                                  <line x1="8" y1="21" x2="16" y2="21" />
                                  <line x1="12" y1="17" x2="12" y2="21" />
                                </svg>
                              )}
                            </div>

                            {/* Details */}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                  {formatBrowserDisplay(sess.browser)}
                                </span>
                                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                                  on {formatOsDisplay(sess.os)}
                                </span>

                                {isCurrent && (
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                    Current session
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Location:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                                    {formatLocationDisplay(sess.location)}
                                    {formatLocationDisplay(sess.location) !== "Location unavailable" && (
                                      <span className="font-normal text-zinc-400 dark:text-zinc-500"> (approx.)</span>
                                    )}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">IP:</span>{" "}
                                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                                    {formatIpDisplay(sess.ipAddress)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Device:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatDeviceDisplay(sess.device)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Method:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {sess.loginMethod || "Google Authentication"}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Last active:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatISTDateTime(sess.lastActiveAt || sess.createdAt)}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Action Button */}
                          <div className="shrink-0 pl-12.5 sm:pl-0">
                            {isCurrent ? (
                              <span className="text-xs font-medium text-zinc-400 dark:text-zinc-500">
                                Active now
                              </span>
                            ) : (
                              <button
                                onClick={() => setSessionToRevoke(sess)}
                                disabled={revokingSessionId === sess.sessionId}
                                className="inline-flex items-center gap-1.5 cursor-pointer rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 text-xs font-medium text-red-600 transition hover:border-red-200 hover:bg-red-50 dark:border-zinc-700 dark:text-red-400 dark:hover:bg-red-950/30 disabled:opacity-50"
                              >
                                <svg
                                  className="h-3.5 w-3.5"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <circle cx="12" cy="12" r="10" />
                                  <line x1="15" y1="9" x2="9" y2="15" />
                                  <line x1="9" y1="9" x2="15" y2="15" />
                                </svg>
                                {revokingSessionId === sess.sessionId ? "Revoking..." : "Revoke Session"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* SECTION B: LOGIN HISTORY & AUDIT LOG */}
              <section className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-2xs dark:border-zinc-800 dark:bg-[#121214]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Recent Login Activity
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      Audit log of authentication attempts across browsers and devices. Timestamps displayed in Indian Standard Time (IST).
                    </p>
                  </div>

                  {/* Filter Tabs */}
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-800 text-xs self-start sm:self-auto">
                    {(["all", "success", "failed"] as const).map((tab) => (
                      <button
                        key={tab}
                        onClick={() => setHistoryFilter(tab)}
                        className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition ${
                          historyFilter === tab
                            ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-white"
                            : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                        }`}
                      >
                        {tab === "all" ? "All Attempts" : tab === "success" ? "Successful" : "Failed"}
                      </button>
                    ))}
                  </div>
                </div>

                {historyLoading && history.length === 0 ? (
                  <div className="py-12 text-center">
                    <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
                    <p className="mt-2 text-xs text-zinc-500">Loading activity records...</p>
                  </div>
                ) : historyError ? (
                  <div className="py-8 text-center text-red-500 text-xs">
                    {historyError}
                  </div>
                ) : history.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    No {historyFilter !== "all" ? historyFilter : ""} login attempts recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {history.map((record, idx) => {
                      const isSuccess = record.status === "success";
                      const locationText = formatLocationDisplay(record.location);
                      const isApprox = locationText !== "Location unavailable";
                      return (
                        <div
                          key={record._id?.toString() || idx}
                          className="py-4 first:pt-4 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:bg-zinc-50/40 dark:hover:bg-zinc-800/20 -mx-5 sm:-mx-6 px-5 sm:px-6"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            {/* Status Icon */}
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                                isSuccess
                                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                                  : "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20"
                              }`}
                            >
                              {isSuccess ? (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                  <line x1="18" y1="6" x2="6" y2="18" />
                                  <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                              )}
                            </div>

                            {/* Activity Info */}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                  {formatBrowserDisplay(record.browser)}
                                </span>
                                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                                  ({formatOsDisplay(record.os)} • {formatDeviceDisplay(record.device)})
                                </span>

                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                                    isSuccess
                                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20"
                                      : "bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/20"
                                  }`}
                                >
                                  {isSuccess ? "Success" : "Failed"}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Location:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                                    {locationText}
                                    {isApprox && <span className="font-normal text-zinc-400 dark:text-zinc-500"> (approx.)</span>}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">IP:</span>{" "}
                                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                                    {formatIpDisplay(record.ipAddress)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Method:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {record.loginMethod || "Google Authentication"}
                                  </span>
                                </span>
                              </div>

                              {!isSuccess && record.failureReason && (
                                <p className="mt-1 text-xs font-medium text-red-500">
                                  Reason: {record.failureReason}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Timestamp in IST */}
                          <div className="text-left sm:text-right shrink-0 pl-12.5 sm:pl-0">
                            <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
                              {formatISTDateTime(record.createdAt)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Load More Button */}
                {hasMoreHistory && (
                  <div className="pt-5 text-center border-t border-zinc-100 dark:border-zinc-800/80">
                    <button
                      onClick={() => {
                        const nextPage = historyPage + 1;
                        setHistoryPage(nextPage);
                        fetchHistory(nextPage, historyFilter, true);
                      }}
                      disabled={historyLoading}
                      className="cursor-pointer rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 active:scale-95 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 shadow-2xs"
                    >
                      {historyLoading ? "Loading more..." : `Load More (${totalHistoryCount - history.length} remaining)`}
                    </button>
                  </div>
                )}
              </section>

              {/* SECTION C: TRUSTED DEVICES (PART 3) */}
              <section className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-2xs dark:border-zinc-800 dark:bg-[#121214]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                        Trusted Devices
                      </h2>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400 font-normal">
                        ({trustedDevices.length} trusted &bull; {trustPeriodDays}-day window)
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      Devices verified via OTP that can sign in without a new code unless your browser, device, IP, or location changes.
                    </p>
                  </div>
                </div>

                {trustedLoading && trustedDevices.length === 0 ? (
                  <div className="py-10 text-center">
                    <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
                    <p className="mt-2 text-xs text-zinc-500">Loading trusted devices...</p>
                  </div>
                ) : trustedError ? (
                  <div className="py-8 text-center text-red-500 text-xs">
                    {trustedError}
                  </div>
                ) : trustedDevices.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    No trusted devices registered yet. Check &ldquo;Trust this device&rdquo; during OTP verification to remember a device for {trustPeriodDays} days.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {trustedDevices.map((dev) => {
                      const devId = dev._id?.toString() || "";
                      return (
                        <div
                          key={devId}
                          className="py-4 first:pt-4 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:bg-zinc-50/40 dark:hover:bg-zinc-800/20 -mx-5 sm:-mx-6 px-5 sm:px-6"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                              {dev.device?.type === "Mobile" ? (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                                  <line x1="12" y1="18" x2="12.01" y2="18" />
                                </svg>
                              ) : dev.device?.type === "Tablet" ? (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
                                  <line x1="12" y1="18" x2="12.01" y2="18" />
                                </svg>
                              ) : (
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                                  <path d="m9 12 2 2 4-4" />
                                </svg>
                              )}
                            </div>

                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                  {dev.deviceName}
                                </span>
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                                  Trusted
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Browser &amp; OS:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatBrowserDisplay(dev.browser)} &bull; {formatOsDisplay(dev.os)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Device:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatDeviceDisplay(dev.device)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Trusted:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatISTDateTime(dev.trustedAt)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Last active:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatISTDateTime(dev.lastUsedAt)}
                                  </span>
                                </span>
                                <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                <span>
                                  <span className="text-zinc-400 dark:text-zinc-500">Expires:</span>{" "}
                                  <span className="text-zinc-700 dark:text-zinc-300">
                                    {formatISTDateTime(dev.expiresAt)}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 pl-12.5 sm:pl-0">
                            <button
                              onClick={() => setDeviceToRemove(dev)}
                              disabled={removingDeviceId === devId}
                              className="inline-flex items-center gap-1.5 cursor-pointer rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 text-xs font-medium text-red-600 transition hover:border-red-200 hover:bg-red-50 dark:border-zinc-700 dark:text-red-400 dark:hover:bg-red-950/30 disabled:opacity-50"
                            >
                              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                              </svg>
                              {removingDeviceId === devId ? "Removing..." : "Remove Trusted Device"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* SECTION D: OTP VERIFICATION ACTIVITY (PART 3) */}
              <section className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-2xs dark:border-zinc-800 dark:bg-[#121214]">
                <div className="pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    OTP Verification Activity
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Audit log of email OTP challenges, verification attempts, expirations, and device trust changes.
                  </p>
                </div>

                {otpActivity.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    No OTP verification events recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {otpActivity.map((item, idx) => {
                      const badgeStyle =
                        item.status === "success"
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20"
                          : item.status === "expired"
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
                            : "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20";

                      return (
                        <div
                          key={item._id?.toString() || idx}
                          className="py-3.5 first:pt-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 -mx-5 sm:-mx-6 px-5 sm:px-6 hover:bg-zinc-50/40 dark:hover:bg-zinc-800/20 transition"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                                {item.details}
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border ${badgeStyle}`}
                              >
                                {item.status}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                              <span>
                                {formatBrowserDisplay(item.browser)} &bull; {formatOsDisplay(item.os)}
                              </span>
                              <span className="text-zinc-300 dark:text-zinc-700">•</span>
                              <span>{formatLocationDisplay(item.location)}</span>
                              <span className="text-zinc-300 dark:text-zinc-700">•</span>
                              <span className="font-mono">{formatIpDisplay(item.ipAddress)}</span>
                            </div>
                          </div>

                          <div className="shrink-0">
                            <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
                              {formatISTDateTime(item.createdAt)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>

      {/* MODAL: Revoke Individual Session Confirmation */}
      {sessionToRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-xl dark:border-zinc-800 dark:bg-[#121214]">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400 mb-4 border border-red-200 dark:border-red-900/50">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="15" y1="9" x2="9" y2="15" />
                <line x1="9" y1="9" x2="15" y2="15" />
              </svg>
            </div>

            <h3 className="text-base font-bold">Revoke Session?</h3>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Are you sure you want to revoke access for this device?
              <br />
              <strong className="text-zinc-700 dark:text-zinc-300">
                {formatBrowserDisplay(sessionToRevoke.browser)} on {formatOsDisplay(sessionToRevoke.os)} ({formatIpDisplay(sessionToRevoke.ipAddress)})
              </strong>
              <br />
              Any subsequent requests from this session will be blocked immediately.
            </p>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                onClick={() => setSessionToRevoke(null)}
                className="cursor-pointer rounded-lg border border-zinc-200 px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRevoke}
                disabled={revokingSessionId !== null}
                className="cursor-pointer rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {revokingSessionId !== null ? "Revoking..." : "Revoke Session"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Revoke All Other Sessions Confirmation */}
      {showRevokeAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-xl dark:border-zinc-800 dark:bg-[#121214]">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400 mb-4 border border-red-200 dark:border-red-900/50">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </div>

            <h3 className="text-base font-bold">Sign Out From All Other Devices?</h3>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              This will immediately sign out and revoke all other active browsers, mobile devices, and computers signed into your Streamly account.
              <br />
              <strong className="text-emerald-600 dark:text-emerald-400">
                Your current session on this device will stay active.
              </strong>
            </p>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                onClick={() => setShowRevokeAllModal(false)}
                className="cursor-pointer rounded-lg border border-zinc-200 px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRevokeOthers}
                disabled={isRevokingAllOthers}
                className="cursor-pointer rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isRevokingAllOthers ? "Signing out..." : "Sign Out Other Devices"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Remove Trusted Device Confirmation */}
      {deviceToRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-xl dark:border-zinc-800 dark:bg-[#121214]">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400 mb-4 border border-red-200 dark:border-red-900/50">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </div>

            <h3 className="text-base font-bold">Remove Trusted Device?</h3>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Are you sure you want to remove{" "}
              <strong className="text-zinc-700 dark:text-zinc-300">
                {deviceToRemove.deviceName}
              </strong>{" "}
              from your trusted devices?
              <br />
              OTP verification will be required the next time you sign in from this device.
            </p>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                onClick={() => setDeviceToRemove(null)}
                className="cursor-pointer rounded-lg border border-zinc-200 px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRemoveTrustedDevice}
                disabled={removingDeviceId !== null}
                className="cursor-pointer rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {removingDeviceId !== null ? "Removing..." : "Remove Device"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
