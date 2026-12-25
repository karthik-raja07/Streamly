"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

export type DownloadVideoInfo = {
  id: string | number;
  title: string;
  thumbnailUrl?: string;
  duration?: string;
  fileSize?: number;
  isLive?: boolean;
};

type QuotaData = {
  subscription: {
    plan: "free" | "bronze" | "silver" | "gold";
    name: string;
    isActive: boolean;
    isExpired: boolean;
  };
  quota: {
    plan: string;
    dailyLimit: number;
    completedToday: number;
    remainingQuota: number;
    quotaResetAt: string;
  };
};

interface DownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  video: DownloadVideoInfo;
  onDownloadCompleted?: () => void;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "Estimating size...";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DownloadModal({
  isOpen,
  onClose,
  video,
  onDownloadCompleted,
}: DownloadModalProps) {
  const [quotaInfo, setQuotaInfo] = useState<QuotaData | null>(null);
  const [loadingQuota, setLoadingQuota] = useState(true);
  const [step, setStep] = useState<"confirm" | "authorizing" | "downloading" | "completed" | "failed">("confirm");
  const [progress, setProgress] = useState(0);
  const [transferredBytes, setTransferredBytes] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeDownloadId, setActiveDownloadId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");

  const abortControllerRef = useRef<AbortController | null>(null);

  // Initialize secure persistent client device token
  useEffect(() => {
    if (typeof window !== "undefined") {
      let id = localStorage.getItem("streamly_device_id");
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem("streamly_device_id", id);
      }
      setDeviceId(id);
    }
  }, []);

  // Load user's subscription & quota when dialog opens
  useEffect(() => {
    if (!isOpen) {
      setStep("confirm");
      setProgress(0);
      setTransferredBytes(0);
      setErrorMsg(null);
      setActiveDownloadId(null);
      return;
    }

    let active = true;
    async function loadQuota() {
      setLoadingQuota(true);
      const user = auth.currentUser;
      if (!user) {
        if (active) setLoadingQuota(false);
        return;
      }

      try {
        const token = await user.getIdToken();
        const res = await fetch("/api/downloads/quota", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        if (res.ok) {
          const data: QuotaData = await res.json();
          if (active) {
            setQuotaInfo(data);
          }
        }
      } catch (err) {
        console.error("Failed to load quota:", err);
      } finally {
        if (active) setLoadingQuota(false);
      }
    }

    loadQuota();

    return () => {
      active = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const user = auth.currentUser;
  const isQuotaExhausted = Boolean(quotaInfo && quotaInfo.quota.remainingQuota <= 0);
  const isLive = Boolean(video.isLive);

  async function handleConfirmDownload(retryId?: string) {
    if (!user) {
      alert("Please sign in with Google to download videos.");
      return;
    }

    if (isLive) {
      alert("Live stream broadcasts cannot be downloaded.");
      return;
    }

    setStep("authorizing");
    setProgress(0);
    setTransferredBytes(0);
    setErrorMsg(null);

    let currentDownloadId = "";

    try {
      const token = await user.getIdToken();
      const clientRequestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      // 1. Authorize Download
      const authRes = await fetch("/api/downloads/authorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-device-id": deviceId,
        },
        body: JSON.stringify({
          videoId: String(video.id),
          clientRequestId,
          deviceId,
          retryDownloadId: typeof retryId === "string" ? retryId : undefined,
        }),
      });

      const authData = await authRes.json();
      if (!authRes.ok || (!authData.authorized && !authData.success) || !authData.downloadUrl) {
        setStep("failed");
        setErrorMsg(authData.error || "Failed to authorize download.");
        if (authData.quota && quotaInfo) {
          setQuotaInfo({
            ...quotaInfo,
            quota: {
              ...quotaInfo.quota,
              remainingQuota: authData.quota.remainingQuota,
              completedToday: authData.quota.completedToday,
            },
          });
        }
        return;
      }

      const { downloadId, downloadUrl, video: metaVideo } = authData;
      currentDownloadId = downloadId;
      setActiveDownloadId(downloadId);

      // 2. Mark In Progress
      fetch(`/api/downloads/${downloadId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: "in_progress" }),
      }).catch(() => {});

      setStep("downloading");

      // 3. Stream File via Fetch with ReadableStream Progress (with direct link fallback)
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      let streamedBlobUrl: string | null = null;
      try {
        const fileRes = await fetch(downloadUrl, {
          signal: abortController.signal,
        });

        if (fileRes.ok) {
          const contentLengthHeader = fileRes.headers.get("content-length");
          const totalBytes = contentLengthHeader
            ? parseInt(contentLengthHeader, 10)
            : metaVideo?.fileSize || video.fileSize || 0;

          let bytesReceived = 0;
          const chunks: Uint8Array[] = [];
          const reader = fileRes.body?.getReader();

          if (reader) {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                chunks.push(value);
                bytesReceived += value.length;
                setTransferredBytes(bytesReceived);
                if (totalBytes > 0) {
                  const pct = Math.min(99, Math.round((bytesReceived / totalBytes) * 100));
                  setProgress(pct);
                }
              }
            }
          } else {
            const blobData = await fileRes.blob();
            chunks.push(new Uint8Array(await blobData.arrayBuffer()));
          }

          setProgress(100);
          const mimeType = metaVideo?.mimeType || "video/mp4";
          const blob = new Blob(chunks as unknown as BlobPart[], { type: mimeType });
          streamedBlobUrl = URL.createObjectURL(blob);
        }
      } catch (streamErr) {
        console.warn("Stream fetch fallback activated:", streamErr);
      }

      setProgress(100);

      // 4. Trigger Native File Save
      const safeTitle = (video.title || "video")
        .replace(/[^a-zA-Z0-9_\-\s]/g, "")
        .trim()
        .replace(/\s+/g, "_")
        .slice(0, 60) || "streamly_video";

      const extension = metaVideo?.mimeType?.includes("webm") ? "webm" : "mp4";
      const downloadAnchor = document.createElement("a");
      downloadAnchor.href = streamedBlobUrl || downloadUrl;
      downloadAnchor.download = `${safeTitle}.${extension}`;
      if (!streamedBlobUrl) {
        downloadAnchor.target = "_blank";
        downloadAnchor.rel = "noopener noreferrer";
      }
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      document.body.removeChild(downloadAnchor);
      if (streamedBlobUrl) {
        setTimeout(() => URL.revokeObjectURL(streamedBlobUrl!), 2000);
      }

      // 5. Mark Completed on Server (consumes 1 daily quota)
      const completeRes = await fetch(`/api/downloads/${downloadId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: "completed" }),
      });

      const completeData = await completeRes.json();
      if (completeData.quota && quotaInfo) {
        setQuotaInfo({
          ...quotaInfo,
          quota: {
            ...quotaInfo.quota,
            completedToday: completeData.quota.completedToday,
            remainingQuota: completeData.quota.remainingQuota,
          },
        });
      }

      setStep("completed");
      if (onDownloadCompleted) onDownloadCompleted();
    } catch (err: unknown) {
      const error = err as Error;
      if (error?.name === "AbortError") {
        setStep("confirm");
        return;
      }
      console.error("Download error:", error);
      setStep("failed");
      setErrorMsg(error?.message || "Download interrupted. Your quota was not charged.");

      if (currentDownloadId && user) {
        try {
          const token = await user.getIdToken();
          fetch(`/api/downloads/${currentDownloadId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              status: "failed",
              failureReason: error?.message || "Network transfer interrupted",
            }),
          }).catch(() => {});
        } catch {
          // ignore
        }
      }
    }
  }

  function handleCancelDownload() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    if (activeDownloadId && user) {
      user.getIdToken().then((token) => {
        fetch(`/api/downloads/${activeDownloadId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            status: "interrupted",
            failureReason: "Cancelled by user",
          }),
        }).catch(() => {});
      });
    }
    setStep("confirm");
    onClose();
  }

  const planBadgeColors: Record<string, string> = {
    free: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700",
    bronze: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border-amber-300 dark:border-amber-800",
    silver: "bg-slate-100 text-slate-700 dark:bg-slate-800/80 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    gold: "bg-yellow-50 text-yellow-800 dark:bg-yellow-950/40 dark:text-yellow-400 border-yellow-300 dark:border-yellow-700",
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs transition-opacity duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== "downloading") {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-zinc-200 bg-white p-6 shadow-2xl transition-all dark:border-zinc-800 dark:bg-zinc-900">
        {/* Close Button */}
        {step !== "downloading" && (
          <button
            onClick={onClose}
            className="absolute top-4 right-4 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition"
            aria-label="Close dialog"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}

        {/* STEP 1: CONFIRMATION STATE */}
        {step === "confirm" && (
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-red-600/10 text-red-600 dark:bg-red-600/20 dark:text-red-400">
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </div>
              <div>
                <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                  Download Video
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Save high-quality MP4 for offline viewing
                </p>
              </div>
            </div>

            {/* Video Summary Card */}
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/40">
              {video.thumbnailUrl && (
                <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-700">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={video.thumbnailUrl}
                    alt={video.title}
                    className="h-full w-full object-cover"
                  />
                  {video.duration && (
                    <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[9px] font-semibold text-white">
                      {video.duration}
                    </span>
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                  {video.title}
                </p>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>Size: {formatFileSize(video.fileSize)}</span>
                  <span>•</span>
                  <span>MP4 Video</span>
                </div>
              </div>
            </div>

            {/* Quota & Plan Details */}
            {loadingQuota ? (
              <div className="mb-6 animate-pulse rounded-2xl bg-zinc-100 p-4 dark:bg-zinc-800/60 h-24" />
            ) : user && quotaInfo ? (
              <div className="mb-6 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-800/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-zinc-500">Your Subscription</span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${
                      planBadgeColors[quotaInfo.subscription.plan] || planBadgeColors.free
                    }`}
                  >
                    {quotaInfo.subscription.name} Tier
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-600 dark:text-zinc-400">Daily Downloads</span>
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {quotaInfo.quota.completedToday} / {quotaInfo.quota.dailyLimit} used
                  </span>
                </div>

                <div className="mt-2.5 flex items-center justify-between border-t border-zinc-100 pt-2.5 text-xs dark:border-zinc-800">
                  <span className="text-zinc-600 dark:text-zinc-400">Remaining Today</span>
                  <span
                    className={`font-bold ${
                      quotaInfo.quota.remainingQuota > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }`}
                  >
                    {quotaInfo.quota.remainingQuota} download{quotaInfo.quota.remainingQuota === 1 ? "" : "s"} left
                  </span>
                </div>

                {isQuotaExhausted && (
                  <div className="mt-3 rounded-xl bg-red-50 p-2.5 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-400">
                    Daily limit reached. Quota resets at 12:00 AM IST. Upgrade your tier to get more downloads.
                  </div>
                )}
              </div>
            ) : (
              <div className="mb-6 rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-center dark:border-zinc-800 dark:bg-zinc-800/30">
                <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Sign in required to download videos
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Connect your Google account to access daily downloads.
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={() => handleConfirmDownload()}
                disabled={!user || isQuotaExhausted || isLive}
                className="flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>Confirm & Download</span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: AUTHORIZING & DOWNLOADING STATE */}
        {(step === "authorizing" || step === "downloading") && (
          <div className="py-4 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-600/10 text-red-600 dark:bg-red-600/20">
              <svg className="h-7 w-7 animate-bounce" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 5v14M19 12l-7 7-7-7" />
              </svg>
            </div>

            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              {step === "authorizing" ? "Authorizing Download..." : "Downloading Media File..."}
            </h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {step === "authorizing"
                ? "Validating subscription tier and generating secure URL"
                : `${formatFileSize(transferredBytes)} transferred (${progress}%)`}
            </p>

            {/* Progress Bar */}
            <div className="mt-5 w-full overflow-hidden rounded-full bg-zinc-100 p-0.5 dark:bg-zinc-800">
              <div
                className="h-2.5 rounded-full bg-gradient-to-r from-red-600 to-rose-500 transition-all duration-200"
                style={{ width: `${step === "authorizing" ? 20 : Math.max(5, progress)}%` }}
              />
            </div>

            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={handleCancelDownload}
                className="rounded-xl border border-zinc-200 px-4 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: SUCCESS STATE */}
        {step === "completed" && (
          <div className="py-3 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>

            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              Download Completed!
            </h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Video has been saved directly to your device.
            </p>

            {quotaInfo && (
              <p className="mt-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                {quotaInfo.quota.remainingQuota} download{quotaInfo.quota.remainingQuota === 1 ? "" : "s"} left today
              </p>
            )}

            <div className="mt-6 flex items-center justify-center gap-3">
              <Link
                href="/downloads"
                onClick={onClose}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 transition"
              >
                View Downloads
              </Link>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-zinc-900 px-5 py-2 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 transition"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: FAILURE STATE */}
        {step === "failed" && (
          <div className="py-3 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </div>

            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              Download Failed
            </h3>
            <p className="mt-1 max-w-xs mx-auto text-xs text-red-600 dark:text-red-400">
              {errorMsg || "An error occurred during download."}
            </p>

            {errorMsg && errorMsg.toLowerCase().includes("device limit") && (
              <div className="mt-3">
                <Link
                  href="/downloads"
                  onClick={onClose}
                  className="inline-block text-xs font-semibold text-blue-600 hover:text-blue-500 dark:text-blue-400 underline"
                >
                  Manage Registered Devices
                </Link>
              </div>
            )}

            <p className="mt-2 text-[11px] text-zinc-500">
              Your daily quota was not deducted.
            </p>

            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 transition"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => handleConfirmDownload(activeDownloadId || undefined)}
                className="rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white hover:bg-red-700 transition"
              >
                Retry Download
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
