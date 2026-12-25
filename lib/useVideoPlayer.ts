"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

export const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export interface SubtitleTrackInfo {
  src: string;
  label: string;
  srclang: string;
  default?: boolean;
}

const STREAMLY_VIDEO_PLAY_EVENT = "streamly:video-play";

export function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const totalSecs = Math.floor(seconds);
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest("[contenteditable='true']"));
}

export function getCloudinaryFramePreviewUrl(
  src: string | null | undefined,
  seconds: number,
  width = 160,
  height = 90
): string | null {
  if (!src || typeof src !== "string") return null;
  const marker = "/video/upload/";
  const idx = src.indexOf(marker);
  if (idx === -1) return null;

  const prefix = src.slice(0, idx + marker.length);
  let rest = src.slice(idx + marker.length).split("?")[0];

  // Strip any leading Cloudinary transformation segments (before version or folder/publicId)
  const segments = rest.split("/");
  while (
    segments.length > 1 &&
    !segments[0].startsWith("v") &&
    (segments[0].includes(",") || /^[a-z]{1,3}_/.test(segments[0]))
  ) {
    segments.shift();
  }
  rest = segments.join("/").replace(/\.(mp4|webm|mov|m4v|ogv)$/i, "");
  if (!rest) return null;

  const offset = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${prefix}so_${offset},w_${width},h_${height},c_fill,q_auto,f_jpg/${rest}.jpg`;
}

function getQualityLabel(width: number, height: number): string | null {
  const minDim = Math.min(width, height);
  const maxDim = Math.max(width, height);
  if (!minDim || !maxDim) return null;
  if (minDim >= 2160 || maxDim >= 3840) return "2160p 4K";
  if (minDim >= 1440 || maxDim >= 2560) return "1440p QHD";
  if (minDim >= 1080 || maxDim >= 1920) return "1080p HD";
  if (minDim >= 720 || maxDim >= 1280) return "720p HD";
  if (minDim >= 480) return "480p SD";
  if (minDim >= 360) return "360p";
  return `${minDim}p`;
}

export interface PlaybackProgressEvent {
  currentTime: number;
  duration: number;
  watchedDelta: number;
}

export interface UseVideoPlayerOptions {
  src?: string | null;
  autoPlay?: boolean;
  initialMuted?: boolean;
  loop?: boolean;
  subtitleTracks?: SubtitleTrackInfo[];
  onEnded?: () => void;
  onProgressTick?: (event: PlaybackProgressEvent) => void;
  onPauseSave?: (event: PlaybackProgressEvent) => void;
}

export function useVideoPlayer({
  src,
  autoPlay = false,
  initialMuted = false,
  loop = false,
  subtitleTracks,
  onEnded,
  onProgressTick,
  onPauseSave,
}: UseVideoPlayerOptions) {
  const playerId = useId();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onEndedRef = useRef(onEnded);
  const onProgressTickRef = useRef(onProgressTick);
  const onPauseSaveRef = useRef(onPauseSave);
  const lastPlaybackTsRef = useRef<number | null>(null);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    onProgressTickRef.current = onProgressTick;
  }, [onProgressTick]);

  useEffect(() => {
    onPauseSaveRef.current = onPauseSave;
  }, [onPauseSave]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(Boolean(src));
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    src ? null : "Video source is unavailable."
  );

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);

  const [volume, setVolumeState] = useState(1);
  const [isMuted, setIsMuted] = useState(initialMuted);
  const [playbackRate, setPlaybackRateState] = useState<PlaybackSpeed>(1);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [isPiPSupported, setIsPiPSupported] = useState(false);

  const [hasSubtitles, setHasSubtitles] = useState(
    Boolean(subtitleTracks && subtitleTracks.length > 0)
  );
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(false);
  const [qualityLabel, setQualityLabel] = useState<string | null>(null);

  // Sync source resets when src changes
  useEffect(() => {
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setHasEnded(false);
    setQualityLabel(null);

    if (!src || src.trim() === "") {
      setIsPlaying(false);
      setIsLoading(false);
      setIsBuffering(false);
      setErrorMessage("Video source is unavailable.");
      return;
    }

    setErrorMessage(null);
    setIsLoading(true);
    setIsBuffering(false);
  }, [src]);

  // Check PiP browser support
  useEffect(() => {
    if (typeof document !== "undefined") {
      setIsPiPSupported(Boolean(document.pictureInPictureEnabled));
    }
  }, []);

  // Prevent multiple Streamly videos from playing simultaneously
  useEffect(() => {
    function handleOtherVideoPlay(e: Event) {
      const detail = (e as CustomEvent<{ playerId?: string }>).detail;
      if (detail?.playerId && detail.playerId !== playerId) {
        const video = videoRef.current;
        if (video && !video.paused) {
          video.pause();
        }
      }
    }

    window.addEventListener(STREAMLY_VIDEO_PLAY_EVENT, handleOtherVideoPlay);
    return () => {
      window.removeEventListener(STREAMLY_VIDEO_PLAY_EVENT, handleOtherVideoPlay);
    };
  }, [playerId]);

  // Track Fullscreen changes
  useEffect(() => {
    function onFullscreenChange() {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement;
      setIsFullscreen(Boolean(fsEl && containerRef.current?.contains(fsEl) || fsEl === containerRef.current));
    }

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, []);

  // Attach HTML5 video event listeners
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = isMuted;
    video.volume = volume;
    video.playbackRate = playbackRate;
    video.loop = loop;

    const updateBuffered = () => {
      if (!video.buffered || video.buffered.length === 0) {
        setBufferedEnd(0);
        return;
      }
      try {
        // Find buffered range containing currentTime, or last range
        for (let i = 0; i < video.buffered.length; i++) {
          const start = video.buffered.start(i);
          const end = video.buffered.end(i);
          if (video.currentTime >= start && video.currentTime <= end) {
            setBufferedEnd(end);
            return;
          }
        }
        setBufferedEnd(video.buffered.end(video.buffered.length - 1));
      } catch {
        // ignore TimeRanges error
      }
    };

    const syncSubtitles = () => {
      const tracks = video.textTracks;
      const count = tracks ? tracks.length : 0;
      setHasSubtitles(count > 0);
      if (count > 0) {
        let anyShowing = false;
        for (let i = 0; i < count; i++) {
          if (tracks[i].mode === "showing") anyShowing = true;
        }
        setSubtitlesEnabled(anyShowing);
      } else {
        setSubtitlesEnabled(false);
      }
    };

    const onLoadStart = () => {
      setIsLoading(true);
      setErrorMessage(null);
    };

    const onLoadedMetadata = () => {
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      setQualityLabel(getQualityLabel(video.videoWidth, video.videoHeight));
      setIsLoading(false);
      syncSubtitles();
    };

    const onCanPlay = () => {
      setIsLoading(false);
      setIsBuffering(false);
    };

    const onPlay = () => {
      setIsPlaying(true);
      setHasEnded(false);
      setIsBuffering(false);
      lastPlaybackTsRef.current = Date.now();
      window.dispatchEvent(
        new CustomEvent(STREAMLY_VIDEO_PLAY_EVENT, { detail: { playerId } })
      );
    };

    const consumePlaybackDelta = () => {
      const now = Date.now();
      if (lastPlaybackTsRef.current === null) return 0;
      const elapsedSec = Math.max(0, (now - lastPlaybackTsRef.current) / 1000);
      lastPlaybackTsRef.current = now;
      return Math.min(5, elapsedSec * (video.playbackRate || 1));
    };

    const onPause = () => {
      setIsPlaying(false);
      const watchedDelta = consumePlaybackDelta();
      lastPlaybackTsRef.current = null;
      onPauseSaveRef.current?.({
        currentTime: video.currentTime || 0,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        watchedDelta,
      });
    };

    const onWaiting = () => {
      setIsBuffering(true);
      lastPlaybackTsRef.current = null;
    };

    const onPlaying = () => {
      setIsPlaying(true);
      setIsLoading(false);
      setIsBuffering(false);
      lastPlaybackTsRef.current = Date.now();
    };

    const onTimeUpdate = () => {
      const time = video.currentTime || 0;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      setCurrentTime(time);
      if (dur > 0) {
        setDuration(dur);
      }
      updateBuffered();
      if (!video.paused && !video.ended && !video.seeking) {
        const watchedDelta = consumePlaybackDelta();
        onProgressTickRef.current?.({
          currentTime: time,
          duration: dur,
          watchedDelta,
        });
      }
    };

    const onProgress = () => {
      updateBuffered();
    };

    const onVolumeChange = () => {
      setIsMuted(video.muted);
      setVolumeState(video.volume);
    };

    const onRateChange = () => {
      setPlaybackRateState(video.playbackRate as PlaybackSpeed);
    };

    const onEndedEvent = () => {
      setIsPlaying(false);
      setHasEnded(true);
      setIsBuffering(false);
      const watchedDelta = consumePlaybackDelta();
      lastPlaybackTsRef.current = null;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      onPauseSaveRef.current?.({
        currentTime: dur || video.currentTime || 0,
        duration: dur,
        watchedDelta,
      });
      onEndedRef.current?.();
    };

    const onErrorEvent = () => {
      setIsPlaying(false);
      setIsLoading(false);
      setIsBuffering(false);
      setErrorMessage("Unable to play this video. The media source may be unavailable or unsupported.");
    };

    const onEnterPiP = () => setIsPiP(true);
    const onLeavePiP = () => setIsPiP(false);

    video.addEventListener("loadstart", onLoadStart);
    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("progress", onProgress);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("ratechange", onRateChange);
    video.addEventListener("ended", onEndedEvent);
    video.addEventListener("error", onErrorEvent);
    video.addEventListener("enterpictureinpicture", onEnterPiP);
    video.addEventListener("leavepictureinpicture", onLeavePiP);
    video.textTracks?.addEventListener?.("addtrack", syncSubtitles);

    if (autoPlay && src) {
      video.play().catch(() => {
        // Fallback: browsers often block unmuted autoplay; try muted if initialMuted or leave paused
        if (!video.muted) {
          setIsPlaying(false);
        }
      });
    }

    return () => {
      video.removeEventListener("loadstart", onLoadStart);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("progress", onProgress);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("ratechange", onRateChange);
      video.removeEventListener("ended", onEndedEvent);
      video.removeEventListener("error", onErrorEvent);
      video.removeEventListener("enterpictureinpicture", onEnterPiP);
      video.removeEventListener("leavepictureinpicture", onLeavePiP);
      video.textTracks?.removeEventListener?.("addtrack", syncSubtitles);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, autoPlay, loop, playerId]);

  const togglePlayPause = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (video.paused || video.ended) {
      try {
        await video.play();
      } catch {
        // Autoplay or playback restriction
        setIsPlaying(false);
      }
    } else {
      video.pause();
    }
  }, [src]);

  const seekTo = useCallback((timeSec: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const clamped = Math.min(Math.max(0, timeSec), video.duration);
    video.currentTime = clamped;
    setCurrentTime(clamped);
    if (clamped < video.duration) {
      setHasEnded(false);
    }
  }, []);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      if (!video) return;
      seekTo((video.currentTime || 0) + deltaSec);
    },
    [seekTo]
  );

  const setVolume = useCallback((val: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.min(Math.max(0, val), 1);
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolumeState(clamped);
    setIsMuted(clamped === 0);
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) {
        video.volume = 0.7;
        setVolumeState(0.7);
      }
      setIsMuted(false);
    } else {
      video.muted = true;
      setIsMuted(true);
    }
  }, []);

  const setPlaybackRate = useCallback((rate: PlaybackSpeed) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRateState(rate);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!container) return;

    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;

      if (!fsEl) {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if (
          (container as HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> })
            .webkitRequestFullscreen
        ) {
          await (
            container as HTMLDivElement & { webkitRequestFullscreen: () => Promise<void> }
          ).webkitRequestFullscreen();
        } else if (video?.webkitEnterFullscreen) {
          video.webkitEnterFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Browser rejected fullscreen request
    }
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !isPiPSupported) return;

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Browser rejected PiP request
    }
  }, [isPiPSupported]);

  const toggleSubtitles = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks || video.textTracks.length === 0) return;

    const nextEnabled = !subtitlesEnabled;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = i === 0 && nextEnabled ? "showing" : "disabled";
    }
    setSubtitlesEnabled(nextEnabled);
  }, [subtitlesEnabled]);

  const reloadSource = useCallback(() => {
    const video = videoRef.current;
    if (!video || !src) return;
    setErrorMessage(null);
    setIsLoading(true);
    video.load();
    video.play().catch(() => {});
  }, [src]);

  return {
    videoRef,
    containerRef,
    isPlaying,
    isLoading,
    isBuffering,
    hasEnded,
    errorMessage,
    currentTime,
    duration,
    remainingTime: Math.max(0, duration - currentTime),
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
  };
}
