"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type Video = {
  videoId: string;
  title: string;
  description: string;
  category: string;
  channelId: string;
  channelName: string;
  videoUrl: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  views: number;
  visibility: "public" | "private";
  createdAt: string;
};

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--";

  const totalSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(totalSeconds / 60);
  const remaining = totalSeconds % 60;

  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

export default function StudioVideosPage() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState("");
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadVideos = useCallback(async () => {
    try {
      setLoading(true);
      setMessage(null);

      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in first.");

      const token = await user.getIdToken();

      const response = await fetch("/api/videos?mine=true", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load videos.");
      }

      setVideos(data.videos || []);
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to load videos.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        loadVideos();
      } else {
        setVideos([]);
        setMessage({
          type: "error",
          text: "Please sign in to view and manage your videos.",
        });
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [loadVideos]);

  async function deleteVideo(videoId: string) {
    try {
      setDeletingId(videoId);
      setMessage(null);

      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");

      const token = await user.getIdToken();

      const response = await fetch(`/api/videos/${videoId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to delete video.");
      }

      setVideos((current) =>
        current.filter((video) => video.videoId !== videoId)
      );

      setMessage({
        type: "success",
        text: "Video deleted successfully from your channel.",
      });
      setConfirmDeleteId(null);
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to delete video.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  const filteredVideos = videos.filter((v) =>
    v.title.toLowerCase().includes(searchFilter.toLowerCase()) ||
    v.category.toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Channel content</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Manage your uploaded videos, edit details, or change visibility.
          </p>
        </div>

        <Link
          href="/studio/upload"
          className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 active:scale-95"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span>Upload video</span>
        </Link>
      </div>

      {message && (
        <div
          className={`rounded-xl p-4 text-xs sm:text-sm font-medium ${
            message.type === "success"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Filter Bar */}
      {videos.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-2 dark:border-zinc-800 dark:bg-zinc-900">
          <svg className="h-4 w-4 text-zinc-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="text"
            placeholder="Filter your videos by title or category..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="w-full bg-transparent text-sm outline-none placeholder-zinc-400"
          />
          {searchFilter && (
            <button
              onClick={() => setSearchFilter("")}
              className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Content Table / List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="flex animate-pulse items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="h-20 w-36 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/3 rounded bg-zinc-200 dark:bg-zinc-800" />
                <div className="h-3 w-1/4 rounded bg-zinc-200 dark:bg-zinc-800" />
              </div>
            </div>
          ))}
        </div>
      ) : videos.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-12 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
            <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
            </svg>
          </div>
          <h2 className="text-xl font-bold">No videos uploaded yet</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Videos uploaded to your channel will appear right here.
          </p>
          <Link
            href="/studio/upload"
            className="mt-6 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700"
          >
            Upload your first video
          </Link>
        </div>
      ) : filteredVideos.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
          No videos matched your filter &ldquo;{searchFilter}&rdquo;.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {filteredVideos.map((video) => (
              <article
                key={video.videoId}
                className="flex flex-col gap-4 p-4 transition hover:bg-zinc-50/50 sm:flex-row sm:items-center dark:hover:bg-zinc-800/30"
              >
                {/* Thumbnail */}
                <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-xl bg-zinc-200 sm:w-44 dark:bg-zinc-800">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={video.thumbnailUrl}
                    alt={video.title}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {formatDuration(video.durationSeconds)}
                  </span>
                </div>

                {/* Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                        video.visibility === "public"
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                          : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          video.visibility === "public"
                            ? "bg-emerald-500"
                            : "bg-zinc-400"
                        }`}
                      />
                      {video.visibility}
                    </span>

                    <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {video.category}
                    </span>
                  </div>

                  <h3 className="mt-1.5 line-clamp-1 font-semibold text-zinc-900 dark:text-zinc-100">
                    {video.title}
                  </h3>

                  <p className="mt-0.5 line-clamp-1 text-xs text-zinc-500 dark:text-zinc-400">
                    {video.description || "No description provided."}
                  </p>

                  <div className="mt-2 flex items-center gap-3 text-xs text-zinc-400">
                    <span>{video.views} views</span>
                    <span>•</span>
                    <span>{new Date(video.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex shrink-0 items-center gap-2 pt-2 sm:pt-0">
                  <Link
                    href={`/watch/${video.videoId}`}
                    className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    title="Watch video"
                  >
                    Watch
                  </Link>

                  <Link
                    href={`/studio/videos/${video.videoId}`}
                    className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    title="Edit video details"
                  >
                    Edit
                  </Link>

                  {confirmDeleteId === video.videoId ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => deleteVideo(video.videoId)}
                        disabled={deletingId === video.videoId}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                      >
                        {deletingId === video.videoId ? "Deleting..." : "Confirm delete"}
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(video.videoId)}
                      className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
                      title="Permanently delete video"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
