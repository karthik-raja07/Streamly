"use client";

import Link from "next/link";
import { formatRemainingDuration } from "@/lib/watch-progress";

type VideoCardProps = {
  title: string;
  channel: string;
  channelId?: string;
  thumbnail: string;
  views: string | number;
  duration: string;
  id: number | string;
  isLive?: boolean;
  progressPercent?: number;
  remainingSeconds?: number;
  resumeSeconds?: number;
};

// Generates consistent soft background color for channel avatars
function getChannelColor(channel: string) {
  const colors = [
    "bg-red-500",
    "bg-blue-600",
    "bg-emerald-600",
    "bg-purple-600",
    "bg-amber-600",
    "bg-indigo-600",
  ];
  let hash = 0;
  for (let i = 0; i < channel.length; i++) {
    hash = channel.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

function getChannelInitials(channel: string) {
  const parts = channel.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return channel.slice(0, 2).toUpperCase();
}

function formatViews(views: string | number) {
  if (typeof views === "string") return views;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1)}K`;
  return String(views);
}

export default function VideoCard({
  title,
  channel,
  channelId,
  thumbnail,
  views,
  duration,
  id,
  isLive,
  progressPercent,
  remainingSeconds,
  resumeSeconds,
}: VideoCardProps) {
  const channelColor = getChannelColor(channel);
  const initials = getChannelInitials(channel);
  const formattedViews = formatViews(views);
  const watchHref =
    resumeSeconds && resumeSeconds >= 5
      ? `/watch/${id}?t=${Math.floor(resumeSeconds)}`
      : `/watch/${id}`;
  const clampedProgress =
    typeof progressPercent === "number" && progressPercent > 0
      ? Math.min(100, Math.max(0, progressPercent))
      : 0;
  const remainingText =
    typeof remainingSeconds === "number" && remainingSeconds > 0
      ? formatRemainingDuration(remainingSeconds)
      : "";

  return (
    <article className="group flex flex-col">
      {/* Thumbnail Container */}
      <Link href={watchHref} className="block focus:outline-none">
        <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-zinc-200 transition-all duration-300 dark:bg-zinc-800">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={thumbnail}
            alt={title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
          />

          {/* Duration or Live Badge */}
          {isLive ? (
            <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-white shadow-xs">
              <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" />
              LIVE
            </span>
          ) : (
            <span className="absolute bottom-2 right-2 rounded-md bg-black/85 px-1.5 py-0.5 text-xs font-semibold tracking-tight text-white backdrop-blur-xs">
              {duration}
            </span>
          )}

          {/* Watch Progress Indicator */}
          {clampedProgress > 0 && !isLive && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
              <div
                style={{ width: `${clampedProgress}%` }}
                className="h-full bg-red-600"
              />
            </div>
          )}
        </div>
      </Link>

      {/* Video Info: Avatar + Title & Meta */}
      <div className="mt-3 flex gap-3">
        {/* Channel Avatar */}
        {channelId ? (
          <Link
            href={`/channel/${channelId}`}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white shadow-xs transition hover:opacity-90 ${channelColor}`}
            title={channel}
          >
            {initials}
          </Link>
        ) : (
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white shadow-xs ${channelColor}`}
            title={channel}
          >
            {initials}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <Link href={watchHref} className="block focus:outline-none">
            <h2
              className="line-clamp-2 text-sm font-semibold leading-snug text-zinc-900 transition-colors group-hover:text-zinc-700 dark:text-zinc-100 dark:group-hover:text-white"
              title={title}
            >
              {title}
            </h2>
          </Link>

          {channelId ? (
            <Link
              href={`/channel/${channelId}`}
              className="mt-1 flex items-center gap-1 text-xs text-zinc-600 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <span className="truncate">{channel}</span>
              <svg
                className="h-3 w-3 shrink-0 text-zinc-400"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-label="Verified"
              >
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
              </svg>
            </Link>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
              <span className="truncate">{channel}</span>
              <svg
                className="h-3 w-3 shrink-0 text-zinc-400"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-label="Verified"
              >
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
              </svg>
            </p>
          )}

          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {isLive ? (
              <span className="font-semibold text-red-600 dark:text-red-400 flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-600 animate-pulse" />
                Watching now • LIVE
              </span>
            ) : (
              `${formattedViews} views • ${remainingText || duration}`
            )}
          </p>
        </div>
      </div>
    </article>
  );
}
