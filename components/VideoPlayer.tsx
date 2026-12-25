"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  PLAYBACK_SPEEDS,
  PlaybackProgressEvent,
  SubtitleTrackInfo,
  formatPlaybackTime,
  getCloudinaryFramePreviewUrl,
  isEditableTarget,
  useVideoPlayer,
} from "@/lib/useVideoPlayer";

export interface ResumePromptConfig {
  positionSeconds: number;
  onResume?: () => void;
  onRestart?: () => void;
  onDismiss: () => void;
}

export interface AutoplayNextConfig {
  nextVideo: {
    id: string | number;
    title: string;
    channel: string;
    thumbnail: string;
    duration: string;
  };
  countdownSeconds: number;
  onPlayNow: () => void;
  onCancel: () => void;
}

export interface VideoPlayerProps {
  src?: string | null;
  poster?: string | null;
  title?: string;
  autoPlay?: boolean;
  isTheater?: boolean;
  onToggleTheater?: () => void;
  subtitleTracks?: SubtitleTrackInfo[];
  onEnded?: () => void;
  onProgressTick?: (event: PlaybackProgressEvent) => void;
  onPauseSave?: (event: PlaybackProgressEvent) => void;
  initialSeekSeconds?: number | null;
  resumePrompt?: ResumePromptConfig | null;
  autoplayNext?: AutoplayNextConfig | null;
  className?: string;
}

export default function VideoPlayer({
  src,
  poster,
  title,
  autoPlay = false,
  isTheater = false,
  onToggleTheater,
  subtitleTracks,
  onEnded,
  onProgressTick,
  onPauseSave,
  initialSeekSeconds = null,
  resumePrompt = null,
  autoplayNext = null,
  className = "",
}: VideoPlayerProps) {
  const {
    videoRef,
    containerRef,
    isPlaying,
    isLoading,
    isBuffering,
    hasEnded,
    errorMessage,
    currentTime,
    duration,
    remainingTime,
    bufferedEnd,
    volume,
    isMuted,
    playbackRate,
    isFullscreen,
    isPiP,
    isPiPSupported,
    hasSubtitles,
    subtitlesEnabled,
    qualityLabel,
    togglePlayPause,
    seekTo,
    seekBy,
    setVolume,
    toggleMute,
    setPlaybackRate,
    toggleFullscreen,
    togglePictureInPicture,
    toggleSubtitles,
    reloadSource,
  } = useVideoPlayer({
    src,
    autoPlay,
    subtitleTracks,
    onEnded,
    onProgressTick,
    onPauseSave,
  });

  const appliedInitialSeekRef = useRef<string | null>(null);
  useEffect(() => {
    const key = src ? `${src}:${initialSeekSeconds}` : null;
    if (
      key &&
      initialSeekSeconds !== null &&
      initialSeekSeconds > 0 &&
      duration > 0 &&
      appliedInitialSeekRef.current !== key
    ) {
      appliedInitialSeekRef.current = key;
      seekTo(Math.min(initialSeekSeconds, Math.max(0, duration - 1)));
    }
  }, [src, initialSeekSeconds, duration, seekTo]);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const [isPointerInside, setIsPointerInside] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [hoverSeekTime, setHoverSeekTime] = useState<number | null>(null);
  const [hoverSeekPct, setHoverSeekPct] = useState<number>(0);
  const [failedPreviewSec, setFailedPreviewSec] = useState<number | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const speedMenuRef = useRef<HTMLDivElement | null>(null);

  const showFeedback = useCallback((label: string) => {
    setActionFeedback(label);
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setActionFeedback(null);
    }, 900);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    if (!isPlaying || isSpeedMenuOpen || isSeeking) {
      setControlsVisible(true);
      return;
    }
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, 2800);
  }, [clearHideTimer, isPlaying, isSpeedMenuOpen, isSeeking]);

  useEffect(() => {
    if (!isPlaying || isSpeedMenuOpen || isSeeking || errorMessage) {
      clearHideTimer();
      setControlsVisible(true);
    } else {
      scheduleHideControls();
    }
    return () => clearHideTimer();
  }, [
    isPlaying,
    isSpeedMenuOpen,
    isSeeking,
    errorMessage,
    clearHideTimer,
    scheduleHideControls,
  ]);

  useEffect(() => {
    if (!isSpeedMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        speedMenuRef.current &&
        !speedMenuRef.current.contains(event.target as Node)
      ) {
        setIsSpeedMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isSpeedMenuOpen]);

  const handleUserActivity = useCallback(() => {
    setControlsVisible(true);
    scheduleHideControls();
  }, [scheduleHideControls]);

  // Keyboard shortcuts for normal video player
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      if (errorMessage) return;

      const key = e.key;
      if (key === " ") {
        e.preventDefault();
        showFeedback(isPlaying ? "Paused" : "Playing");
        togglePlayPause();
        handleUserActivity();
      } else if (key === "ArrowLeft") {
        e.preventDefault();
        seekBy(-5);
        showFeedback("-5s");
        handleUserActivity();
      } else if (key === "ArrowRight") {
        e.preventDefault();
        seekBy(5);
        showFeedback("+5s");
        handleUserActivity();
      } else if (key === "ArrowUp") {
        e.preventDefault();
        const nextVol = Math.min(1, (isMuted ? 0 : volume) + 0.1);
        setVolume(nextVol);
        showFeedback(`Volume ${Math.round(nextVol * 100)}%`);
        handleUserActivity();
      } else if (key === "ArrowDown") {
        e.preventDefault();
        const nextVol = Math.max(0, (isMuted ? 0 : volume) - 0.1);
        setVolume(nextVol);
        showFeedback(nextVol === 0 ? "Muted" : `Volume ${Math.round(nextVol * 100)}%`);
        handleUserActivity();
      } else if (key === "m" || key === "M") {
        e.preventDefault();
        showFeedback(isMuted || volume === 0 ? "Unmuted" : "Muted");
        toggleMute();
        handleUserActivity();
      } else if (key === "f" || key === "F") {
        e.preventDefault();
        void toggleFullscreen();
        handleUserActivity();
      } else if (key === "Escape" && isFullscreen) {
        e.preventDefault();
        void toggleFullscreen();
        handleUserActivity();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    errorMessage,
    isPlaying,
    isMuted,
    volume,
    isFullscreen,
    togglePlayPause,
    seekBy,
    setVolume,
    toggleMute,
    toggleFullscreen,
    handleUserActivity,
    showFeedback,
  ]);

  const computeSeekTimeFromClientX = useCallback(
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
    const { time, pct } = computeSeekTimeFromClientX(e.clientX);
    setHoverSeekTime(time);
    setHoverSeekPct(pct);
    seekTo(time);
  };

  const handleProgressPointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (duration <= 0) return;
    const { time, pct } = computeSeekTimeFromClientX(e.clientX);
    setHoverSeekTime(time);
    setHoverSeekPct(pct);
    if (isSeeking) {
      seekTo(time);
    }
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSeeking) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsSeeking(false);
      scheduleHideControls();
    }
  };

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPct =
    duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;
  const effectiveVolume = isMuted ? 0 : volume;
  const showControls =
    controlsVisible || !isPlaying || isSpeedMenuOpen || isSeeking || isPointerInside;

  return (
    <div
      ref={containerRef}
      onMouseMove={handleUserActivity}
      onMouseEnter={() => {
        setIsPointerInside(true);
        handleUserActivity();
      }}
      onMouseLeave={() => {
        setIsPointerInside(false);
        if (isPlaying && !isSpeedMenuOpen && !isSeeking) {
          scheduleHideControls();
        }
      }}
      onTouchStart={handleUserActivity}
      className={`group relative flex h-full w-full select-none items-center justify-center overflow-hidden bg-black text-white ${className}`}
    >
      {/* HTML5 Video Element (Native controls disabled) */}
      <video
        ref={videoRef}
        src={src || undefined}
        poster={poster || undefined}
        controls={false}
        playsInline
        preload="metadata"
        onClick={() => {
          setIsSpeedMenuOpen(false);
          togglePlayPause();
          handleUserActivity();
        }}
        onDoubleClick={() => {
          void toggleFullscreen();
        }}
        aria-label={title || "Video player"}
        className="h-full w-full cursor-pointer object-contain"
      >
        {subtitleTracks?.map((track) => (
          <track
            key={`${track.src}-${track.srclang}`}
            kind="subtitles"
            src={track.src}
            srcLang={track.srclang}
            label={track.label}
            default={track.default}
          />
        ))}
      </video>

      {/* Top Gradient & Metadata Bar (Visible with controls) */}
      {(title || qualityLabel) && (
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-3 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-4 py-3 transition-opacity duration-200 ${
            showControls ? "opacity-100" : "opacity-0"
          }`}
        >
          <p className="truncate text-sm font-medium text-white/95 drop-shadow">
            {title || ""}
          </p>
          {qualityLabel && (
            <span className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-white backdrop-blur-sm">
              {qualityLabel}
            </span>
          )}
        </div>
      )}

      {/* Keyboard Action HUD Feedback */}
      {actionFeedback && !errorMessage && (
        <div className="pointer-events-none absolute top-12 right-4 z-30 rounded-lg bg-black/80 px-3 py-1.5 text-xs font-semibold text-white shadow-lg ring-1 ring-white/15 backdrop-blur-sm">
          {actionFeedback}
        </div>
      )}

      {/* Buffering / Loading Spinner */}
      {(isLoading || isBuffering) && !errorMessage && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <div className="flex flex-col items-center gap-2">
            <div className="h-11 w-11 animate-spin rounded-full border-4 border-white/25 border-t-white" />
            <span className="text-xs font-medium text-white/90">
              {isLoading ? "Loading video..." : "Buffering..."}
            </span>
          </div>
        </div>
      )}

      {/* Central Play / Replay Button when Paused or Ended */}
      {!isPlaying && !isLoading && !isBuffering && !errorMessage && !(hasEnded && autoplayNext) && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlayPause();
            handleUserActivity();
          }}
          aria-label={hasEnded ? "Replay video" : "Play video"}
          className="absolute flex h-16 w-16 items-center justify-center rounded-full bg-black/70 text-white shadow-xl ring-1 ring-white/20 backdrop-blur-md transition hover:scale-105 hover:bg-red-600 focus:outline-none focus:ring-2 focus:ring-white"
        >
          {hasEnded ? (
            <svg
              className="h-7 w-7"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          ) : (
            <svg
              className="ml-0.5 h-8 w-8"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
        </button>
      )}

      {/* Resume Playback Prompt */}
      {resumePrompt && !hasEnded && !errorMessage && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-3 right-3 bottom-16 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/85 px-3.5 py-2.5 text-xs text-white shadow-xl backdrop-blur-md sm:left-4 sm:right-auto"
        >
          <span className="font-medium text-white/95">
            Continue watching from{" "}
            <strong className="text-white">
              {formatPlaybackTime(resumePrompt.positionSeconds)}
            </strong>
            ?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                seekTo(resumePrompt.positionSeconds);
                if (!isPlaying) {
                  void videoRef.current?.play().catch(() => {});
                }
                resumePrompt.onResume?.();
                resumePrompt.onDismiss();
              }}
              className="cursor-pointer rounded-lg bg-red-600 px-3 py-1 font-semibold text-white transition hover:bg-red-700"
            >
              Resume
            </button>
            <button
              type="button"
              onClick={() => {
                seekTo(0);
                if (!isPlaying) {
                  void videoRef.current?.play().catch(() => {});
                }
                resumePrompt.onRestart?.();
                resumePrompt.onDismiss();
              }}
              className="cursor-pointer rounded-lg bg-white/15 px-3 py-1 font-medium text-white transition hover:bg-white/25"
            >
              Start Over
            </button>
            <button
              type="button"
              onClick={resumePrompt.onDismiss}
              aria-label="Dismiss resume prompt"
              className="cursor-pointer rounded-md p-1 text-white/70 transition hover:bg-white/10 hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Autoplay Next Video Countdown Overlay */}
      {hasEnded && autoplayNext && !errorMessage && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-zinc-900/95 p-4 text-white shadow-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Up Next in {autoplayNext.countdownSeconds}s
            </p>
            <div className="mt-3 flex gap-3">
              <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-xl bg-zinc-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={autoplayNext.nextVideo.thumbnail}
                  alt={autoplayNext.nextVideo.title}
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-1 right-1 rounded bg-black/85 px-1.5 py-0.5 text-[10px] font-semibold">
                  {autoplayNext.nextVideo.duration}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 text-sm font-bold text-white">
                  {autoplayNext.nextVideo.title}
                </h3>
                <p className="mt-1 truncate text-xs text-zinc-400">
                  {autoplayNext.nextVideo.channel}
                </p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={autoplayNext.onCancel}
                className="cursor-pointer rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={autoplayNext.onPlayNow}
                className="cursor-pointer rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                Play Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error / Missing Source Overlay */}
      {errorMessage && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center backdrop-blur-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/20 text-red-400">
            <svg
              className="h-6 w-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <p className="max-w-md text-sm font-medium text-white/95">
            {errorMessage}
          </p>
          {src && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                reloadSource();
              }}
              className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200"
            >
              Retry Playback
            </button>
          )}
        </div>
      )}

      {/* Bottom Controls Overlay */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2.5 pt-8 transition-opacity duration-200 sm:px-4 sm:pb-3 ${
          showControls ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {/* Draggable Progress / Seek Bar */}
        <div
          ref={progressBarRef}
          role="slider"
          aria-label="Seek video"
          aria-valuemin={0}
          aria-valuemax={Math.floor(duration)}
          aria-valuenow={Math.floor(currentTime)}
          tabIndex={0}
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
          className="group/bar relative mb-2 flex h-4 cursor-pointer touch-none items-center"
        >
          {/* Hover Frame Preview + Timestamp Tooltip */}
          {hoverSeekTime !== null && duration > 0 && (() => {
            const previewSec = Math.floor(hoverSeekTime);
            const previewUrl =
              failedPreviewSec !== previewSec
                ? getCloudinaryFramePreviewUrl(src, previewSec, 160, 90)
                : null;
            return (
              <div
                style={{ left: `clamp(84px, ${hoverSeekPct}%, calc(100% - 84px))` }}
                className="pointer-events-none absolute bottom-6 -translate-x-1/2 flex flex-col items-center overflow-hidden rounded-xl border border-white/20 bg-black/95 shadow-2xl"
              >
                {previewUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={previewUrl}
                    alt={`Preview at ${formatPlaybackTime(hoverSeekTime)}`}
                    onError={() => setFailedPreviewSec(previewSec)}
                    className="h-[90px] w-[160px] object-cover bg-zinc-900"
                  />
                )}
                <span className="px-2 py-1 text-[11px] font-semibold tabular-nums text-white">
                  {formatPlaybackTime(hoverSeekTime)}
                </span>
              </div>
            );
          })()}

          {/* Track Background */}
          <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover/bar:h-1.5">
            {/* Buffered Progress */}
            <div
              style={{ width: `${bufferedPct}%` }}
              className="absolute inset-y-0 left-0 bg-white/40"
            />
            {/* Active Playback Progress */}
            <div
              style={{ width: `${progressPct}%` }}
              className="absolute inset-y-0 left-0 bg-red-600"
            />
          </div>

          {/* Scrub Thumb */}
          <div
            style={{ left: `${progressPct}%` }}
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 scale-0 rounded-full bg-red-600 shadow ring-2 ring-white transition-transform group-hover/bar:scale-100"
          />
        </div>

        {/* Bottom Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left Controls: Play/Pause, -10s, +10s, Volume, Time */}
          <div className="flex items-center gap-1 sm:gap-2">
            {/* Play / Pause */}
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white transition hover:bg-white/15"
            >
              {isPlaying ? (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
                </svg>
              ) : (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            {/* Rewind 10s */}
            <button
              type="button"
              onClick={() => seekBy(-10)}
              aria-label="Rewind 10 seconds"
              title="Rewind 10s"
              className="flex h-8 items-center gap-0.5 rounded-lg px-1.5 text-xs font-medium text-white/90 transition hover:bg-white/15 hover:text-white"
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
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
              <span>10</span>
            </button>

            {/* Forward 10s */}
            <button
              type="button"
              onClick={() => seekBy(10)}
              aria-label="Forward 10 seconds"
              title="Forward 10s"
              className="flex h-8 items-center gap-0.5 rounded-lg px-1.5 text-xs font-medium text-white/90 transition hover:bg-white/15 hover:text-white"
            >
              <span>10</span>
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>

            {/* Volume Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted || effectiveVolume === 0 ? "Unmute" : "Mute"}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-white transition hover:bg-white/15"
              >
                {isMuted || effectiveVolume === 0 ? (
                  <svg
                    className="h-5 w-5"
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
                ) : effectiveVolume < 0.5 ? (
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </svg>
                ) : (
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </svg>
                )}
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={effectiveVolume}
                onChange={(e) => setVolume(parseFloat(e.target.value))}
                aria-label="Volume"
                className="hidden h-1 w-20 cursor-pointer accent-white sm:block"
              />
            </div>

            {/* Time Readout: Current / Total (-Remaining) */}
            <div className="ml-1 flex items-center gap-1.5 text-xs tabular-nums text-white/90">
              <span>{formatPlaybackTime(currentTime)}</span>
              <span className="text-white/50">/</span>
              <span className="text-white/75">{formatPlaybackTime(duration)}</span>
              {duration > 0 && (
                <span className="hidden text-white/55 md:inline">
                  (-{formatPlaybackTime(remainingTime)})
                </span>
              )}
            </div>
          </div>

          {/* Right Controls: Subtitles (real tracks), Speed, PiP, Theater, Fullscreen */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            {hasSubtitles && (
              <button
                type="button"
                onClick={toggleSubtitles}
                aria-label={subtitlesEnabled ? "Disable captions" : "Enable captions"}
                title="Subtitles/CC"
                className={`flex h-8 items-center rounded-lg px-2 text-xs font-semibold transition ${
                  subtitlesEnabled
                    ? "bg-white text-black"
                    : "text-white/90 hover:bg-white/15"
                }`}
              >
                CC
              </button>
            )}

            {/* Playback Speed Menu */}
            <div ref={speedMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setIsSpeedMenuOpen((prev) => !prev)}
                aria-label="Playback speed"
                aria-expanded={isSpeedMenuOpen}
                className="flex h-8 items-center rounded-lg px-2 text-xs font-semibold text-white/95 transition hover:bg-white/15"
              >
                {playbackRate === 1 ? "1×" : `${playbackRate}×`}
              </button>

              {isSpeedMenuOpen && (
                <div className="absolute bottom-10 right-0 z-30 w-28 overflow-hidden rounded-xl border border-white/15 bg-neutral-900/95 py-1 shadow-xl backdrop-blur-md">
                  <div className="border-b border-white/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Speed
                  </div>
                  {PLAYBACK_SPEEDS.map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      onClick={() => {
                        setPlaybackRate(speed);
                        setIsSpeedMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition hover:bg-white/10 ${
                        playbackRate === speed
                          ? "font-semibold text-red-400"
                          : "text-white/90"
                      }`}
                    >
                      <span>{speed === 1 ? "Normal (1×)" : `${speed}×`}</span>
                      {playbackRate === speed && <span>✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Picture-in-Picture */}
            {isPiPSupported && (
              <button
                type="button"
                onClick={() => void togglePictureInPicture()}
                aria-label={
                  isPiP ? "Exit Picture-in-Picture" : "Picture-in-Picture"
                }
                title="Picture-in-Picture"
                className={`hidden h-8 w-8 items-center justify-center rounded-lg transition sm:flex ${
                  isPiP
                    ? "bg-white/20 text-white"
                    : "text-white/90 hover:bg-white/15"
                }`}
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
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <rect x="12" y="11" width="7" height="6" rx="1" />
                </svg>
              </button>
            )}

            {/* Theater Mode */}
            {onToggleTheater && !isFullscreen && (
              <button
                type="button"
                onClick={onToggleTheater}
                aria-label={isTheater ? "Exit theater mode" : "Theater mode"}
                title={isTheater ? "Default view" : "Theater mode"}
                className={`hidden h-8 w-8 items-center justify-center rounded-lg transition lg:flex ${
                  isTheater
                    ? "bg-white/20 text-white"
                    : "text-white/90 hover:bg-white/15"
                }`}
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
                  {isTheater ? (
                    <rect x="4" y="6" width="16" height="12" rx="2" />
                  ) : (
                    <rect x="2" y="5" width="20" height="14" rx="2" />
                  )}
                </svg>
              </button>
            )}

            {/* Fullscreen */}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white/90 transition hover:bg-white/15 hover:text-white"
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
      </div>
    </div>
  );
}
