"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  type PlaybackProgressEvent,
  formatPlaybackTime,
  getCloudinaryFramePreviewUrl,
  isEditableTarget,
  useVideoPlayer,
} from "@/lib/useVideoPlayer";
import {
  PROGRESS_SAVE_INTERVAL_MS,
  loadLocalWatchProgress,
  saveLocalWatchProgress,
  shouldOfferResume,
} from "@/lib/watch-progress";
import type { VideoItem } from "@/app/page";

interface ShortsPlayerProps {
  shorts: VideoItem[];
  initialIndex?: number;
}

function getDefaultLikes(short?: VideoItem): number {
  if (!short) return 0;
  if (typeof short.views === "number" && short.views > 0) {
    return Math.round(short.views / 25);
  }
  return 1200;
}

function formatLikes(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 100_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export default function ShortsPlayer({
  shorts,
  initialIndex = 0,
}: ShortsPlayerProps) {
  const [currentIndex, setCurrentIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, shorts.length - 1))
  );
  const [copied, setCopied] = useState(false);
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [hoverSeekTime, setHoverSeekTime] = useState<number | null>(null);
  const [hoverSeekPct, setHoverSeekPct] = useState<number>(0);
  const [failedPreviewSec, setFailedPreviewSec] = useState<number | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((label: string) => {
    setActionFeedback(label);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setActionFeedback(null);
    }, 900);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const activeShort = shorts[currentIndex];

  // Dynamic reaction & like count states
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState<number>(() =>
    getDefaultLikes(activeShort)
  );
  const [reactionBusy, setReactionBusy] = useState(false);

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const pendingDeltaRef = useRef(0);
  const lastSaveTsRef = useRef(0);
  const latestPosRef = useRef({ currentTime: 0, duration: 0 });
  const idTokenRef = useRef<string | null>(null);
  const [resumeShortSeconds, setResumeShortSeconds] = useState<number | null>(
    null
  );

  const flushShortProgress = useCallback(
    async (
      videoId: string,
      positionSeconds: number,
      durationSeconds: number,
      force = false
    ) => {
      if (
        positionSeconds <= 0 &&
        durationSeconds <= 0 &&
        pendingDeltaRef.current <= 0
      ) {
        return;
      }
      const now = Date.now();
      if (!force && now - lastSaveTsRef.current < PROGRESS_SAVE_INTERVAL_MS) {
        return;
      }
      const delta = pendingDeltaRef.current;
      pendingDeltaRef.current = 0;
      lastSaveTsRef.current = now;

      const user = auth.currentUser;
      saveLocalWatchProgress({
        videoId,
        positionSeconds,
        durationSeconds,
        watchedDeltaSeconds: delta,
        isShort: true,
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
            videoId,
            positionSeconds,
            durationSeconds,
            watchedDeltaSeconds: delta,
            isShort: true,
          }),
          keepalive: force,
        });
      } catch {
        // Non-fatal; local fallback already saved
      }
    },
    []
  );

  const handleShortProgressTick = useCallback(
    (ev: PlaybackProgressEvent) => {
      if (!activeShort) return;
      pendingDeltaRef.current += ev.watchedDelta;
      latestPosRef.current = {
        currentTime: ev.currentTime,
        duration: ev.duration,
      };
      void flushShortProgress(
        String(activeShort.id),
        ev.currentTime,
        ev.duration,
        false
      );
    },
    [activeShort, flushShortProgress]
  );

  const handleShortPauseSave = useCallback(
    (ev: PlaybackProgressEvent) => {
      if (!activeShort) return;
      pendingDeltaRef.current += ev.watchedDelta;
      latestPosRef.current = {
        currentTime: ev.currentTime,
        duration: ev.duration,
      };
      void flushShortProgress(
        String(activeShort.id),
        ev.currentTime,
        ev.duration,
        true
      );
    },
    [activeShort, flushShortProgress]
  );

  const handleShortEnded = useCallback(() => {
    if (currentIndex < shorts.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    }
  }, [currentIndex, shorts.length]);

  const {
    videoRef,
    containerRef,
    isPlaying,
    isLoading,
    isBuffering,
    errorMessage,
    currentTime,
    duration,
    bufferedEnd,
    volume,
    isMuted,
    isFullscreen,
    hasSubtitles,
    subtitlesEnabled,
    qualityLabel,
    togglePlayPause,
    seekTo,
    seekBy,
    setVolume,
    toggleMute,
    toggleFullscreen,
    toggleSubtitles,
    reloadSource,
  } = useVideoPlayer({
    src: activeShort?.videoUrl,
    autoPlay: true,
    initialMuted: true,
    loop: shorts.length <= 1,
    onEnded: handleShortEnded,
    onProgressTick: handleShortProgressTick,
    onPauseSave: handleShortPauseSave,
  });

  // Load saved progress for current Short (non-intrusive resume chip) and flush on switch/leave
  useEffect(() => {
    if (!activeShort) return;
    const shortId = String(activeShort.id);
    let active = true;
    pendingDeltaRef.current = 0;
    lastSaveTsRef.current = Date.now();
    latestPosRef.current = { currentTime: 0, duration: 0 };
    setResumeShortSeconds(null);

    async function loadShortProgress() {
      const user = auth.currentUser;
      const local = loadLocalWatchProgress(shortId, user?.uid || "anon");
      if (active && shouldOfferResume(local)) {
        setResumeShortSeconds(local!.positionSeconds);
      }

      if (!user) {
        idTokenRef.current = null;
        return;
      }
      try {
        const token = await user.getIdToken();
        idTokenRef.current = token;
        const res = await fetch(
          `/api/watch-progress?videoId=${encodeURIComponent(shortId)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }
        );
        if (res.ok && active) {
          const data = await res.json();
          if (shouldOfferResume(data.progress)) {
            setResumeShortSeconds(data.progress.positionSeconds);
          } else {
            setResumeShortSeconds(null);
          }
        }
      } catch {
        // Ignore
      }
    }

    void loadShortProgress();

    const handleVisibilityOrHide = () => {
      if (document.visibilityState === "hidden") {
        void flushShortProgress(
          shortId,
          latestPosRef.current.currentTime,
          latestPosRef.current.duration,
          true
        );
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrHide);
    window.addEventListener("pagehide", handleVisibilityOrHide);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", handleVisibilityOrHide);
      window.removeEventListener("pagehide", handleVisibilityOrHide);
      void flushShortProgress(
        shortId,
        latestPosRef.current.currentTime,
        latestPosRef.current.duration,
        true
      );
    };
  }, [activeShort, flushShortProgress]);

  // Sync real reaction and like count from server whenever activeShort changes
  useEffect(() => {
    if (!activeShort) return;

    let active = true;
    const shortId = String(activeShort.id);

    setLikesCount(getDefaultLikes(activeShort));
    setLiked(false);

    async function loadReactions() {
      try {
        const user = auth.currentUser;
        const headers: HeadersInit = {};
        if (user) {
          const token = await user.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }

        const res = await fetch(
          `/api/reactions?videoId=${encodeURIComponent(shortId)}`,
          {
            headers,
            cache: "no-store",
          }
        );

        if (res.ok) {
          const data = await res.json();
          if (active) {
            if (typeof data.likes === "number") {
              setLikesCount(data.likes);
            }
            setLiked(data.userReaction === "like");
          }
        }
      } catch (err) {
        console.error("Failed to load short reactions:", err);
      }
    }

    loadReactions();

    const unsubscribe = onAuthStateChanged(auth, () => {
      loadReactions();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activeShort]);

  const handleNext = useCallback(() => {
    if (currentIndex < shorts.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    }
  }, [currentIndex, shorts.length]);

  const handlePrev = useCallback(() => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  }, [currentIndex]);

  // Handle like toggle with instant optimistic update & backend synchronization
  async function handleLikeToggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (!activeShort || reactionBusy) return;

    const user = auth.currentUser;
    if (!user) {
      alert("Please sign in with Google to like this Short.");
      return;
    }

    const nextLiked = !liked;
    const prevLiked = liked;
    const prevCount = likesCount;

    setLiked(nextLiked);
    setLikesCount((prev) => (nextLiked ? prev + 1 : Math.max(0, prev - 1)));
    setReactionBusy(true);

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/reactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          videoId: String(activeShort.id),
          reaction: nextLiked ? "like" : null,
        }),
      });

      if (!res.ok) {
        setLiked(prevLiked);
        setLikesCount(prevCount);
        const data = await res.json().catch(() => null);
        alert(data?.error || "Could not save your like. Please try again.");
      } else {
        const data = await res.json();
        if (typeof data.likes === "number") {
          setLikesCount(data.likes);
        }
        setLiked(data.userReaction === "like");
      }
    } catch (err) {
      console.error("Failed to toggle short like:", err);
      setLiked(prevLiked);
      setLikesCount(prevCount);
    } finally {
      setReactionBusy(false);
    }
  }

  // Keyboard shortcuts & Shorts navigation (Arrow Up / Down / Left / Right / Space / M / F / Escape)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        handlePrev();
      } else if (e.key === " ") {
        e.preventDefault();
        showFeedback(isPlaying ? "Paused" : "Playing");
        togglePlayPause();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekBy(-5);
        showFeedback("-5s");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekBy(5);
        showFeedback("+5s");
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        showFeedback(isMuted || volume === 0 ? "Unmuted" : "Muted");
        toggleMute();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === "Escape" && isFullscreen) {
        e.preventDefault();
        void toggleFullscreen();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    handleNext,
    handlePrev,
    togglePlayPause,
    seekBy,
    toggleMute,
    toggleFullscreen,
    isPlaying,
    isMuted,
    volume,
    isFullscreen,
    showFeedback,
  ]);

  async function handleShare(e: React.MouseEvent) {
    e.stopPropagation();
    if (!activeShort) return;
    const url = `${window.location.origin}/watch/${activeShort.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  }

  const computeHoverFromClientX = useCallback(
    (clientX: number) => {
      const bar = progressBarRef.current;
      if (!bar || duration <= 0) return { time: 0, pct: 0 };
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
      return { time: pct * duration, pct: pct * 100 };
    },
    [duration]
  );

  const handleProgressPointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsSeeking(true);
    const { time, pct } = computeHoverFromClientX(e.clientX);
    setHoverSeekTime(time);
    setHoverSeekPct(pct);
    seekTo(time);
  };

  const handleProgressPointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (duration <= 0) return;
    const { time, pct } = computeHoverFromClientX(e.clientX);
    setHoverSeekTime(time);
    setHoverSeekPct(pct);
    if (isSeeking) {
      e.stopPropagation();
      seekTo(time);
    }
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeeking) return;
    e.stopPropagation();
    e.currentTarget.releasePointerCapture(e.pointerId);
    setIsSeeking(false);
    setHoverSeekTime(null);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isSeeking) return;
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isSeeking || touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY;
    if (typeof endY !== "number") return;
    const deltaY = touchStartYRef.current - endY;
    touchStartYRef.current = null;
    if (deltaY > 55) {
      handleNext();
    } else if (deltaY < -55) {
      handlePrev();
    }
  };

  if (!activeShort) {
    return (
      <div className="flex h-96 items-center justify-center text-zinc-500">
        No Shorts available.
      </div>
    );
  }

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPct =
    duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;
  const effectiveVolume = isMuted ? 0 : volume;

  return (
    <div className="flex flex-col items-center justify-center py-4">
      {/* Container: Vertical video + Side controls */}
      <div className="flex items-center gap-4">
        {/* Main 9:16 Video Player Container */}
        <div
          ref={containerRef}
          onClick={() => {
            setIsVolumeOpen(false);
            togglePlayPause();
          }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="group relative aspect-[9/16] h-[78vh] max-h-[720px] w-[350px] cursor-pointer select-none overflow-hidden rounded-3xl bg-black shadow-2xl ring-1 ring-zinc-800 sm:w-[380px]"
        >
          {/* HTML5 Video Element (Native controls disabled) */}
          <video
            ref={videoRef}
            key={String(activeShort.id)}
            src={activeShort.videoUrl}
            poster={activeShort.thumbnail}
            controls={false}
            loop={shorts.length <= 1}
            playsInline
            preload="metadata"
            aria-label={activeShort.title}
            className="h-full w-full object-cover"
          />

          {/* Top Controls: Shorts Badge + Compact Volume / Captions / Fullscreen */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-none absolute left-4 right-4 top-4 z-20 flex items-start justify-between"
          >
            <div className="flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs font-bold text-white backdrop-blur-md">
              <svg
                className="h-4 w-4 text-red-500"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M17.77 10.32l-1.2-.5L18 9.06a3.74 3.74 0 00-3.5-5.06c-.76 0-1.47.24-2.07.65L6 8.52a3.75 3.75 0 00-.47 6.16l1.2.5L5.3 16a3.75 3.75 0 004.86 4.94l6.43-3.87a3.75 3.75 0 001.18-6.75zM10 14.5v-5l4.5 2.5-4.5 2.5z" />
              </svg>
              <span>Shorts</span>
              {qualityLabel && (
                <span className="ml-1 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">
                  {qualityLabel}
                </span>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5">
              {hasSubtitles && (
                <button
                  type="button"
                  onClick={toggleSubtitles}
                  aria-label={
                    subtitlesEnabled ? "Disable captions" : "Enable captions"
                  }
                  title="Captions"
                  className={`flex h-9 items-center justify-center rounded-full px-2.5 text-[11px] font-bold backdrop-blur-md transition ${
                    subtitlesEnabled
                      ? "bg-white text-black"
                      : "bg-black/60 text-white hover:bg-black/80"
                  }`}
                >
                  CC
                </button>
              )}

              {/* Compact Volume + Vertical Slider */}
              <div
                className="relative flex flex-col items-center"
                onMouseEnter={() => setIsVolumeOpen(true)}
                onMouseLeave={() => setIsVolumeOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => {
                    toggleMute();
                    setIsVolumeOpen(true);
                  }}
                  aria-label={isMuted || effectiveVolume === 0 ? "Unmute" : "Mute"}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80"
                  title={isMuted || effectiveVolume === 0 ? "Unmute" : "Mute"}
                >
                  {isMuted || effectiveVolume === 0 ? (
                    <svg
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <line x1="23" y1="9" x2="17" y2="15" />
                      <line x1="17" y1="9" x2="23" y2="15" />
                    </svg>
                  ) : (
                    <svg
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                    </svg>
                  )}
                </button>

                {isVolumeOpen && (
                  <div className="mt-1.5 flex h-24 w-9 items-center justify-center rounded-full bg-black/75 py-2 backdrop-blur-md ring-1 ring-white/15">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={effectiveVolume}
                      onChange={(e) => setVolume(parseFloat(e.target.value))}
                      aria-label="Short volume"
                      className="h-1.5 w-20 -rotate-90 cursor-pointer accent-white"
                    />
                  </div>
                )}
              </div>

              {/* Fullscreen Toggle */}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80"
              >
                {isFullscreen ? (
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                  </svg>
                ) : (
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M15 3h6v6" />
                    <path d="M9 21H3v-6" />
                    <path d="M21 3l-7 7" />
                    <path d="M3 21l7-7" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Keyboard Action HUD Feedback */}
          {actionFeedback && !errorMessage && (
            <div className="pointer-events-none absolute top-16 right-4 z-30 rounded-full bg-black/80 px-3 py-1 text-xs font-semibold text-white shadow-lg ring-1 ring-white/15 backdrop-blur-sm">
              {actionFeedback}
            </div>
          )}

          {/* Buffering / Loading Spinner */}
          {(isLoading || isBuffering) && !errorMessage && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25">
              <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/25 border-t-white" />
            </div>
          )}

          {/* Error Overlay */}
          {errorMessage && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center backdrop-blur-sm"
            >
              <p className="text-xs font-medium text-white/95">{errorMessage}</p>
              <button
                type="button"
                onClick={reloadSource}
                className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-neutral-200"
              >
                Retry
              </button>
            </div>
          )}

          {/* Center Play/Pause Indicator (shown when paused) */}
          {!isPlaying && !isLoading && !isBuffering && !errorMessage && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25 backdrop-blur-[1px]">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/70 text-white shadow-xl ring-1 ring-white/20">
                <svg
                  className="h-8 w-8 translate-x-0.5"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
              </div>
            </div>
          )}

          {/* Bottom Video Metadata Overlay + Thin Seekable Progress Bar */}
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-5 pb-5 pt-10 text-white">
            {/* Non-intrusive Resume Chip when partially watched */}
            {resumeShortSeconds !== null && (
              <div className="pointer-events-auto mb-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    seekTo(resumeShortSeconds);
                    setResumeShortSeconds(null);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-red-600/90 px-3 py-1 text-[11px] font-semibold text-white shadow-md backdrop-blur-sm transition hover:bg-red-600"
                >
                  <span>Resume {formatPlaybackTime(resumeShortSeconds)}</span>
                </button>
              </div>
            )}

            {/* Unobtrusive Time Display when paused or seeking */}
            {(!isPlaying || isSeeking) && duration > 0 && (
              <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/95 backdrop-blur-sm">
                <span>{formatPlaybackTime(currentTime)}</span>
                <span className="text-white/50">/</span>
                <span className="text-white/80">
                  {formatPlaybackTime(duration)}
                </span>
              </div>
            )}

            {/* Channel info */}
            <div className="pointer-events-auto mb-2 flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white shadow-md">
                {activeShort.channel.slice(0, 2).toUpperCase()}
              </div>
              <span className="text-sm font-bold text-white drop-shadow-sm">
                @{activeShort.channel}
              </span>
            </div>

            {/* Title */}
            <p className="line-clamp-2 text-sm font-semibold text-white drop-shadow-md">
              {activeShort.title}
            </p>

            {/* Sound tag */}
            <div className="mt-2 flex items-center gap-2 text-xs text-zinc-300 drop-shadow-sm">
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M9 18V5l12-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
              <span className="truncate">
                Original audio - @{activeShort.channel}
              </span>
            </div>
          </div>

          {/* Thin Bottom Touch/Pointer Seekable Progress Bar */}
          <div
            ref={progressBarRef}
            role="slider"
            aria-label="Seek Short"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(currentTime)}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={handleProgressPointerDown}
            onPointerMove={handleProgressPointerMove}
            onPointerUp={handleProgressPointerUp}
            onPointerCancel={handleProgressPointerUp}
            onMouseLeave={() => {
              if (!isSeeking) setHoverSeekTime(null);
            }}
            onPointerLeave={() => {
              if (!isSeeking) setHoverSeekTime(null);
            }}
            className="group/shortbar absolute inset-x-0 bottom-0 z-30 flex h-4 cursor-pointer touch-none items-end"
          >
            {/* Compact 9:16 Hover Frame Preview */}
            {hoverSeekTime !== null && duration > 0 && (() => {
              const previewSec = Math.floor(hoverSeekTime);
              const previewUrl =
                failedPreviewSec !== previewSec
                  ? getCloudinaryFramePreviewUrl(activeShort.videoUrl, previewSec, 90, 160)
                  : null;
              return (
                <div
                  style={{ left: `clamp(50px, ${hoverSeekPct}%, calc(100% - 50px))` }}
                  className="pointer-events-none absolute bottom-5 -translate-x-1/2 flex flex-col items-center overflow-hidden rounded-xl border border-white/20 bg-black/95 shadow-2xl"
                >
                  {previewUrl && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={previewUrl}
                      alt={`Preview at ${formatPlaybackTime(hoverSeekTime)}`}
                      onError={() => setFailedPreviewSec(previewSec)}
                      className="h-[120px] w-[68px] object-cover bg-zinc-900"
                    />
                  )}
                  <span className="px-2 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                    {formatPlaybackTime(hoverSeekTime)}
                  </span>
                </div>
              );
            })()}

            <div className="relative h-1 w-full bg-white/25 transition-all group-hover/shortbar:h-1.5">
              <div
                style={{ width: `${bufferedPct}%` }}
                className="absolute inset-y-0 left-0 bg-white/40"
              />
              <div
                style={{ width: `${progressPct}%` }}
                className="absolute inset-y-0 left-0 bg-red-600"
              />
            </div>
          </div>
        </div>

        {/* Right Floating Action Controls */}
        <div className="flex flex-col items-center gap-4 py-2">
          {/* Like Button */}
          <button
            type="button"
            onClick={handleLikeToggle}
            disabled={reactionBusy}
            title={liked ? "Unlike Short" : "Like Short"}
            className="flex cursor-pointer flex-col items-center gap-1 transition active:scale-90 disabled:opacity-75"
          >
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full shadow-md backdrop-blur-md transition-all duration-200 ${
                liked
                  ? "scale-105 bg-red-600 text-white ring-2 ring-red-400"
                  : "bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              }`}
            >
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill={liked ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth={liked ? "0" : "2"}
              >
                <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
              </svg>
            </div>
            <span
              className={`text-[11px] font-semibold transition-colors ${
                liked
                  ? "font-bold text-red-600 dark:text-red-400"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              {formatLikes(likesCount)}
            </span>
          </button>

          {/* Share Button */}
          <button
            type="button"
            onClick={handleShare}
            className="flex cursor-pointer flex-col items-center gap-1 transition active:scale-90"
            title="Share Short"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-800 shadow-md backdrop-blur-md transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700">
              {copied ? (
                <svg
                  className="h-5 w-5 text-emerald-500"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="18" cy="5" r="3" />
                  <circle cx="6" cy="12" r="3" />
                  <circle cx="18" cy="19" r="3" />
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                </svg>
              )}
            </div>
            <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
              {copied ? "Copied" : "Share"}
            </span>
          </button>

          {/* Full Watch Page / Details Link */}
          <Link
            href={`/watch/${activeShort.id}`}
            className="flex cursor-pointer flex-col items-center gap-1 transition active:scale-90"
            title="Open Watch Page"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-800 shadow-md backdrop-blur-md transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700">
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
              Comments
            </span>
          </Link>

          {/* Vertical Navigation Controls: Prev & Next */}
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={handlePrev}
              disabled={currentIndex === 0}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700 shadow-sm transition hover:bg-zinc-50 disabled:opacity-30 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
              title="Previous Short (Up Arrow)"
            >
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <polyline points="18 15 12 9 6 15" />
              </svg>
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={currentIndex === shorts.length - 1}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700 shadow-sm transition hover:bg-zinc-50 disabled:opacity-30 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
              title="Next Short (Down Arrow)"
            >
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Shorts Thumbnail Strip */}
      <div className="mt-8 flex flex-col items-center">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Shorts Playlist ({currentIndex + 1} of {shorts.length})
        </p>
        <div className="no-scrollbar flex gap-3 overflow-x-auto p-2">
          {shorts.map((short, idx) => (
            <button
              key={String(short.id)}
              onClick={() => {
                setCurrentIndex(idx);
              }}
              className={`group relative h-28 w-20 shrink-0 cursor-pointer overflow-hidden rounded-xl transition ${
                idx === currentIndex
                  ? "scale-105 shadow-md ring-2 ring-red-600"
                  : "opacity-60 hover:opacity-100"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={short.thumbnail}
                alt={short.title}
                className="h-full w-full object-cover"
              />
              <span className="py-0.2 absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[9px] font-bold text-white">
                {short.duration}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
