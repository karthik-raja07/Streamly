"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../../lib/firebase";
import { videos as sampleVideos } from "../../data/videos";
import Header from "../../components/Header";
import Sidebar, { PageType } from "../../components/Sidebar";

type UserData = {
  watchLater: (number | string)[];
  watchHistory: (number | string)[];
  subscriptions: string[];
};

type VideoItem = {
  id: number | string;
  title: string;
  channel: string;
  thumbnail: string;
  duration: string;
  views: number | string;
  category: string;
};

type ApiVideo = {
  videoId: string;
  title: string;
  description: string;
  category: string;
  channelName: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  views: number;
};

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "00:00";
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export default function WatchLaterPage() {
  const [savedIds, setSavedIds] = useState<(number | string)[]>([]);
  const [uploadedVideos, setUploadedVideos] = useState<ApiVideo[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState<string | null>(null);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [removingId, setRemovingId] = useState<number | string | null>(null);

  // Fetch uploaded videos
  useEffect(() => {
    let active = true;

    async function loadUploaded() {
      try {
        const res = await fetch("/api/videos", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (active && Array.isArray(data.videos)) {
            setUploadedVideos(data.videos);
          }
        }
      } catch (err) {
        console.error("Failed to load uploaded videos:", err);
      }
    }

    loadUploaded();
    return () => {
      active = false;
    };
  }, []);

  // Sync Watch Later IDs
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) {
          try {
            const storedIds: (number | string)[] = JSON.parse(
              localStorage.getItem("watchLater") || "[]"
            );
            setSavedIds(storedIds);
          } catch {
            setSavedIds([]);
          }
          setUserName(null);
          setLoading(false);
        }
        return;
      }

      if (active) {
        setUserName(user.displayName || user.email || "Your Account");
        setLoading(true);
      }

      try {
        const token = await user.getIdToken();
        const response = await fetch("/api/user-data", {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error("Could not load Watch Later videos.");
        }

        const data: UserData = await response.json();

        if (active) {
          setSavedIds(data.watchLater || []);
        }
      } catch (error) {
        console.error("Failed to load Watch Later:", error);
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  async function handleRemove(id: number | string) {
    setRemovingId(id);
    const user = auth.currentUser;

    if (!user) {
      // Local removal for guest
      const updated = savedIds.filter((item) => String(item) !== String(id));
      setSavedIds(updated);
      try {
        localStorage.setItem("watchLater", JSON.stringify(updated));
      } catch (e) {
        console.error(e);
      }
      setRemovingId(null);
      return;
    }

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/user-data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "removeSavedVideo",
          videoId: /^\d+$/.test(String(id)) ? Number(id) : id,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to remove video from Watch Later");
      }

      setSavedIds((prev) => prev.filter((item) => String(item) !== String(id)));
    } catch (error) {
      console.error(error);
      alert("Could not remove video from Watch Later. Please try again.");
    } finally {
      setRemovingId(null);
    }
  }

  // Combined video catalog
  const allVideos: VideoItem[] = [
    ...uploadedVideos.map((v) => ({
      id: v.videoId,
      title: v.title,
      channel: v.channelName,
      thumbnail: v.thumbnailUrl,
      duration: formatDuration(v.durationSeconds),
      views: v.views,
      category: v.category,
    })),
    ...sampleVideos.map((v) => ({
      id: v.id,
      title: v.title,
      channel: v.channel,
      thumbnail: v.thumbnail,
      duration: v.duration,
      views: v.views,
      category: v.category,
    })),
  ];

  const savedVideos = allVideos.filter((video) =>
    savedIds.some((sId) => String(sId) === String(video.id))
  );

  const filteredVideos = savedVideos.filter(
    (v) =>
      v.title.toLowerCase().includes(search.toLowerCase()) ||
      v.channel.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={() => setSidebarExpanded((prev) => !prev)}
      />

      <div className="flex">
        <div className="hidden md:block">
          <Sidebar
            currentPage={"Watch Later" as PageType}
            onNavigate={(page) => {
              if (page === "Home") {
                window.location.href = "/";
              } else if (page === "Watch Later") {
                window.location.href = "/watch-later";
              } else {
                window.location.href = `/?page=${encodeURIComponent(page)}`;
              }
            }}
            isCollapsed={!sidebarExpanded}
          />
        </div>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8">
          <div className="mx-auto flex max-w-7xl flex-col gap-8 lg:flex-row">
            {/* Playlist Hero Banner (YouTube Watch Later Sidebar / Hero) */}
            <div className="w-full shrink-0 lg:w-80">
              <div className="sticky top-20 flex flex-col rounded-3xl bg-gradient-to-b from-zinc-200 to-zinc-100 p-6 shadow-sm dark:from-zinc-800 dark:to-zinc-900">
                <div className="relative mb-5 aspect-video w-full overflow-hidden rounded-2xl bg-zinc-900 shadow-md">
                  {savedVideos.length > 0 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={savedVideos[0].thumbnail}
                      alt="Watch Later Playlist"
                      className="h-full w-full object-cover opacity-90 blur-[1px]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-zinc-600">
                      <svg className="h-16 w-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                    </div>
                  )}

                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 text-white backdrop-blur-[2px]">
                    <svg className="h-10 w-10 text-white" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" fill="none" stroke="black" strokeWidth="2" />
                    </svg>
                    <span className="mt-2 text-xs font-semibold uppercase tracking-wider">
                      Watch Later
                    </span>
                  </div>
                </div>

                <h1 className="text-2xl font-black tracking-tight text-zinc-900 dark:text-white">
                  Watch Later
                </h1>

                <p className="mt-1 text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  {userName || "Personal Playlist"}
                </p>

                <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <span>{savedVideos.length} videos</span>
                  <span>•</span>
                  <span>Updated recently</span>
                </div>

                {savedVideos.length > 0 && (
                  <Link
                    href={`/watch/${savedVideos[0].id}`}
                    className="mt-6 flex cursor-pointer items-center justify-center gap-2 rounded-full bg-zinc-900 px-6 py-3 text-sm font-bold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                  >
                    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                      <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                    <span>Play all</span>
                  </Link>
                )}
              </div>
            </div>

            {/* Video List Column */}
            <div className="min-w-0 flex-1">
              {loading ? (
                <div className="space-y-4">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="flex animate-pulse gap-4 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800/50">
                      <div className="aspect-video w-44 rounded-xl bg-zinc-200 dark:bg-zinc-700" />
                      <div className="flex-1 space-y-2 py-2">
                        <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-zinc-700" />
                        <div className="h-3 w-1/3 rounded bg-zinc-200 dark:bg-zinc-700" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredVideos.length > 0 ? (
                <div className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                  {filteredVideos.map((video, index) => (
                    <div
                      key={String(video.id)}
                      className="group flex flex-col justify-between gap-4 py-3 sm:flex-row sm:items-center"
                    >
                      <Link
                        href={`/watch/${video.id}`}
                        className="flex min-w-0 flex-1 items-center gap-4"
                      >
                        <span className="w-5 text-center text-xs font-semibold text-zinc-400">
                          {index + 1}
                        </span>

                        {/* Thumbnail */}
                        <div className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-800">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={video.thumbnail}
                            alt={video.title}
                            className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                          />
                          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-semibold text-white">
                            {video.duration}
                          </span>
                        </div>

                        {/* Metadata */}
                        <div className="min-w-0 flex-1">
                          <h2 className="line-clamp-2 text-sm font-semibold text-zinc-900 group-hover:text-blue-600 dark:text-zinc-100 dark:group-hover:text-blue-400">
                            {video.title}
                          </h2>
                          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                            {video.channel}
                          </p>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            {typeof video.views === "number" ? video.views.toLocaleString() : video.views} views • {video.category}
                          </p>
                        </div>
                      </Link>

                      {/* Remove Button */}
                      <button
                        onClick={() => handleRemove(video.id)}
                        disabled={removingId === video.id}
                        title="Remove from Watch Later"
                        className="flex cursor-pointer items-center gap-1.5 self-end rounded-full px-3 py-1.5 text-xs font-medium text-zinc-500 transition hover:bg-red-50 hover:text-red-600 sm:self-auto dark:hover:bg-red-950/30 dark:hover:text-red-400"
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
                          <path d="M3 6h18" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                        <span>{removingId === video.id ? "Removing..." : "Remove"}</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-bold">No videos saved yet</h3>
                  <p className="mt-1 text-sm text-zinc-500">
                    Save videos while watching or browsing to easily find them here.
                  </p>
                  <Link
                    href="/"
                    className="mt-6 rounded-full bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                  >
                    Browse Videos
                  </Link>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
