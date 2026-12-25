"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import CommentAvatar from "@/components/comments/CommentAvatar";
import { formatRelativeTime } from "@/components/comments/utils";
import type { ModerationStatus } from "@/components/comments/types";

interface ModerationMetrics {
  totalReports: number;
  pendingReports: number;
  reviewedReports: number;
  flaggedComments: number;
  removedComments: number;
  hiddenComments: number;
}

interface ReportDetail {
  id: string;
  reason: string;
  reasonLabel: string;
  explanation: string | null;
  status: string;
  createdAt: string;
}

interface EditHistoryEntry {
  version: number;
  text: string;
  editedAt: string;
  editorId: string;
}

interface ModerationItem {
  id: string;
  text: string;
  originalText?: string;
  userId: string;
  username: string;
  profilePicture?: string | null;
  videoId: string;
  videoTitle: string;
  parentCommentId: string | null;
  likeCount: number;
  replyCount: number;
  reportCount: number;
  moderationStatus: ModerationStatus;
  isEdited: boolean;
  isDeleted: boolean;
  editHistory?: EditHistoryEntry[];
  createdAt: string;
  updatedAt: string;
  reasons: string[];
  reports: ReportDetail[];
}

interface AuditLogItem {
  id: string;
  commentId: string;
  videoId: string | null;
  moderatorId: string;
  moderatorName: string;
  action: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  createdAt: string;
}

type TabType = "all" | "pending" | "flagged" | "hidden" | "removed" | "audit-logs";

export default function ModerationPage() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);

  // Dashboard Data State
  const [metrics, setMetrics] = useState<ModerationMetrics>({
    totalReports: 0,
    pendingReports: 0,
    reviewedReports: 0,
    flaggedComments: 0,
    removedComments: 0,
    hiddenComments: 0,
  });
  const [items, setItems] = useState<ModerationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [activeTab, setActiveTab] = useState<TabType>("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Modals State
  const [reportsModalItem, setReportsModalItem] = useState<ModerationItem | null>(null);
  const [historyModalItem, setHistoryModalItem] = useState<ModerationItem | null>(null);
  const [actionModal, setActionModal] = useState<{
    isOpen: boolean;
    comment: ModerationItem | null;
    action: "approve" | "dismiss" | "hide" | "restore" | "remove";
    title: string;
    description: string;
    defaultReason: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [isExecutingAction, setIsExecutingAction] = useState(false);

  // Auto-dismiss feedback message after 5s
  useEffect(() => {
    if (feedbackMessage) {
      const timer = setTimeout(() => setFeedbackMessage(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [feedbackMessage]);

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthChecking(false);
      if (!user) {
        setIsAuthorized(false);
        setAccessDeniedReason("Please sign in to access the Moderation Dashboard.");
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch Dashboard or Audit Logs
  const fetchData = useCallback(
    async (currentPage = 1, currentTab = activeTab) => {
      if (!currentUser) return;
      setIsLoading(true);

      try {
        const token = await currentUser.getIdToken();
        const headers = { Authorization: `Bearer ${token}` };

        if (currentTab === "audit-logs") {
          const res = await fetch(`/api/moderation/audit-logs?page=${currentPage}&limit=20`, {
            headers,
            cache: "no-store",
          });

          if (!res.ok) {
            if (res.status === 403) {
              setIsAuthorized(false);
              setAccessDeniedReason("Moderator privileges are required to view audit logs.");
              return;
            }
            throw new Error("Failed to load audit logs.");
          }

          const data = await res.json();
          setAuditLogs(data.logs || []);
          setTotalPages(data.totalPages || 1);
          setTotalCount(data.totalLogs || 0);
          setIsAuthorized(true);
        } else {
          const res = await fetch(
            `/api/moderation?status=${currentTab}&page=${currentPage}&limit=15`,
            { headers, cache: "no-store" }
          );

          if (!res.ok) {
            if (res.status === 403) {
              setIsAuthorized(false);
              setAccessDeniedReason(
                "Access denied. You do not have Streamly moderator or administrator privileges."
              );
              return;
            }
            throw new Error("Failed to load moderation data.");
          }

          const data = await res.json();
          setIsAuthorized(true);
          setMetrics(data.metrics || {
            totalReports: 0,
            pendingReports: 0,
            reviewedReports: 0,
            flaggedComments: 0,
            removedComments: 0,
            hiddenComments: 0,
          });
          setItems(data.items || []);
          setTotalPages(data.totalPages || 1);
          setTotalCount(data.totalCount || 0);
        }
      } catch (err) {
        console.error("Dashboard fetch error:", err);
        setFeedbackMessage({
          type: "error",
          text: err instanceof Error ? err.message : "Failed to load moderation data.",
        });
      } finally {
        setIsLoading(false);
      }
    },
    [currentUser, activeTab]
  );

  // Trigger fetch when tab, page, or auth changes
  useEffect(() => {
    if (!authChecking && currentUser) {
      fetchData(page, activeTab);
    }
  }, [authChecking, currentUser, activeTab, page, fetchData]);

  // Tab switch handler
  function handleTabChange(tab: TabType) {
    setActiveTab(tab);
    setPage(1);
    setSearchQuery("");
  }

  // Open confirmation modal for an action
  function promptAction(
    comment: ModerationItem,
    action: "approve" | "dismiss" | "hide" | "restore" | "remove"
  ) {
    const configs = {
      approve: {
        title: "Approve Comment",
        description:
          "This comment will be marked as approved. Any pending reports will be dismissed as reviewed.",
        defaultReason: "Comment complies with community guidelines.",
      },
      dismiss: {
        title: "Dismiss Reports",
        description:
          "All pending reports for this comment will be dismissed without altering comment visibility.",
        defaultReason: "Reports reviewed and dismissed as non-violating.",
      },
      hide: {
        title: "Hide Comment",
        description:
          "This comment will be hidden from public view. The comment author will still see it with a pending notification.",
        defaultReason: "Comment hidden for guideline review.",
      },
      restore: {
        title: "Restore Comment",
        description: "Restore this previously hidden or removed comment to normal public visibility.",
        defaultReason: "Comment restored after administrative review.",
      },
      remove: {
        title: "Permanently Remove Comment",
        description:
          "Remove this comment completely. If replies exist, it will be replaced by a '[Comment removed by moderator]' placeholder.",
        defaultReason: "Comment violates Streamly safety policies.",
      },
    };

    const cfg = configs[action];
    setActionModal({
      isOpen: true,
      comment,
      action,
      title: cfg.title,
      description: cfg.description,
      defaultReason: cfg.defaultReason,
    });
    setActionReason(cfg.defaultReason);
  }

  // Execute Moderator Action
  async function executeAction() {
    if (!actionModal || !actionModal.comment || !currentUser) return;
    setIsExecutingAction(true);

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/moderation/${actionModal.comment.id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: actionModal.action,
          reason: actionReason.trim() || actionModal.defaultReason,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to execute moderation action.");
      }

      setFeedbackMessage({
        type: "success",
        text: `Successfully executed "${actionModal.title}" for comment by @${actionModal.comment.username}.`,
      });

      setActionModal(null);
      // Refresh current list and metrics
      await fetchData(page, activeTab);
    } catch (err) {
      console.error("Action error:", err);
      setFeedbackMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to execute moderation action.",
      });
    } finally {
      setIsExecutingAction(false);
    }
  }

  // Filter items by client-side search query
  const filteredItems = items.filter((item) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.text.toLowerCase().includes(q) ||
      item.username.toLowerCase().includes(q) ||
      item.videoTitle.toLowerCase().includes(q) ||
      item.reasons.some((r) => r.toLowerCase().includes(q))
    );
  });

  // Render Status Badge
  function renderStatusBadge(status: ModerationStatus) {
    switch (status) {
      case "approved":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            Approved
          </span>
        );
      case "flagged":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-700 dark:bg-orange-950/40 dark:text-orange-400 border border-orange-200 dark:border-orange-800">
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            Flagged
          </span>
        );
      case "hidden":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 dark:bg-purple-950/40 dark:text-purple-400 border border-purple-200 dark:border-purple-800">
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
            Hidden
          </span>
        );
      case "removed":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border border-rose-200 dark:border-rose-800">
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            Removed
          </span>
        );
      case "pending":
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            Pending
          </span>
        );
    }
  }

  // 1. Loading State
  if (authChecking) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Verifying moderator privileges...
          </p>
        </div>
      </div>
    );
  }

  // 2. Unauthorized View
  if (!isAuthorized) {
    return (
      <div className="mx-auto max-w-2xl py-12 px-4">
        <div className="rounded-2xl border border-red-200 bg-red-50/50 p-8 text-center dark:border-red-900/40 dark:bg-red-950/20">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 text-red-600 dark:bg-red-900/50 dark:text-red-400">
            <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h2 className="mt-4 text-xl font-bold text-zinc-900 dark:text-zinc-100">
            Access Denied
          </h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            {accessDeniedReason || "You do not have permission to view or manage comment moderation."}
          </p>

          <div className="mt-6 rounded-xl border border-zinc-200 bg-white p-4 text-left text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            <p className="font-semibold text-zinc-900 dark:text-zinc-200">
              How to enable moderator access:
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>
                Add your account email to <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">STREAMLY_MODERATOR_EMAILS</code> in <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">.env.local</code>.
              </li>
              <li>
                Add your Firebase UID to <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">STREAMLY_MODERATOR_UIDS</code>.
              </li>
              <li>
                Or insert your UID/email into the MongoDB collection <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">moderators</code>.
              </li>
              <li>
                In local development mode without configured moderator lists, channel owners have default moderation access to their videos.
              </li>
            </ul>
          </div>

          <div className="mt-6">
            <Link
              href="/studio"
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700"
            >
              Return to Studio Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
            <Link href="/studio" className="hover:underline">
              Studio
            </Link>
            <span>/</span>
            <span className="text-zinc-900 dark:text-zinc-100 font-semibold">Moderation</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Comment Moderation &amp; Spam Protection
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Enforce community guidelines, review reported comments, and inspect moderation audit logs.
          </p>
        </div>

        <button
          onClick={() => fetchData(page, activeTab)}
          disabled={isLoading}
          className="flex cursor-pointer items-center gap-2 self-start rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 shadow-xs transition hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 sm:self-auto"
        >
          <svg
            className={`h-4 w-4 ${isLoading ? "animate-spin text-blue-600" : ""}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          <span>Refresh</span>
        </button>
      </div>

      {/* Feedback Alert */}
      {feedbackMessage && (
        <div
          className={`flex items-center justify-between rounded-xl p-3 text-xs font-medium ${
            feedbackMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
              : "bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMessage.type === "success" ? (
              <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg className="h-4 w-4 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            )}
            <span>{feedbackMessage.text}</span>
          </div>
          <button
            onClick={() => setFeedbackMessage(null)}
            className="cursor-pointer text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
          >
            &times;
          </button>
        </div>
      )}

      {/* Overview Metrics Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {/* Total Reports */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Reports</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
            {metrics.totalReports}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">All submitted reports</p>
        </div>

        {/* Pending Review */}
        <div className="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-4 shadow-xs dark:border-amber-900/40 dark:bg-amber-950/20">
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">Pending Review</p>
          <p className="mt-1 text-2xl font-bold text-amber-800 dark:text-amber-300">
            {metrics.pendingReports}
          </p>
          <p className="mt-1 text-[11px] text-amber-600/80 dark:text-amber-400/70">Awaiting action</p>
        </div>

        {/* Reviewed / Dismissed */}
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/30 p-4 shadow-xs dark:border-emerald-900/40 dark:bg-emerald-950/20">
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Reviewed</p>
          <p className="mt-1 text-2xl font-bold text-emerald-800 dark:text-emerald-300">
            {metrics.reviewedReports}
          </p>
          <p className="mt-1 text-[11px] text-emerald-600/80 dark:text-emerald-400/70">Processed reports</p>
        </div>

        {/* Flagged Comments */}
        <div className="rounded-2xl border border-orange-200/80 bg-orange-50/30 p-4 shadow-xs dark:border-orange-900/40 dark:bg-orange-950/20">
          <p className="text-xs font-semibold text-orange-700 dark:text-orange-400">Flagged</p>
          <p className="mt-1 text-2xl font-bold text-orange-800 dark:text-orange-300">
            {metrics.flaggedComments}
          </p>
          <p className="mt-1 text-[11px] text-orange-600/80 dark:text-orange-400/70">Auto or reported</p>
        </div>

        {/* Hidden Comments */}
        <div className="rounded-2xl border border-purple-200/80 bg-purple-50/30 p-4 shadow-xs dark:border-purple-900/40 dark:bg-purple-950/20">
          <p className="text-xs font-semibold text-purple-700 dark:text-purple-400">Hidden</p>
          <p className="mt-1 text-2xl font-bold text-purple-800 dark:text-purple-300">
            {metrics.hiddenComments}
          </p>
          <p className="mt-1 text-[11px] text-purple-600/80 dark:text-purple-400/70">Restricted from public</p>
        </div>

        {/* Removed Comments */}
        <div className="rounded-2xl border border-rose-200/80 bg-rose-50/30 p-4 shadow-xs dark:border-rose-900/40 dark:bg-rose-950/20">
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">Removed</p>
          <p className="mt-1 text-2xl font-bold text-rose-800 dark:text-rose-300">
            {metrics.removedComments}
          </p>
          <p className="mt-1 text-[11px] text-rose-600/80 dark:text-rose-400/70">Policy violations</p>
        </div>
      </div>

      {/* Navigation Tabs & Search Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900 sm:flex-row sm:items-center sm:justify-between">
        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            onClick={() => handleTabChange("pending")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "pending"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            Pending Review
            {metrics.pendingReports > 0 && (
              <span className="ml-1.5 rounded-full bg-white/20 px-1.5 py-0.2 text-[10px]">
                {metrics.pendingReports}
              </span>
            )}
          </button>

          <button
            onClick={() => handleTabChange("all")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "all"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            All Reported
          </button>

          <button
            onClick={() => handleTabChange("flagged")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "flagged"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            Flagged
          </button>

          <button
            onClick={() => handleTabChange("hidden")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "hidden"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            Hidden
          </button>

          <button
            onClick={() => handleTabChange("removed")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "removed"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            Removed
          </button>

          <button
            onClick={() => handleTabChange("audit-logs")}
            className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "audit-logs"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            Audit Logs
          </button>
        </div>

        {/* Search Bar */}
        {activeTab !== "audit-logs" && (
          <div className="relative w-full sm:w-64">
            <svg
              className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search comments or users..."
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50/50 py-1.5 pl-8 pr-3 text-xs text-zinc-900 placeholder-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-100"
            />
          </div>
        )}
      </div>

      {/* Content Area */}
      {activeTab === "audit-logs" ? (
        /* Audit Logs Table */
        <div className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          <div className="p-4 border-b border-zinc-200/80 dark:border-zinc-800">
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Moderation Audit Log History
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Permanent immutable log of every action taken by moderators.
            </p>
          </div>

          {isLoading ? (
            <div className="flex h-48 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                No moderation actions have been recorded yet.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-800/50 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Timestamp</th>
                    <th className="py-3 px-4 font-semibold">Moderator</th>
                    <th className="py-3 px-4 font-semibold">Action</th>
                    <th className="py-3 px-4 font-semibold">Status Change</th>
                    <th className="py-3 px-4 font-semibold">Reason</th>
                    <th className="py-3 px-4 font-semibold">Comment ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-800/40">
                      <td className="py-3 px-4 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-medium text-zinc-900 dark:text-zinc-100">
                        {log.moderatorName}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                        <span className="font-mono text-[11px]">{log.previousStatus}</span>
                        <span className="mx-1">&rarr;</span>
                        <span className="font-mono text-[11px] font-bold text-zinc-900 dark:text-zinc-100">
                          {log.newStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-xs truncate text-zinc-700 dark:text-zinc-300">
                        {log.reason}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-zinc-400">
                        {log.commentId.slice(0, 8)}...
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Comments List */
        <div className="space-y-3">
          {isLoading ? (
            <div className="flex h-48 items-center justify-center rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-200 bg-white p-12 text-center dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <h3 className="mt-3 text-sm font-bold text-zinc-900 dark:text-zinc-100">
                No items require attention
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {searchQuery
                  ? "No comments matched your search criteria."
                  : "All comments are clean and no pending reports remain in this view."}
              </p>
            </div>
          ) : (
            filteredItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700 sm:flex-row sm:items-start"
              >
                {/* Avatar */}
                <div className="shrink-0">
                  <CommentAvatar
                    src={item.profilePicture}
                    name={item.username}
                    size="md"
                  />
                </div>

                {/* Comment Info & Body */}
                <div className="min-w-0 flex-1 space-y-2">
                  {/* Top Bar: Author, Video, Status, Time */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        @{item.username}
                      </span>

                      <span className="text-zinc-300 dark:text-zinc-700">&bull;</span>

                      <Link
                        href={`/watch?v=${encodeURIComponent(item.videoId)}`}
                        className="truncate text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 max-w-[220px]"
                        title={item.videoTitle}
                        target="_blank"
                      >
                        {item.videoTitle}
                      </Link>

                      <span className="text-zinc-300 dark:text-zinc-700">&bull;</span>

                      <span className="text-[11px] text-zinc-400">
                        {formatRelativeTime(item.createdAt)}
                      </span>

                      {item.isEdited && (
                        <button
                          type="button"
                          onClick={() => setHistoryModalItem(item)}
                          className="cursor-pointer text-[11px] text-zinc-400 underline hover:text-zinc-600 dark:hover:text-zinc-200"
                        >
                          (edited)
                        </button>
                      )}
                    </div>

                    {/* Status Badge */}
                    <div>{renderStatusBadge(item.moderationStatus)}</div>
                  </div>

                  {/* Comment Body */}
                  <div className="rounded-xl bg-zinc-50 p-3 text-xs leading-relaxed text-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-200">
                    <p className="whitespace-pre-wrap break-words">{item.text}</p>
                    {item.originalText && item.originalText !== item.text && (
                      <p className="mt-2 border-t border-zinc-200/60 pt-2 text-[11px] text-zinc-500 italic dark:border-zinc-700/60 dark:text-zinc-400">
                        Original: {item.originalText}
                      </p>
                    )}
                  </div>

                  {/* Reports & Reason Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.reportCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => setReportsModalItem(item)}
                          className="flex cursor-pointer items-center gap-1 rounded-full bg-red-100/70 px-2.5 py-1 text-[11px] font-semibold text-red-700 transition hover:bg-red-200/80 dark:bg-red-950/60 dark:text-red-300 dark:hover:bg-red-900/60"
                        >
                          <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                          </svg>
                          <span>
                            {item.reportCount} {item.reportCount === 1 ? "report" : "reports"}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-zinc-400">No user reports</span>
                      )}

                      {/* Display individual reason tags */}
                      {item.reasons.map((r, idx) => (
                        <span
                          key={idx}
                          className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                        >
                          {r}
                        </span>
                      ))}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Approve / Dismiss */}
                      {item.moderationStatus !== "approved" && (
                        <button
                          type="button"
                          onClick={() => promptAction(item, "approve")}
                          className="cursor-pointer rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 border border-emerald-200 transition hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-900/40 active:scale-95"
                          title="Approve comment and dismiss pending reports"
                        >
                          Approve
                        </button>
                      )}

                      {/* Hide */}
                      {item.moderationStatus !== "hidden" && item.moderationStatus !== "removed" && (
                        <button
                          type="button"
                          onClick={() => promptAction(item, "hide")}
                          className="cursor-pointer rounded-xl bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-700 border border-purple-200 transition hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800 dark:hover:bg-purple-900/40 active:scale-95"
                          title="Hide comment from public view"
                        >
                          Hide
                        </button>
                      )}

                      {/* Restore */}
                      {(item.moderationStatus === "hidden" || item.moderationStatus === "removed") && (
                        <button
                          type="button"
                          onClick={() => promptAction(item, "restore")}
                          className="cursor-pointer rounded-xl bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 transition hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800 dark:hover:bg-blue-900/40 active:scale-95"
                          title="Restore comment to approved public view"
                        >
                          Restore
                        </button>
                      )}

                      {/* Remove */}
                      {item.moderationStatus !== "removed" && (
                        <button
                          type="button"
                          onClick={() => promptAction(item, "remove")}
                          className="cursor-pointer rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 border border-rose-200 transition hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 dark:hover:bg-rose-900/40 active:scale-95"
                          title="Permanently remove comment"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-zinc-200/80 pt-4 dark:border-zinc-800">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Page {page} of {totalPages} ({totalCount} total items)
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || isLoading}
              className="cursor-pointer rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages || isLoading}
              className="cursor-pointer rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* MODAL 1: Action Confirmation Dialog */}
      {actionModal && actionModal.isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => !isExecutingAction && setActionModal(null)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 dark:bg-zinc-900 dark:ring-zinc-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6">
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                {actionModal.title}
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {actionModal.description}
              </p>

              {/* Comment preview snippet */}
              <div className="mt-3 rounded-xl bg-zinc-100 p-3 text-xs italic text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                &ldquo;{actionModal.comment?.text}&rdquo;
              </div>

              {/* Justification / Note Input */}
              <div className="mt-4 space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Moderator Note / Reason (logged permanently):
                </label>
                <textarea
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  rows={2}
                  maxLength={500}
                  className="w-full resize-none rounded-xl border border-zinc-300 bg-white p-2.5 text-xs text-zinc-900 placeholder-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  placeholder="Enter reason for audit record..."
                />
              </div>

              {/* Modal Buttons */}
              <div className="mt-6 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  disabled={isExecutingAction}
                  className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeAction}
                  disabled={isExecutingAction}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {isExecutingAction ? (
                    <>
                      <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Confirm Action</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Associated Reports Viewer */}
      {reportsModalItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setReportsModalItem(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 dark:bg-zinc-900 dark:ring-zinc-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    Reports for @{reportsModalItem.username}
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {reportsModalItem.reports.length}{" "}
                    {reportsModalItem.reports.length === 1 ? "report" : "reports"} submitted
                  </p>
                </div>
                <button
                  onClick={() => setReportsModalItem(null)}
                  className="cursor-pointer rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  &times;
                </button>
              </div>

              {/* List of Reports */}
              <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                {reportsModalItem.reports.map((r, i) => (
                  <div
                    key={r.id || i}
                    className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/50"
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="text-red-600 dark:text-red-400">{r.reasonLabel}</span>
                      <span className="text-[10px] font-normal text-zinc-400">
                        {formatRelativeTime(r.createdAt)}
                      </span>
                    </div>
                    {r.explanation ? (
                      <p className="mt-1 text-zinc-700 dark:text-zinc-300 italic">
                        &ldquo;{r.explanation}&rdquo;
                      </p>
                    ) : (
                      <p className="mt-1 text-zinc-400 italic">No additional explanation provided.</p>
                    )}
                    <div className="mt-2 text-[10px] text-zinc-400">
                      Status: <span className="font-semibold uppercase">{r.status}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex justify-end">
                <button
                  type="button"
                  onClick={() => setReportsModalItem(null)}
                  className="cursor-pointer rounded-xl bg-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Edit History Viewer */}
      {historyModalItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setHistoryModalItem(null)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 dark:bg-zinc-900 dark:ring-zinc-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Comment Revision History
                </h3>
                <button
                  onClick={() => setHistoryModalItem(null)}
                  className="cursor-pointer rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                >
                  &times;
                </button>
              </div>

              <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                {/* Current Version */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 text-xs dark:border-blue-900/40 dark:bg-blue-950/20">
                  <div className="flex items-center justify-between font-semibold text-blue-700 dark:text-blue-400">
                    <span>Current Version</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {formatRelativeTime(historyModalItem.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-zinc-800 dark:text-zinc-200">{historyModalItem.text}</p>
                </div>

                {/* Past Revisions */}
                {(historyModalItem.editHistory || []).map((h) => (
                  <div
                    key={h.version}
                    className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/50"
                  >
                    <div className="flex items-center justify-between font-semibold text-zinc-600 dark:text-zinc-400">
                      <span>Version {h.version}</span>
                      <span className="text-[10px] font-normal text-zinc-400">
                        {formatRelativeTime(h.editedAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-zinc-700 dark:text-zinc-300">{h.text}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex justify-end">
                <button
                  type="button"
                  onClick={() => setHistoryModalItem(null)}
                  className="cursor-pointer rounded-xl bg-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

