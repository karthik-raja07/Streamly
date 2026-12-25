"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header";
import VideoCard from "@/components/VideoCard";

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
  createdAt: string;
};

type UserData = {
  watchLater: (number | string)[];
  watchHistory: (number | string)[];
  subscriptions: string[];
};

const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;

function imageUrl(publicId: string | null) {
  if (!publicId || !cloudName) return null;
  return `https://res.cloudinary.com/${cloudName}/image/upload/${publicId}`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "00:00";
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export default function ChannelPage() {
  const params = useParams<{ channelId: string }>();
  const channelId = params.channelId;

  const [channel, setChannel] = useState<Channel | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [search, setSearch] = useState("");

  const [subscribed, setSubscribed] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState(0);
  const [isOwner, setIsOwner] = useState(false);
  const [subBusy, setSubBusy] = useState(false);

  // Load Channel and Videos
  useEffect(() => {
    async function loadChannelAndVideos() {
      try {
        setLoading(true);
        setNotFound(false);

        const [channelResponse, videosResponse] = await Promise.all([
          fetch(`/api/channels/${channelId}`, { cache: "no-store" }),
          fetch(`/api/videos?channelId=${encodeURIComponent(channelId)}`, {
            cache: "no-store",
          }),
        ]);

        if (channelResponse.status === 404 || !channelResponse.ok) {
          setNotFound(true);
          setLoading(false);
          return;
        }

        const channelData = await channelResponse.json();
        const videosData = await videosResponse.json();

        setChannel(channelData.channel);
        setSubscriberCount(channelData.channel?.subscriberCount ?? 0);
        setVideos(videosData.videos || []);
      } catch (error) {
        console.error("Channel page load error:", error);
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    }

    if (channelId) loadChannelAndVideos();
  }, [channelId]);

  // Check user subscription and ownership
  useEffect(() => {
    if (!channel) return;

    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) {
          setSubscribed(false);
          setIsOwner(false);
        }
        return;
      }

      try {
        const token = await user.getIdToken();

        // 1. Check if current user is owner of this channel
        const mineRes = await fetch("/api/channels?mine=true", {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (mineRes.ok) {
          const mineData = await mineRes.json();
          if (active && mineData.channel?.channelId === channel.channelId) {
            setIsOwner(true);
          }
        }

        // 2. Check if subscribed
        const userRes = await fetch("/api/user-data", {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (userRes.ok) {
          const userData: UserData = await userRes.json();
          if (active) {
            const isSub =
              userData.subscriptions.includes(channel.channelName) ||
              userData.subscriptions.includes(channel.channelId);
            setSubscribed(isSub);
          }
        }
      } catch (err) {
        console.error("Failed to check subscription/ownership:", err);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [channel]);

  // Subscribe / Unsubscribe handler
  async function handleSubscribeToggle() {
    if (subBusy || !channel) return;

    const user = auth.currentUser;
    if (!user) {
      alert("Please sign in with Google to subscribe to this channel.");
      return;
    }

    setSubBusy(true);

    try {
      const token = await user.getIdToken();
      const action = subscribed ? "unsubscribe" : "subscribe";

      const res = await fetch("/api/user-data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action,
          channel: channel.channelId,
        }),
      });

      if (!res.ok) {
        throw new Error("Could not update subscription.");
      }

      setSubscribed((prev) => !prev);
      setSubscriberCount((prev) => (subscribed ? Math.max(0, prev - 1) : prev + 1));
    } catch (err) {
      console.error(err);
      alert("Failed to update subscription. Please try again.");
    } finally {
      setSubBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white text-zinc-900 dark:bg-[#0f0f0f] dark:text-zinc-100">
        <Header search={search} setSearch={setSearch} onToggleSidebar={() => {}} />
        <main className="mx-auto max-w-7xl p-6 animate-pulse space-y-8">
          <div className="h-48 sm:h-64 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
          <div className="flex items-center gap-5">
            <div className="h-24 w-24 rounded-full bg-zinc-200 dark:bg-zinc-800" />
            <div className="space-y-2">
              <div className="h-6 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-4 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (notFound || !channel) {
    return (
      <div className="min-h-screen bg-white text-zinc-900 dark:bg-[#0f0f0f] dark:text-zinc-100">
        <Header search={search} setSearch={setSearch} onToggleSidebar={() => {}} />
        <main className="flex flex-col items-center justify-center p-16 text-center">
          <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
            <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold">This channel doesn&apos;t exist</h1>
          <p className="mt-2 text-sm text-zinc-500">
            The channel link may be incorrect, or the creator may have deleted their account.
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

  const bannerUrl = imageUrl(channel.bannerImagePath);
  const profileUrl = imageUrl(channel.profileImagePath);

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100">
      <Header search={search} setSearch={setSearch} onToggleSidebar={() => {}} />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* Channel Banner */}
        <div className="mb-8 overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800">
          {bannerUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={bannerUrl}
              alt={`${channel.channelName} banner`}
              className="h-44 w-full object-cover sm:h-64"
            />
          ) : (
            <div className="h-44 w-full bg-gradient-to-r from-zinc-200 via-zinc-300 to-zinc-200 sm:h-64 dark:from-zinc-800 dark:via-zinc-700 dark:to-zinc-800" />
          )}
        </div>

        {/* Channel Info Header */}
        <section className="mb-10 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between border-b border-zinc-200 pb-8 dark:border-zinc-800">
          <div className="flex items-center gap-5">
            {profileUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profileUrl}
                alt={channel.channelName}
                className="h-20 w-20 sm:h-28 sm:w-28 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-700"
              />
            ) : (
              <div className="flex h-20 w-20 sm:h-28 sm:w-28 items-center justify-center rounded-full bg-red-600 text-3xl font-bold text-white shadow-xs">
                {channel.channelName.charAt(0).toUpperCase()}
              </div>
            )}

            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                  {channel.channelName}
                </h1>
                <svg
                  className="h-4 w-4 text-zinc-400"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-label="Verified"
                >
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                </svg>
              </div>

              <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
                {subscriberCount.toLocaleString()} subscriber{subscriberCount === 1 ? "" : "s"} • {channel.videoCount} video{channel.videoCount === 1 ? "" : "s"}
              </p>

              {channel.description && (
                <p className="mt-2 max-w-2xl text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 line-clamp-2">
                  {channel.description}
                </p>
              )}
            </div>
          </div>

          {/* Action: Subscribe OR Customize */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isOwner ? (
              <>
                <Link
                  href="/studio/customize"
                  className="rounded-full bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  Customize channel
                </Link>
                <Link
                  href="/studio"
                  className="rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                >
                  Creator Studio
                </Link>
                <Link
                  href="/studio/upload"
                  className="rounded-full bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-700"
                >
                  Upload Video
                </Link>
              </>
            ) : (
              <button
                onClick={handleSubscribeToggle}
                disabled={subBusy}
                className={`cursor-pointer rounded-full px-6 py-2.5 text-sm font-semibold transition active:scale-95 disabled:cursor-wait ${
                  subscribed
                    ? "border border-zinc-300 bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    : "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 shadow-xs"
                }`}
              >
                {subscribed ? "Subscribed" : "Subscribe"}
              </button>
            )}
          </div>
        </section>

        {/* Uploaded Videos Grid */}
        <section>
          <div className="mb-6 flex items-center justify-between">
            <h2 className="text-xl font-bold tracking-tight">Videos</h2>
            <span className="text-xs text-zinc-500">
              {videos.length} public upload{videos.length === 1 ? "" : "s"}
            </span>
          </div>

          {videos.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 p-12 text-center dark:border-zinc-800">
              <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
                </svg>
              </div>
              <h3 className="text-base font-semibold">This channel hasn&apos;t posted any videos</h3>
              <p className="mt-1 text-xs text-zinc-500">
                Public videos uploaded by this channel will appear right here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {videos.map((video) => (
                <VideoCard
                  key={video.videoId}
                  id={video.videoId}
                  title={video.title}
                  channel={channel.channelName}
                  channelId={channel.channelId}
                  thumbnail={video.thumbnailUrl}
                  views={video.views}
                  duration={formatDuration(video.durationSeconds)}
                />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
