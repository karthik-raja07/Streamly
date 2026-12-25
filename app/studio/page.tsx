"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type Channel = {
  channelId: string;
  channelName: string;
  description: string;
  profileImagePath: string | null;
  bannerImagePath: string | null;
  subscriberCount: number;
  videoCount: number;
};

type Video = {
  videoId: string;
  title: string;
  description: string;
  category: string;
  videoUrl: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  views: number;
  visibility: "public" | "private";
  isLive?: boolean;
  createdAt: string;
};

export default function StudioPage() {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [channelName, setChannelName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState("");
  const [justCreated, setJustCreated] = useState(false);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      if (!user) {
        setChannel(null);
        setVideos([]);
        setMessage("Please sign in to access Streamly Studio.");
        setLoading(false);
        return;
      }

      try {
        const token = await user.getIdToken();
        const [channelRes, videosRes] = await Promise.all([
          fetch("/api/channels?mine=true", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }),
          fetch("/api/videos?mine=true", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }),
        ]);

        const channelData = await channelRes.json();
        const videosData = await videosRes.json();

        if (!channelRes.ok) {
          throw new Error(channelData.error || "Unable to load channel.");
        }

        setChannel(channelData.channel || null);
        setVideos(videosData.videos || []);
        setMessage("");
      } catch (error) {
        setMessage(
          error instanceof Error ? error.message : "Unable to load channel."
        );
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  async function createChannel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (channelName.trim().length < 3) {
      setMessage("Channel name must contain at least 3 characters.");
      return;
    }

    setCreating(true);
    setMessage("");

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in first.");

      const token = await user.getIdToken();

      const response = await fetch("/api/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelName: channelName.trim(),
          description: description.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Channel creation failed.");
      }

      setChannel(data.channel);
      setJustCreated(true);
      setMessage("Channel created successfully! Now proceed to upload videos or start livestreaming.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Something went wrong."
      );
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl animate-pulse space-y-6">
        <div className="h-8 w-48 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          <div className="h-32 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-32 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-32 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
        </div>
        <div className="h-64 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
      </div>
    );
  }

  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const profileUrl = channel?.profileImagePath && cloudName
    ? `https://res.cloudinary.com/${cloudName}/image/upload/${channel.profileImagePath}`
    : null;

  const totalViews = videos.reduce((sum, v) => sum + (v.views || 0), 0);
  const latestVideo = videos.length > 0 ? videos[0] : null;

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* Just Created Celebratory Banner */}
      {justCreated && channel && (
        <div className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent p-6 shadow-sm dark:border-emerald-500/20">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-2xl text-white shadow-sm">
                🎉
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    Channel Ready
                  </span>
                  <span className="text-xs text-zinc-500">Live on MongoDB</span>
                </div>
                <h2 className="mt-1 text-lg sm:text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Created your channel &quot;{channel.channelName}&quot;! Now proceed to upload videos or start livestreaming.
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-zinc-600 dark:text-zinc-400">
                  Your channel is ready for the world. You can upload pre-recorded videos or broadcast live immediately.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2 sm:pt-0">
              <Link
                href="/studio/upload"
                className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                <span>Proceed to upload videos</span>
              </Link>

              <Link
                href="/studio/live"
                className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
              >
                <span className="h-2 w-2 animate-ping rounded-full bg-red-600" />
                <span>Go Live</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Channel dashboard</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Monitor your channel analytics, manage uploads, and broadcast live.
          </p>
        </div>

        {channel && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href={`/channel/${channel.channelId}`}
              className="flex items-center gap-1.5 rounded-xl border border-zinc-300 px-4 py-2 text-sm font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
              <span>View channel</span>
            </Link>

            <Link
              href="/studio/live"
              className="flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400 dark:hover:bg-red-950/70"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
              <span>Go Live</span>
            </Link>

            <Link
              href="/studio/upload"
              className="flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>Upload video</span>
            </Link>
          </div>
        )}
      </div>

      {!channel ? (
        /* Create Channel State */
        <div className="max-w-xl rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400">
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
            </svg>
          </div>

          <h2 className="text-xl font-bold">Create your channel</h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Set up your Streamly channel before publishing videos or recording sessions to the world.
          </p>

          <form onSubmit={createChannel} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Channel Name
              </label>
              <input
                value={channelName}
                onChange={(event) => setChannelName(event.target.value)}
                minLength={3}
                maxLength={50}
                required
                placeholder="e.g. Acme Tech Studio"
                className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-zinc-700"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Channel Description
              </label>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="What is your channel about?"
                className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-zinc-700"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full rounded-xl bg-red-600 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50"
            >
              {creating ? "Creating Channel..." : "Create Channel"}
            </button>
          </form>
        </div>
      ) : (
        /* Channel Dashboard Content */
        <div className="space-y-6">
          {/* Channel Header Banner Card */}
          <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            {profileUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profileUrl}
                alt={channel.channelName}
                className="h-16 w-16 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-700"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl font-bold text-white shadow-xs">
                {channel.channelName.charAt(0).toUpperCase()}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-bold tracking-tight">{channel.channelName}</h2>
              <p className="mt-1 line-clamp-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
                {channel.description || "No channel description yet."}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Link
                href="/studio/customize"
                className="rounded-xl border border-zinc-200 px-3.5 py-1.5 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Customize
              </Link>
            </div>
          </div>

          {/* Statistics Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Subscribers
              </span>
              <p className="mt-2 text-3xl font-extrabold tracking-tight">
                {channel.subscriberCount.toLocaleString()}
              </p>
              <p className="mt-1 text-xs text-zinc-400">Total channel subscribers</p>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Total Uploads
              </span>
              <p className="mt-2 text-3xl font-extrabold tracking-tight">
                {channel.videoCount.toLocaleString()}
              </p>
              <p className="mt-1 text-xs text-zinc-400">Published videos and broadcasts</p>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Total Views
              </span>
              <p className="mt-2 text-3xl font-extrabold tracking-tight">
                {totalViews.toLocaleString()}
              </p>
              <p className="mt-1 text-xs text-zinc-400">Across all uploaded videos</p>
            </div>
          </div>

          {/* Latest Video Performance & Quick Access */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Latest Video Card */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Latest video performance
              </h3>

              {latestVideo ? (
                <div className="mt-4 space-y-4">
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-100 dark:bg-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={latestVideo.thumbnailUrl}
                      alt={latestVideo.title}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-2 py-0.5 text-xs font-medium text-white">
                      {latestVideo.isLive ? "LIVE" : latestVideo.visibility}
                    </span>
                  </div>

                  <div>
                    <h4 className="font-semibold line-clamp-1">{latestVideo.title}</h4>
                    <p className="mt-1 text-xs text-zinc-500">
                      Uploaded on {new Date(latestVideo.createdAt).toLocaleDateString()} • {latestVideo.views} views
                    </p>
                  </div>

                  <div className="flex gap-2.5 pt-2">
                    <Link
                      href={`/watch/${latestVideo.videoId}`}
                      className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                    >
                      Watch
                    </Link>
                    <Link
                      href={`/studio/videos/${latestVideo.videoId}`}
                      className="rounded-lg border border-zinc-300 px-3.5 py-1.5 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      Edit details
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="17 8 12 3 7 8" />
                      <line x1="12" y1="3" x2="12" y2="15" />
                    </svg>
                  </div>
                  <p className="text-sm font-semibold">No videos uploaded yet</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Upload your first video or start a livestream to analyze performance.
                  </p>
                  <div className="mt-4 flex gap-2">
                    <Link
                      href="/studio/upload"
                      className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-700"
                    >
                      Upload video
                    </Link>
                    <Link
                      href="/studio/live"
                      className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      Go live
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions & Help */}
            <div className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Quick shortcuts
                </h3>
                <p className="mt-1 text-xs text-zinc-500">
                  Manage your channel and reach your audience.
                </p>

                <div className="mt-4 space-y-2.5">
                  <Link
                    href="/studio/upload"
                    className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 transition hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/40">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-sm font-semibold">Upload a new video</p>
                        <p className="text-xs text-zinc-500">Publish MP4, WebM, or MOV up to 100 MB</p>
                      </div>
                    </div>
                    <span className="text-zinc-400">→</span>
                  </Link>

                  <Link
                    href="/studio/live"
                    className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 transition hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/40">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
                          <circle cx="12" cy="12" r="2" fill="currentColor" />
                          <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-sm font-semibold">Go live (Livestream)</p>
                        <p className="text-xs text-zinc-500">Broadcast your camera with interactive live chat</p>
                      </div>
                    </div>
                    <span className="text-zinc-400">→</span>
                  </Link>

                  <Link
                    href="/studio/videos"
                    className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 transition hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/40">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18" />
                          <line x1="7" y1="2" x2="7" y2="22" />
                          <line x1="17" y1="2" x2="17" y2="22" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-sm font-semibold">Manage video library</p>
                        <p className="text-xs text-zinc-500">Edit titles, visibility, or remove videos</p>
                      </div>
                    </div>
                    <span className="text-zinc-400">→</span>
                  </Link>

                  <Link
                    href="/studio/customize"
                    className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 transition hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-sm font-semibold">Channel branding</p>
                        <p className="text-xs text-zinc-500">Change banner, profile picture, or name</p>
                      </div>
                    </div>
                    <span className="text-zinc-400">→</span>
                  </Link>
                </div>
              </div>

              <div className="mt-4 rounded-xl bg-zinc-50 p-4 text-xs text-zinc-500 dark:bg-zinc-800/40">
                <p className="font-semibold text-zinc-700 dark:text-zinc-300">Creator guidelines</p>
                <p className="mt-1">
                  Ensure your videos comply with community safety standards. All public videos will appear on the homepage feed for viewers.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {message && !justCreated && (
        <div className="rounded-xl bg-blue-50 p-4 text-sm text-blue-800 dark:bg-blue-950/30 dark:text-blue-300" role="status">
          {message}
        </div>
      )}
    </div>
  );
}
