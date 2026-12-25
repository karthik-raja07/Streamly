"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../../../lib/firebase";
import { videos as sampleVideos } from "../../../data/videos";
import Header from "../../../components/Header";
import Sidebar, { type PageType } from "../../../components/Sidebar";
import CommentSection from "../../../components/comments/CommentSection";
import DownloadModal from "../../../components/DownloadModal";
import VideoPlayer from "../../../components/VideoPlayer";
import type { PlaybackProgressEvent } from "../../../lib/useVideoPlayer";
import {
  PROGRESS_SAVE_INTERVAL_MS,
  loadLocalWatchProgress,
  saveLocalWatchProgress,
  shouldOfferResume,
} from "../../../lib/watch-progress";

type Reaction = "like" | "dislike" | null;

type ReactionData = {
  likes: number;
  dislikes: number;
  userReaction: Reaction;
};

type UserData = {
  watchLater: (number | string)[];
  watchHistory: (number | string)[];
  subscriptions: string[];
};

type WatchVideo = {
  id: number | string;
  title: string;
  description: string;
  channel: string;
  channelId?: string;
  channelSubscriberCount?: number | string;
  channelProfileImage?: string | null;
  videoUrl: string;
  thumbnailUrl: string;
  views: number | string;
  category: string;
  duration?: string;
  isEmbed: boolean;
  isLive?: boolean;
  liveStatus?: "live" | "ended";
  fileSize?: number;
};

type RelatedVideo = {
  id: number | string;
  title: string;
  channel: string;
  thumbnail: string;
  duration: string;
  views: number | string;
  category?: string;
  isShort?: boolean;
  isLive?: boolean;
};

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "00:00";
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export default function WatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);

  // Check if ID matches a sample video
  const sample = sampleVideos.find((v) => String(v.id) === String(id));

  const [video, setVideo] = useState<WatchVideo | null>(
    sample
      ? {
        id: sample.id,
        title: sample.title,
        description: `Watch ${sample.title} presented by ${sample.channel}. Explore ${sample.category.toLowerCase()} tutorials and high-quality entertainment.`,
        channel: sample.channel,
        channelSubscriberCount: "128K",
        videoUrl: sample.videoUrl,
        thumbnailUrl: sample.thumbnail,
        views: sample.views,
        category: sample.category,
        duration: sample.duration,
        isEmbed: sample.videoUrl.includes("youtube.com/embed"),
        fileSize: 0,
      }
      : null
  );

  const [loading, setLoading] = useState(!sample);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [search, setSearch] = useState("");

  const [reaction, setReaction] = useState<Reaction>(null);
  const [likes, setLikes] = useState(0);
  const [dislikes, setDislikes] = useState(0);
  const [reactionsLoaded, setReactionsLoaded] = useState(false);
  const [reactionBusy, setReactionBusy] = useState(false);

  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState<number | string>(
    sample ? "128K" : 0
  );
  const [userDataBusy, setUserDataBusy] = useState(false);
  const router = useRouter();
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [relatedVideos, setRelatedVideos] = useState<RelatedVideo[]>([]);
  const [isTheater, setIsTheater] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // Watch progress, resume & autoplay-next state
  const [initialSeekSeconds, setInitialSeekSeconds] = useState<number | null>(
    null
  );
  const [resumePositionSeconds, setResumePositionSeconds] = useState<
    number | null
  >(null);
  const [autoplayCountdown, setAutoplayCountdown] = useState<number | null>(
    null
  );
  const [autoplayCancelled, setAutoplayCancelled] = useState(false);
  const pendingDeltaRef = useRef(0);
  const lastSaveTsRef = useRef(0);
  const latestPosRef = useRef({ currentTime: 0, duration: 0 });
  const idTokenRef = useRef<string | null>(null);

  // Video download state & user quota
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [userQuota, setUserQuota] = useState<{
    plan: string;
    dailyLimit: number;
    completedToday: number;
    remainingQuota: number;
  } | null>(null);

  // 1. If not sample, fetch uploaded video from MongoDB API
  useEffect(() => {
    if (sample) return;

    let active = true;

    async function loadMongoVideo() {
      setLoading(true);
      setErrorStatus(null);

      try {
        const user = auth.currentUser;
        const headers: HeadersInit = {};
        if (user) {
          headers.Authorization = `Bearer ${await user.getIdToken()}`;
        }

        const response = await fetch(`/api/videos/${id}`, {
          headers,
          cache: "no-store",
        });

        if (!response.ok) {
          if (active) {
            setErrorStatus(response.status);
            setLoading(false);
          }
          return;
        }

        const data = await response.json();
        const v = data.video;

        if (active && v) {
          setVideo({
            id: v.videoId,
            title: v.title,
            description: v.description,
            channel: v.channelName,
            channelId: v.channelId,
            channelSubscriberCount: v.channelSubscriberCount,
            channelProfileImage: v.channelProfileImage,
            videoUrl: v.videoUrl,
            thumbnailUrl: v.thumbnailUrl,
            views: v.views,
            category: v.category,
            duration: formatDuration(v.durationSeconds),
            isEmbed: String(v.videoUrl).includes("youtube.com/embed"),
            isLive: Boolean(v.isLive),
            liveStatus: v.liveStatus,
            fileSize: v.fileSize || 0,
          });
          setSubscriberCount(v.channelSubscriberCount || 0);
          setLoading(false);
        }
      } catch (err) {
        console.error("Failed to load video:", err);
        if (active) {
          setErrorStatus(500);
          setLoading(false);
        }
      }
    }

    loadMongoVideo();

    return () => {
      active = false;
    };
  }, [id, sample]);

  // 2. Load related recommendations
  useEffect(() => {
    let active = true;

    async function loadRelated() {
      const sampleRelated: RelatedVideo[] = sampleVideos
        .filter((v) => String(v.id) !== String(id))
        .map((v) => ({
          id: v.id,
          title: v.title,
          channel: v.channel,
          thumbnail: v.thumbnail,
          duration: v.duration,
          views: v.views,
        }));

      try {
        const res = await fetch("/api/videos", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (active && Array.isArray(data.videos)) {
            const mongoRelated: RelatedVideo[] = data.videos
              .filter((v: { videoId: string }) => String(v.videoId) !== String(id))
              .map((v: { videoId: string; title: string; channelName: string; thumbnailUrl: string; durationSeconds: number | null; views: number; category?: string; isShort?: boolean; isLive?: boolean }) => ({
                id: v.videoId,
                title: v.title,
                channel: v.channelName,
                thumbnail: v.thumbnailUrl,
                duration: formatDuration(v.durationSeconds),
                views: v.views,
                category: v.category,
                isShort: Boolean(v.isShort),
                isLive: Boolean(v.isLive),
              }));

            setRelatedVideos([...mongoRelated, ...sampleRelated]);
            return;
          }
        }
      } catch (e) {
        console.error("Could not fetch related videos:", e);
      }

      if (active) setRelatedVideos(sampleRelated);
    }

    loadRelated();

    return () => {
      active = false;
    };
  }, [id]);

  // Read optional ?t= resume query param on mount / id change
  useEffect(() => {
    setAutoplayCountdown(null);
    setAutoplayCancelled(false);
    setResumePositionSeconds(null);
    pendingDeltaRef.current = 0;
    lastSaveTsRef.current = Date.now();
    latestPosRef.current = { currentTime: 0, duration: 0 };

    if (typeof window !== "undefined") {
      const tParam = Number(new URLSearchParams(window.location.search).get("t"));
      if (Number.isFinite(tParam) && tParam >= 5) {
        setInitialSeekSeconds(tParam);
      } else {
        setInitialSeekSeconds(null);
      }
    }
  }, [id]);

  const flushWatchProgress = useCallback(
    async (
      positionSeconds: number,
      durationSeconds: number,
      force = false,
      reset = false
    ) => {
      if (!video || video.isLive || video.isEmbed) return;
      if (
        !reset &&
        positionSeconds <= 0 &&
        durationSeconds <= 0 &&
        pendingDeltaRef.current <= 0
      ) {
        return;
      }
      const now = Date.now();
      if (
        !force &&
        !reset &&
        now - lastSaveTsRef.current < PROGRESS_SAVE_INTERVAL_MS
      ) {
        return;
      }

      const delta = reset ? 0 : pendingDeltaRef.current;
      pendingDeltaRef.current = 0;
      lastSaveTsRef.current = now;

      const user = auth.currentUser;
      saveLocalWatchProgress({
        videoId: String(video.id),
        positionSeconds,
        durationSeconds,
        watchedDeltaSeconds: delta,
        isShort: false,
        reset,
        userScope: user?.uid || "anon",
      });

      if (!user) return;
      try {
        const token = idTokenRef.current || (await user.getIdToken());
        idTokenRef.current = token;
        await fetch("/api/watch-progress", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            videoId: String(video.id),
            positionSeconds,
            durationSeconds,
            watchedDeltaSeconds: delta,
            isShort: false,
            reset,
          }),
          keepalive: force || reset,
        });
      } catch {
        // Non-fatal; local fallback already saved
      }
    },
    [video]
  );

  // Load saved watch progress (server for signed-in users, localStorage for anonymous)
  useEffect(() => {
    if (!video || video.isLive || video.isEmbed) return;
    let active = true;
    const videoId = String(video.id);

    const initialUid = auth.currentUser?.uid || "anon";
    const local = loadLocalWatchProgress(videoId, initialUid);
    if (shouldOfferResume(local) && initialSeekSeconds === null) {
      setResumePositionSeconds(local!.positionSeconds);
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        idTokenRef.current = null;
        return;
      }
      if (!active) return;
      try {
        const token = await user.getIdToken();
        idTokenRef.current = token;
        const res = await fetch(
          `/api/watch-progress?videoId=${encodeURIComponent(videoId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }
        );
        if (res.ok && active) {
          const data = await res.json();
          if (shouldOfferResume(data.progress) && initialSeekSeconds === null) {
            setResumePositionSeconds(data.progress.positionSeconds);
          } else {
            setResumePositionSeconds(null);
          }
        }
      } catch {
        // Ignore
      }
    });

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        void flushWatchProgress(
          latestPosRef.current.currentTime,
          latestPosRef.current.duration,
          true
        );
      }
    };

    const handlePageHide = () => {
      void flushWatchProgress(
        latestPosRef.current.currentTime,
        latestPosRef.current.duration,
        true
      );
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      active = false;
      unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
      void flushWatchProgress(
        latestPosRef.current.currentTime,
        latestPosRef.current.duration,
        true
      );
    };
  }, [video, initialSeekSeconds, flushWatchProgress]);

  const handlePlayerProgressTick = useCallback(
    (ev: PlaybackProgressEvent) => {
      pendingDeltaRef.current += ev.watchedDelta;
      latestPosRef.current = {
        currentTime: ev.currentTime,
        duration: ev.duration,
      };
      void flushWatchProgress(ev.currentTime, ev.duration, false);
    },
    [flushWatchProgress]
  );

  const handlePlayerPauseSave = useCallback(
    (ev: PlaybackProgressEvent) => {
      pendingDeltaRef.current += ev.watchedDelta;
      latestPosRef.current = {
        currentTime: ev.currentTime,
        duration: ev.duration,
      };
      void flushWatchProgress(ev.currentTime, ev.duration, true);
    },
    [flushWatchProgress]
  );

  // Select best next video for autoplay (same category first, excluding live & shorts & current)
  const nextAutoplayVideo = useMemo(() => {
    const candidates = relatedVideos.filter(
      (v) =>
        String(v.id) !== String(id) &&
        !v.isLive &&
        !v.isShort &&
        Boolean(v.thumbnail)
    );
    if (candidates.length === 0) return null;
    if (video?.category) {
      const sameCategory = candidates.find(
        (v) => v.category === video.category
      );
      if (sameCategory) return sameCategory;
    }
    return candidates[0];
  }, [relatedVideos, id, video?.category]);

  const handleVideoEnded = useCallback(() => {
    if (!autoplayCancelled && nextAutoplayVideo) {
      setAutoplayCountdown(5);
    }
  }, [autoplayCancelled, nextAutoplayVideo]);

  useEffect(() => {
    if (autoplayCountdown === null || autoplayCancelled || !nextAutoplayVideo) {
      return;
    }
    if (autoplayCountdown <= 0) {
      router.push(`/watch/${nextAutoplayVideo.id}`);
      return;
    }
    const timer = setTimeout(() => {
      setAutoplayCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoplayCountdown, autoplayCancelled, nextAutoplayVideo, router]);

  // 3. Load user data: Watch Later status, Subscription status, and Record History
  useEffect(() => {
    if (!video) return;

    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) {
          setSaved(false);
          setSubscribed(false);
        }
        return;
      }

      try {
        const token = await user.getIdToken();
        const headers = { Authorization: `Bearer ${token}` };

        const response = await fetch("/api/user-data", {
          headers,
          cache: "no-store",
        });

        if (response.ok) {
          const data: UserData = await response.json();
          if (active) {
            setSaved(data.watchLater.some((item) => String(item) === String(id)));
            setSubscribed(
              data.subscriptions.includes(video.channel) ||
              Boolean(video.channelId && data.subscriptions.includes(video.channelId))
            );
          }
        }

        // Fetch download quota
        const quotaRes = await fetch("/api/downloads/quota", {
          headers,
          cache: "no-store",
        });
        if (quotaRes.ok) {
          const qData = await quotaRes.json();
          if (active && qData.quota) {
            setUserQuota({
              plan: qData.subscription?.plan || qData.quota.plan,
              dailyLimit: qData.quota.dailyLimit,
              completedToday: qData.quota.completedToday,
              remainingQuota: qData.quota.remainingQuota,
            });
          }
        }

        // Record to watch history
        await fetch("/api/user-data", {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "addHistory",
            videoId: /^\d+$/.test(id) ? Number(id) : id,
          }),
        });
      } catch (error) {
        console.error("Failed to sync user data for watch page:", error);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [id, video]);

  // 4. Load Reactions (Likes / Dislikes)
  useEffect(() => {
    if (!video) return;

    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setReactionsLoaded(false);

      try {
        const headers: HeadersInit = {};
        if (user) {
          headers.Authorization = `Bearer ${await user.getIdToken()}`;
        }

        const response = await fetch(
          `/api/reactions?videoId=${encodeURIComponent(id)}`,
          { headers, cache: "no-store" }
        );

        if (response.ok) {
          const data: ReactionData = await response.json();
          if (active) {
            setLikes(data.likes);
            setDislikes(data.dislikes);
            setReaction(data.userReaction);
            setReactionsLoaded(true);
          }
        }
      } catch (e) {
        console.error("Failed to load reactions:", e);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [id, video]);

  // Handle Like or Dislike
  async function handleReaction(nextReaction: "like" | "dislike") {
    const user = auth.currentUser;

    if (!user) {
      alert("Please sign in with Google to Like or Dislike this video.");
      return;
    }

    const updatedReaction: Reaction =
      reaction === nextReaction ? null : nextReaction;

    setReactionBusy(true);

    try {
      const token = await user.getIdToken();

      const response = await fetch("/api/reactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          videoId: /^\d+$/.test(id) ? Number(id) : id,
          reaction: updatedReaction,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not save your reaction.");
      }

      setLikes(data.likes);
      setDislikes(data.dislikes);
      setReaction(data.userReaction);
    } catch (error) {
      console.error("Failed to save reaction:", error);
      alert(
        error instanceof Error
          ? error.message
          : "Could not save your reaction. Please try again."
      );
    } finally {
      setReactionBusy(false);
    }
  }

  // Handle Share link copy
  async function handleShare() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      alert("Could not copy the link. Please copy it from your browser.");
    }
  }

  // Handle Save to Watch Later
  async function handleSave() {
    if (userDataBusy) return;

    const user = auth.currentUser;
    if (!user) {
      alert("Please sign in with Google to save videos to Watch Later.");
      return;
    }

    setUserDataBusy(true);

    try {
      const token = await user.getIdToken();
      const action = saved ? "removeSavedVideo" : "saveVideo";

      const response = await fetch("/api/user-data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action,
          videoId: /^\d+$/.test(id) ? Number(id) : id,
        }),
      });

      if (!response.ok) {
        throw new Error("Could not update Watch Later.");
      }

      setSaved((prev) => !prev);
    } catch (error) {
      console.error("Failed to update Watch Later:", error);
      alert(
        error instanceof Error
          ? error.message
          : "Could not update Watch Later."
      );
    } finally {
      setUserDataBusy(false);
    }
  }

  // Handle Channel Subscribe / Unsubscribe
  async function handleSubscribe() {
    if (userDataBusy || !video) return;

    const user = auth.currentUser;
    if (!user) {
      alert("Please sign in with Google to subscribe to this channel.");
      return;
    }

    setUserDataBusy(true);

    try {
      const token = await user.getIdToken();
      const action = subscribed ? "unsubscribe" : "subscribe";
      const targetChannel = video.channelId || video.channel;

      const response = await fetch("/api/user-data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action,
          channel: targetChannel,
        }),
      });

      if (!response.ok) {
        throw new Error("Could not update subscription.");
      }

      setSubscribed((prev) => !prev);

      // Optimistically update displayed subscriber count if it's numeric
      if (typeof subscriberCount === "number") {
        setSubscriberCount((prev) =>
          subscribed ? Math.max(0, (prev as number) - 1) : (prev as number) + 1
        );
      }
    } catch (error) {
      console.error("Failed to update subscription:", error);
      alert(
        error instanceof Error
          ? error.message
          : "Could not update subscription."
      );
    } finally {
      setUserDataBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white text-zinc-900 dark:bg-[#0f0f0f] dark:text-zinc-100">
        <Header search={search} setSearch={setSearch} onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)} />
        <main className="mx-auto max-w-[1720px] p-6 animate-pulse">
          <div className="aspect-video w-full max-w-5xl rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
          <div className="mt-4 h-6 w-2/3 rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="mt-2 h-4 w-1/3 rounded bg-zinc-200 dark:bg-zinc-800" />
        </main>
      </div>
    );
  }

  if (errorStatus === 403) {
    return (
      <div className="min-h-screen bg-white text-zinc-900 dark:bg-[#0f0f0f] dark:text-zinc-100">
        <Header search={search} setSearch={setSearch} onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)} />
        <main className="flex flex-col items-center justify-center p-12 text-center">
          <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400">
            <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <h1 className="text-xl font-bold">This video is private</h1>
          <p className="mt-2 text-sm text-zinc-500">
            Only the channel owner has permission to view this video. If you own this video, please sign in with your channel account.
          </p>
          <Link
            href="/"
            className="mt-6 rounded-full bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
          >
            Go to Home
          </Link>
        </main>
      </div>
    );
  }

  if (!video) {
    return (
      <div className="min-h-screen bg-white text-zinc-900 dark:bg-[#0f0f0f] dark:text-zinc-100">
        <Header search={search} setSearch={setSearch} onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)} />
        <main className="flex flex-col items-center justify-center p-12 text-center">
          <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-400">
            <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h1 className="text-xl font-bold">This video isn&apos;t available anymore</h1>
          <p className="mt-2 text-sm text-zinc-500">The video link may be invalid or the video has been removed.</p>
          <Link
            href="/"
            className="mt-6 rounded-full bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
          >
            Go to Home
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100">
      <Header search={search} setSearch={setSearch} onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)} />

      {isSidebarOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div
            onClick={() => setIsSidebarOpen(false)}
            className="fixed inset-0 top-14 bg-black/50 backdrop-blur-[1px]"
            aria-hidden="true"
          />
          <div className="relative z-10 mt-14 h-[calc(100vh-3.5rem)] border-r border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#0f0f0f]">
            <Sidebar
              currentPage="Home"
              onNavigate={(page: PageType) => {
                setIsSidebarOpen(false);
                if (page === "Home") router.push("/");
                else if (page === "Downloads") router.push("/downloads");
                else if (page === "Watch Later") router.push("/watch-later");
                else router.push(`/?page=${encodeURIComponent(page)}`);
              }}
            />
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1720px] px-3 py-4 sm:px-6 sm:py-6">
        {isTheater && (
          <div className="mb-6">
            <div className="relative aspect-video max-h-[78vh] w-full overflow-hidden rounded-2xl bg-black shadow-lg">
              {video.isLive || video.videoUrl === "live_stream" ? (
                <div className="relative flex h-full w-full flex-col items-center justify-center bg-radial from-zinc-900 via-zinc-950 to-black text-white p-6">
                  <div className="absolute h-48 w-48 rounded-full bg-red-600/15 blur-3xl" />
                  <div className="relative z-10 flex flex-col items-center text-center">
                    <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-red-600 text-3xl font-extrabold text-white shadow-lg ring-4 ring-red-600/30">
                      {video.channel.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="flex items-center gap-2 rounded-full bg-red-600/90 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                      LIVE STREAM BROADCAST
                    </div>
                    <h2 className="mt-3 text-lg sm:text-xl font-bold tracking-tight text-zinc-100 max-w-md">
                      {video.title}
                    </h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Broadcasting live from Streamly Studio • Interactive Live Chat Open
                    </p>
                  </div>
                </div>
              ) : video.isEmbed ? (
                <iframe
                  key={String(video.id)}
                  src={video.videoUrl}
                  title={video.title}
                  className="h-full w-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                />
              ) : (
                <VideoPlayer
                  key={String(video.id)}
                  src={video.videoUrl}
                  poster={video.thumbnailUrl}
                  title={video.title}
                  autoPlay
                  isTheater={isTheater}
                  onToggleTheater={() => setIsTheater((prev) => !prev)}
                  initialSeekSeconds={initialSeekSeconds}
                  onProgressTick={handlePlayerProgressTick}
                  onPauseSave={handlePlayerPauseSave}
                  onEnded={handleVideoEnded}
                  resumePrompt={
                    resumePositionSeconds !== null
                      ? {
                          positionSeconds: resumePositionSeconds,
                          onRestart: () => {
                            void flushWatchProgress(
                              0,
                              latestPosRef.current.duration,
                              true,
                              true
                            );
                          },
                          onDismiss: () => setResumePositionSeconds(null),
                        }
                      : null
                  }
                  autoplayNext={
                    autoplayCountdown !== null &&
                    !autoplayCancelled &&
                    nextAutoplayVideo
                      ? {
                          nextVideo: nextAutoplayVideo,
                          countdownSeconds: autoplayCountdown,
                          onPlayNow: () =>
                            router.push(`/watch/${nextAutoplayVideo.id}`),
                          onCancel: () => {
                            setAutoplayCancelled(true);
                            setAutoplayCountdown(null);
                          },
                        }
                      : null
                  }
                />
              )}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-6 lg:flex-row">
          {/* Primary Column: Video Player & Main Metadata */}
          <div className="min-w-0 flex-1">
            {/* 16:9 Responsive Video Player */}
            {!isTheater && (
            <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black shadow-lg">
              {video.isLive || video.videoUrl === "live_stream" ? (
                <div className="relative flex h-full w-full flex-col items-center justify-center bg-radial from-zinc-900 via-zinc-950 to-black text-white p-6">
                  {/* Glowing backdrop elements */}
                  <div className="absolute h-48 w-48 rounded-full bg-red-600/15 blur-3xl" />

                  <div className="relative z-10 flex flex-col items-center text-center">
                    <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-red-600 text-3xl font-extrabold text-white shadow-lg ring-4 ring-red-600/30">
                      {video.channel.slice(0, 2).toUpperCase()}
                    </div>

                    <div className="flex items-center gap-2 rounded-full bg-red-600/90 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                      LIVE STREAM BROADCAST
                    </div>

                    <h2 className="mt-3 text-lg sm:text-xl font-bold tracking-tight text-zinc-100 max-w-md">
                      {video.title}
                    </h2>

                    <p className="mt-1 text-xs text-zinc-400">
                      Broadcasting live from Streamly Studio • Interactive Live Chat Open
                    </p>
                  </div>
                </div>
              ) : video.isEmbed ? (
                <iframe
                  key={String(video.id)}
                  src={video.videoUrl}
                  title={video.title}
                  className="h-full w-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                />
              ) : (
                <VideoPlayer
                  key={String(video.id)}
                  src={video.videoUrl}
                  poster={video.thumbnailUrl}
                  title={video.title}
                  autoPlay
                  isTheater={isTheater}
                  onToggleTheater={() => setIsTheater((prev) => !prev)}
                  initialSeekSeconds={initialSeekSeconds}
                  onProgressTick={handlePlayerProgressTick}
                  onPauseSave={handlePlayerPauseSave}
                  onEnded={handleVideoEnded}
                  resumePrompt={
                    resumePositionSeconds !== null
                      ? {
                          positionSeconds: resumePositionSeconds,
                          onRestart: () => {
                            void flushWatchProgress(
                              0,
                              latestPosRef.current.duration,
                              true,
                              true
                            );
                          },
                          onDismiss: () => setResumePositionSeconds(null),
                        }
                      : null
                  }
                  autoplayNext={
                    autoplayCountdown !== null &&
                    !autoplayCancelled &&
                    nextAutoplayVideo
                      ? {
                          nextVideo: nextAutoplayVideo,
                          countdownSeconds: autoplayCountdown,
                          onPlayNow: () =>
                            router.push(`/watch/${nextAutoplayVideo.id}`),
                          onCancel: () => {
                            setAutoplayCancelled(true);
                            setAutoplayCountdown(null);
                          },
                        }
                      : null
                  }
                />
              )}
            </div>
            )}

            {/* Video Title & Live Status */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {video.isLive && (
                <span className="flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-white shadow-xs">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" />
                  LIVE
                </span>
              )}
              <h1 className="text-xl font-bold leading-snug sm:text-2xl">
                {video.title}
              </h1>
            </div>

            {/* Channel Info & Actions Bar */}
            <div className="mt-4 flex flex-col gap-4 border-b border-zinc-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
              {/* Channel Block & Subscribe */}
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-3">
                  {video.channelId ? (
                    <Link
                      href={`/channel/${video.channelId}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white shadow-xs transition hover:opacity-90"
                    >
                      {video.channel.slice(0, 2).toUpperCase()}
                    </Link>
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white shadow-xs">
                      {video.channel.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0">
                    {video.channelId ? (
                      <Link
                        href={`/channel/${video.channelId}`}
                        className="flex items-center gap-1 font-semibold text-zinc-900 transition hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400"
                      >
                        <span className="truncate">{video.channel}</span>
                        <svg
                          className="h-3.5 w-3.5 shrink-0 text-zinc-400"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                        >
                          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                        </svg>
                      </Link>
                    ) : (
                      <p className="flex items-center gap-1 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="truncate">{video.channel}</span>
                        <svg
                          className="h-3.5 w-3.5 shrink-0 text-zinc-400"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                        >
                          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                        </svg>
                      </p>
                    )}
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {typeof subscriberCount === "number"
                        ? `${subscriberCount.toLocaleString()} subscribers`
                        : `${subscriberCount} subscribers`}
                    </p>
                  </div>
                </div>

                {/* YouTube Subscribe Button */}
                <button
                  onClick={handleSubscribe}
                  disabled={userDataBusy}
                  className={`cursor-pointer rounded-full px-5 py-2.5 text-sm font-semibold transition active:scale-95 disabled:cursor-wait ${subscribed
                      ? "border border-zinc-300 bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                      : "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 shadow-xs"
                    }`}
                >
                  {subscribed ? (
                    <span className="flex items-center gap-1.5">
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      Subscribed
                    </span>
                  ) : (
                    "Subscribe"
                  )}
                </button>
              </div>

              {/* Action Buttons: Like/Dislike joined pill, Share, Save */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Joined Like / Dislike Pill */}
                <div className="flex items-center overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <button
                    onClick={() => handleReaction("like")}
                    disabled={reactionBusy || !reactionsLoaded}
                    aria-pressed={reaction === "like"}
                    title="I like this"
                    className={`flex cursor-pointer items-center gap-2 px-4 py-2 text-sm font-medium transition hover:bg-zinc-200 active:bg-zinc-300 disabled:cursor-wait dark:hover:bg-zinc-700 ${reaction === "like"
                        ? "bg-zinc-200 text-blue-600 dark:bg-zinc-700 dark:text-blue-400 font-semibold"
                        : "text-zinc-800 dark:text-zinc-200"
                      }`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill={reaction === "like" ? "currentColor" : "none"}
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8a3 3 0 0 1 2 3l-1 5h5a3 3 0 0 1 3 4l-2 6a3 3 0 0 1-3 2H7" />
                    </svg>
                    <span>{reactionsLoaded ? likes : "…"}</span>
                  </button>

                  <div className="h-6 w-px bg-zinc-300 dark:bg-zinc-700" />

                  <button
                    onClick={() => handleReaction("dislike")}
                    disabled={reactionBusy || !reactionsLoaded}
                    aria-pressed={reaction === "dislike"}
                    aria-label="Dislike video"
                    title="I dislike this"
                    className={`flex cursor-pointer items-center gap-2 px-3.5 py-2 text-sm font-medium transition hover:bg-zinc-200 active:bg-zinc-300 disabled:cursor-wait dark:hover:bg-zinc-700 ${reaction === "dislike"
                        ? "bg-zinc-200 text-blue-600 dark:bg-zinc-700 dark:text-blue-400 font-semibold"
                        : "text-zinc-800 dark:text-zinc-200"
                      }`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill={reaction === "dislike" ? "currentColor" : "none"}
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M7 14V3H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3Zm0 0 5 8a3 3 0 0 0 2-3l-1-5h5a3 3 0 0 0 3-4l-2-6a3 3 0 0 0-3-2H7" />
                    </svg>
                    <span>{reactionsLoaded ? dislikes : "…"}</span>
                  </button>
                </div>

                {/* Share Button */}
                <button
                  onClick={handleShare}
                  className="flex cursor-pointer items-center gap-2 rounded-full bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-200 active:scale-95 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  {copied ? (
                    <>
                      <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      <span className="text-emerald-600 font-semibold">Link copied!</span>
                    </>
                  ) : (
                    <>
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                        <polyline points="16 6 12 2 8 6" />
                        <line x1="12" y1="2" x2="12" y2="15" />
                      </svg>
                      <span>Share</span>
                    </>
                  )}
                </button>

                {/* Save to Watch Later Button */}
                <button
                  onClick={handleSave}
                  disabled={userDataBusy}
                  className={`flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition active:scale-95 disabled:cursor-wait ${saved
                      ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 font-semibold"
                      : "bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    }`}
                >
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill={saved ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                  </svg>
                  <span>{saved ? "Saved" : "Save"}</span>
                </button>

                {/* Download Button */}
                {!video.isLive && (
                  <button
                    onClick={() => {
                      if (!auth.currentUser) {
                        alert("Please sign in with Google to download videos.");
                        return;
                      }
                      setIsDownloadModalOpen(true);
                    }}
                    title="Download video for offline viewing"
                    className="flex cursor-pointer items-center gap-2 rounded-full bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-200 active:scale-95 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    <svg
                      className="h-4 w-4"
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
                    <span>Download</span>
                    {userQuota && (
                      <span
                        className={`ml-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          userQuota.remainingQuota > 0
                            ? "bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200"
                            : "bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400"
                        }`}
                      >
                        {userQuota.remainingQuota}/{userQuota.dailyLimit}
                      </span>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* YouTube Description Card */}
            <div
              onClick={() => setDescriptionExpanded((prev) => !prev)}
              className="mt-4 cursor-pointer rounded-2xl bg-zinc-100 p-4 transition hover:bg-zinc-200/70 dark:bg-zinc-800/60 dark:hover:bg-zinc-800"
            >
              <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                <span>{typeof video.views === "number" ? video.views.toLocaleString() : video.views} views</span>
                {video.duration && (
                  <>
                    <span>•</span>
                    <span>Duration: {video.duration}</span>
                  </>
                )}
                <span>•</span>
                <span className="rounded-md bg-zinc-200 px-2 py-0.5 text-xs text-zinc-700 dark:bg-zinc-700 dark:text-zinc-300">
                  #{video.category}
                </span>
              </div>

              <div className={`mt-2 text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-line ${descriptionExpanded ? "" : "line-clamp-2"}`}>
                <p>{video.description || "No description provided."}</p>
              </div>

              <button
                className="mt-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100"
                onClick={(e) => {
                  e.stopPropagation();
                  setDescriptionExpanded((prev) => !prev);
                }}
              >
                {descriptionExpanded ? "Show less" : "...more"}
              </button>
            </div>

            {/* Streamly Comment Section */}
            <CommentSection videoId={id} />
          </div>

          {/* Secondary Column: Up Next / Recommended List */}
          <aside className="w-full shrink-0 lg:w-96">
            <h2 className="mb-3 text-base font-bold text-zinc-900 dark:text-zinc-100">
              {video.isLive ? "More from Streamly" : "Up next"}
            </h2>

            <div className="flex flex-col gap-3">
              {relatedVideos.map((item) => (
                <Link
                  key={String(item.id)}
                  href={`/watch/${item.id}`}
                  className="group flex gap-2.5 rounded-xl p-1.5 transition hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                >
                  {/* Compact Thumbnail */}
                  <div className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.thumbnail}
                      alt={item.title}
                      className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      loading="lazy"
                    />
                    <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-semibold text-white">
                      {item.duration}
                    </span>
                  </div>

                  {/* Compact Info */}
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-zinc-900 group-hover:text-red-600 dark:text-zinc-100 dark:group-hover:text-red-400">
                      {item.title}
                    </h3>
                    <p className="mt-1 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {item.channel}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {typeof item.views === "number" ? item.views.toLocaleString() : item.views} views
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </aside>
        </div>
      </main>

      {/* Video Download Confirmation & Progress Modal */}
      {isDownloadModalOpen && (
        <DownloadModal
          isOpen={isDownloadModalOpen}
          onClose={() => setIsDownloadModalOpen(false)}
          video={{
            id: video.id,
            title: video.title,
            thumbnailUrl: video.thumbnailUrl,
            duration: video.duration,
            fileSize: video.fileSize,
            isLive: video.isLive,
          }}
          onDownloadCompleted={() => {
            const user = auth.currentUser;
            if (user) {
              user.getIdToken().then((token) => {
                fetch("/api/downloads/quota", {
                  headers: { Authorization: `Bearer ${token}` },
                })
                  .then((r) => r.json())
                  .then((d) => {
                    if (d.quota) {
                      setUserQuota({
                        plan: d.subscription?.plan || d.quota.plan,
                        dailyLimit: d.quota.dailyLimit,
                        completedToday: d.quota.completedToday,
                        remainingQuota: d.quota.remainingQuota,
                      });
                    }
                  })
                  .catch(() => {});
              });
            }
          }}
        />
      )}
    </div>
  );
}
