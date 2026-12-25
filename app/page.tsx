"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "../lib/firebase";
import { videos as sampleVideos } from "../data/videos";
import Sidebar, { PageType } from "../components/Sidebar";
import Header from "../components/Header";
import VideoCard from "../components/VideoCard";
import ShortsPlayer from "../components/ShortsPlayer";
import {
  type ContinueWatchingItem,
  listLocalContinueWatching,
} from "../lib/watch-progress";

const categories = [
  "All",
  "Programming",
  "Technology",
  "Music",
  "Gaming",
  "Education",
  "Entertainment",
  "Sports",
  "Science",
  "Live",
];

export type VideoItem = {
  id: number | string;
  title: string;
  channel: string;
  channelId?: string;
  thumbnail: string;
  videoUrl: string;
  views: string | number;
  category: string;
  duration: string;
  isLive?: boolean;
  isShort?: boolean;
  aspectRatio?: string;
  createdAt?: string;
};

type ApiVideo = {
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
  isLive?: boolean;
  isShort?: boolean;
  aspectRatio?: string;
  createdAt: string;
};

type UserData = {
  watchLater: (number | string)[];
  watchHistory: (number | string)[];
  subscriptions: string[];
};

type ChannelInfo = {
  channelId: string;
  channelName: string;
  subscriberCount: number;
  videoCount: number;
};

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "00:00";
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export default function Home() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [currentPage, setCurrentPage] = useState<PageType>("Home");
  const [selectedShortIndex, setSelectedShortIndex] = useState(0);

  const [savedIds, setSavedIds] = useState<(number | string)[]>([]);
  const [historyIds, setHistoryIds] = useState<(number | string)[]>([]);
  const [likedIds, setLikedIds] = useState<(number | string)[]>([]);
  const [subscribedChannels, setSubscribedChannels] = useState<string[]>([]);
  const [uploadedVideos, setUploadedVideos] = useState<ApiVideo[]>([]);
  const [channelData, setChannelData] = useState<ChannelInfo | null>(null);
  const [userProfile, setUserProfile] = useState<{
    displayName: string | null;
    email: string | null;
    photoURL: string | null;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [isSignedIn, setIsSignedIn] = useState(false);

  // User platform settings
  const [playbackQuality, setPlaybackQuality] = useState("1080p Full HD");
  const [autoPlayNext, setAutoPlayNext] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);

  // Sync initial page from URL query if present (e.g., /?page=History)
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const pageParam = params.get("page") as PageType | null;
      if (pageParam === "Downloads") {
        router.push("/downloads");
        return;
      }
      if (
        pageParam &&
        [
          "Home",
          "Explore",
          "Subscriptions",
          "Shorts",
          "History",
          "Playlists",
          "Liked",
          "Watch Later",
          "Settings",
          "Account",
        ].includes(pageParam)
      ) {
        setCurrentPage(pageParam);
      }
    }
  }, [router]);

  // Fetch public uploaded videos from MongoDB
  useEffect(() => {
    let active = true;

    async function loadPublicVideos() {
      try {
        const response = await fetch("/api/videos", { cache: "no-store" });
        if (!response.ok) return;

        const data = await response.json();
        if (active && Array.isArray(data.videos)) {
          setUploadedVideos(data.videos);
        }
      } catch (err) {
        console.error("Failed to load uploaded videos:", err);
      }
    }

    loadPublicVideos();

    return () => {
      active = false;
    };
  }, []);

  // Load saved videos, history, liked videos, and channel data from MongoDB
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) {
          setIsSignedIn(false);
          setSavedIds([]);
          setHistoryIds([]);
          setLikedIds([]);
          setSubscribedChannels([]);
          setUserProfile(null);
          setChannelData(null);
          setContinueWatching([]);
          setLoading(false);
        }
        return;
      }

      if (active) {
        setIsSignedIn(true);
        setLoading(true);
        setUserProfile({
          displayName: user.displayName,
          email: user.email,
          photoURL: user.photoURL,
        });
      }

      try {
        const token = await user.getIdToken();
        const headers = { Authorization: `Bearer ${token}` };

        const [userDataRes, likedRes, channelRes, progressRes] = await Promise.all([
          fetch("/api/user-data", { headers, cache: "no-store" }),
          fetch("/api/reactions?mine=true", { headers, cache: "no-store" }),
          fetch("/api/channels?mine=true", { headers, cache: "no-store" }),
          fetch("/api/watch-progress?continueWatching=1", { headers, cache: "no-store" }),
        ]);

        if (userDataRes.ok) {
          const data: UserData = await userDataRes.json();
          if (active) {
            setSavedIds(data.watchLater || []);
            setHistoryIds(data.watchHistory || []);
            setSubscribedChannels(data.subscriptions || []);
          }
        }

        if (likedRes.ok) {
          const lData = await likedRes.json();
          if (active && Array.isArray(lData.likedVideoIds)) {
            setLikedIds(lData.likedVideoIds);
          }
        }

        if (channelRes.ok) {
          const cData = await channelRes.json();
          if (active && cData.channel) {
            setChannelData(cData.channel);
          }
        }

        if (progressRes.ok) {
          const pData = await progressRes.json();
          if (active && Array.isArray(pData.items)) {
            setContinueWatching(pData.items);
          }
        }
      } catch (error) {
        console.error("Failed to load account data:", error);
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [currentPage]);

  // Remove a watched video from MongoDB history
  async function removeFromHistory(id: number | string) {
    const user = auth.currentUser;
    if (!user) {
      alert("Please sign in to manage your History.");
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
          action: "removeHistory",
          videoId: id,
        }),
      });

      if (!response.ok) {
        throw new Error("Could not remove video from History.");
      }

      setHistoryIds((previousIds) =>
        previousIds.filter((historyId) => String(historyId) !== String(id))
      );
    } catch (error) {
      console.error("Failed to remove history:", error);
      alert(error instanceof Error ? error.message : "Could not remove video from History.");
    }
  }

  // Remove a saved video from Watch Later directly from the feed
  async function removeFromWatchLater(id: number | string) {
    const user = auth.currentUser;
    if (!user) return;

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
          videoId: id,
        }),
      });

      if (!response.ok) throw new Error("Could not remove saved video");
      setSavedIds((prev) => prev.filter((item) => String(item) !== String(id)));
    } catch (err) {
      console.error("Failed to remove saved video:", err);
    }
  }

  // Combine uploaded MongoDB videos + mock sample videos (without duplicates)
  const allVideos: VideoItem[] = useMemo(
    () => [
      ...uploadedVideos.map((v) => ({
        id: v.videoId,
        title: v.title,
        channel: v.channelName,
        channelId: v.channelId,
        thumbnail: v.thumbnailUrl,
        videoUrl: v.videoUrl,
        views: v.views,
        category: v.category,
        duration: formatDuration(v.durationSeconds),
        createdAt: v.createdAt,
        isLive: Boolean(v.isLive),
        isShort: Boolean(v.isShort),
        aspectRatio: v.aspectRatio,
      })),
      ...sampleVideos.map((v) => ({
        id: v.id,
        title: v.title,
        channel: v.channel,
        thumbnail: v.thumbnail,
        videoUrl: v.videoUrl,
        views: v.views,
        category: v.category,
        duration: v.duration,
        isShort: false,
      })),
    ],
    [uploadedVideos]
  );

  const shortsVideos = allVideos.filter((v) => Boolean(v.isShort));
  const regularVideos = allVideos.filter((v) => !v.isShort);

  // Load anonymous Continue Watching from localStorage when not signed in
  useEffect(() => {
    if (isSignedIn) return;
    const localItems = listLocalContinueWatching();
    if (localItems.length === 0) {
      setContinueWatching([]);
      return;
    }
    const videoMap = new Map(allVideos.map((v) => [String(v.id), v]));
    const mapped: ContinueWatchingItem[] = [];
    for (const rec of localItems) {
      const v = videoMap.get(rec.videoId);
      if (!v || v.isLive || v.isShort) continue;
      mapped.push({
        ...rec,
        title: v.title,
        channelName: v.channel,
        channelId: v.channelId,
        thumbnailUrl: v.thumbnail,
        views: typeof v.views === "number" ? v.views : 0,
        category: v.category,
      });
    }
    setContinueWatching(mapped);
  }, [isSignedIn, allVideos]);

  // Dynamic video set based on the active sidebar page
  const pageVideos =
    currentPage === "Watch Later"
      ? allVideos.filter((video) =>
          savedIds.some((sId) => String(sId) === String(video.id))
        )
      : currentPage === "History"
        ? historyIds
            .map((id) =>
              allVideos.find((video) => String(video.id) === String(id))
            )
            .filter((video): video is VideoItem => video !== undefined)
        : currentPage === "Liked"
          ? allVideos.filter((video) =>
              likedIds.some((lId) => String(lId) === String(video.id))
            )
          : currentPage === "Shorts"
            ? shortsVideos
            : currentPage === "Subscriptions"
              ? regularVideos.filter(
                  (video) =>
                    subscribedChannels.includes(video.channel) ||
                    (video.channelId && subscribedChannels.includes(video.channelId))
                )
              : regularVideos;

  const filteredVideos = pageVideos.filter((video) => {
    const matchesSearch =
      video.title.toLowerCase().includes(search.toLowerCase()) ||
      video.channel.toLowerCase().includes(search.toLowerCase());

    const matchesCategory =
      currentPage !== "Home" ||
      selectedCategory === "All" ||
      video.category.toLowerCase() === selectedCategory.toLowerCase();

    return matchesSearch && matchesCategory;
  });

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={() => setSidebarExpanded((prev) => !prev)}
      />

      <div className="flex">
        {/* Responsive Desktop Sidebar (Full or Mini Icon) */}
        <div className="hidden md:block">
          <Sidebar
            currentPage={currentPage}
            onNavigate={(page) => {
              if (page === "Downloads") {
                router.push("/downloads");
              } else {
                setCurrentPage(page);
              }
            }}
            isCollapsed={!sidebarExpanded}
          />
        </div>

        {/* Main Content Area */}
        <main className="min-w-0 flex-1 px-4 py-4 sm:px-6">
          {/* Header row for secondary pages */}
          {currentPage !== "Home" && currentPage !== "Settings" && currentPage !== "Account" && currentPage !== "Playlists" && currentPage !== "Shorts" && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-4 dark:border-zinc-800">
              <div>
                <h1 className="text-2xl font-bold tracking-tight">{currentPage}</h1>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {currentPage === "Watch Later" && `${filteredVideos.length} saved video${filteredVideos.length === 1 ? "" : "s"}`}
                  {currentPage === "History" && `${filteredVideos.length} recently watched video${filteredVideos.length === 1 ? "" : "s"}`}
                  {currentPage === "Liked" && `${filteredVideos.length} liked video${filteredVideos.length === 1 ? "" : "s"}`}
                  {currentPage === "Subscriptions" && `${subscribedChannels.length} subscribed channel${subscribedChannels.length === 1 ? "" : "s"}`}
                  {currentPage === "Explore" && "Discover trending videos, screen tutorials, and broadcasts"}
                </p>
              </div>
            </div>
          )}

          {/* Explore Category Showcase (when on Explore page) */}
          {currentPage === "Explore" && (
            <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { name: "Trending", icon: "🔥", color: "from-orange-500/20 to-red-500/20" },
                { name: "Programming", icon: "💻", color: "from-blue-500/20 to-indigo-500/20" },
                { name: "Technology", icon: "⚡", color: "from-emerald-500/20 to-teal-500/20" },
                { name: "Gaming", icon: "🎮", color: "from-purple-500/20 to-pink-500/20" },
                { name: "Education", icon: "📚", color: "from-amber-500/20 to-yellow-500/20" },
                { name: "Live", icon: "📡", color: "from-red-500/20 to-rose-500/20" },
              ].map((item) => (
                <button
                  key={item.name}
                  onClick={() => {
                    setSelectedCategory(item.name);
                    setCurrentPage("Home");
                  }}
                  className={`flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-gradient-to-br p-4 text-center transition hover:scale-102 dark:border-zinc-800 ${item.color}`}
                >
                  <span className="text-2xl">{item.icon}</span>
                  <span className="mt-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">{item.name}</span>
                </button>
              ))}
            </div>
          )}

          {/* Streamly Category Chips Bar (on Home Page) */}
          {currentPage === "Home" && (
            <div className="no-scrollbar sticky top-14 z-40 mb-6 flex gap-2.5 overflow-x-auto bg-white/95 py-2 backdrop-blur-xs dark:bg-[#0f0f0f]/95">
              {categories.map((category) => {
                const isSelected = selectedCategory === category;
                return (
                  <button
                    key={category}
                    onClick={() => setSelectedCategory(category)}
                    aria-pressed={isSelected}
                    className={`shrink-0 cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                      isSelected
                        ? "bg-zinc-900 text-white shadow-xs dark:bg-white dark:text-zinc-900"
                        : "bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
          )}

          {/* PLAYLISTS PAGE */}
          {currentPage === "Playlists" && (
            <div className="space-y-6">
              <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
                <h1 className="text-2xl font-bold tracking-tight">Your Playlists</h1>
                <p className="mt-1 text-xs text-zinc-500">System and user-managed playlists on Streamly.</p>
              </div>

              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {/* Watch Later Playlist */}
                <div
                  onClick={() => setCurrentPage("Watch Later")}
                  className="group cursor-pointer overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs transition hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="relative aspect-video w-full bg-zinc-800 flex items-center justify-center text-white">
                    <svg className="h-12 w-12 text-zinc-400 group-hover:scale-110 transition duration-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-2 py-0.5 text-xs font-bold text-white">
                      {savedIds.length} videos
                    </span>
                  </div>
                  <div className="p-4">
                    <h3 className="font-bold text-base text-zinc-900 dark:text-zinc-100">Watch Later</h3>
                    <p className="mt-1 text-xs text-zinc-500">Saved videos to watch anytime</p>
                  </div>
                </div>

                {/* Liked Videos Playlist */}
                <div
                  onClick={() => setCurrentPage("Liked")}
                  className="group cursor-pointer overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs transition hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="relative aspect-video w-full bg-zinc-800 flex items-center justify-center text-white">
                    <svg className="h-12 w-12 text-zinc-400 group-hover:scale-110 transition duration-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8a3 3 0 0 1 2 3l-1 5h5a3 3 0 0 1 3 4l-2 6a3 3 0 0 1-3 2H7" />
                    </svg>
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-2 py-0.5 text-xs font-bold text-white">
                      {likedIds.length} videos
                    </span>
                  </div>
                  <div className="p-4">
                    <h3 className="font-bold text-base text-zinc-900 dark:text-zinc-100">Liked Videos</h3>
                    <p className="mt-1 text-xs text-zinc-500">Videos you reacted positively to</p>
                  </div>
                </div>

                {/* History Playlist */}
                <div
                  onClick={() => setCurrentPage("History")}
                  className="group cursor-pointer overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs transition hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="relative aspect-video w-full bg-zinc-800 flex items-center justify-center text-white">
                    <svg className="h-12 w-12 text-zinc-400 group-hover:scale-110 transition duration-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                      <path d="M3 3v5h5" />
                      <path d="M12 7v5l4 2" />
                    </svg>
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-2 py-0.5 text-xs font-bold text-white">
                      {historyIds.length} videos
                    </span>
                  </div>
                  <div className="p-4">
                    <h3 className="font-bold text-base text-zinc-900 dark:text-zinc-100">Watch History</h3>
                    <p className="mt-1 text-xs text-zinc-500">Recently watched videos</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SETTINGS PAGE */}
          {currentPage === "Settings" && (
            <div className="max-w-2xl space-y-6">
              <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
                <h1 className="text-2xl font-bold tracking-tight">Streamly Settings</h1>
                <p className="mt-1 text-xs text-zinc-500">Customize your video playback and interface preferences.</p>
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-6">
                <div>
                  <label className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Default Playback Quality</label>
                  <p className="text-xs text-zinc-500">Choose the default streaming resolution for watch sessions.</p>
                  <select
                    value={playbackQuality}
                    onChange={(e) => setPlaybackQuality(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-zinc-300 bg-transparent px-3.5 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value="1080p Full HD">1080p Full HD (Recommended)</option>
                    <option value="720p HD">720p HD</option>
                    <option value="480p SD">480p Standard</option>
                    <option value="Auto">Auto (Bandwidth Adaptive)</option>
                  </select>
                </div>

                <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
                  <div>
                    <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Autoplay Next Video</span>
                    <p className="text-xs text-zinc-500">Automatically play recommended video after finishing.</p>
                  </div>
                  <button
                    onClick={() => setAutoPlayNext((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      autoPlayNext ? "bg-red-600" : "bg-zinc-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        autoPlayNext ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
                  <div>
                    <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Theater Cinema Mode</span>
                    <p className="text-xs text-zinc-500">Widen the player stage for cinema-like presentation.</p>
                  </div>
                  <button
                    onClick={() => setTheaterMode((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      theaterMode ? "bg-red-600" : "bg-zinc-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        theaterMode ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ACCOUNT PAGE */}
          {currentPage === "Account" && (
            <div className="max-w-2xl space-y-6">
              <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
                <h1 className="text-2xl font-bold tracking-tight">Your Streamly Account</h1>
                <p className="mt-1 text-xs text-zinc-500">Manage your profile, channel, and platform connection.</p>
              </div>

              {userProfile ? (
                <div className="space-y-6">
                  {/* Profile Card */}
                  <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                    {userProfile.photoURL ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={userProfile.photoURL}
                        alt={userProfile.displayName || "User"}
                        className="h-16 w-16 rounded-full object-cover ring-2 ring-red-600"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl font-bold text-white">
                        {(userProfile.displayName || "U").charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                        {userProfile.displayName || "Streamly Creator"}
                      </h3>
                      <p className="text-xs text-zinc-500">{userProfile.email}</p>
                      <span className="mt-2 inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400">
                        Signed In with Google
                      </span>
                    </div>
                  </div>

                  {/* Channel Status */}
                  <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                    <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100 uppercase tracking-wider text-zinc-400">
                      Channel Status
                    </h3>
                    {channelData ? (
                      <div className="mt-3 flex items-center justify-between">
                        <div>
                          <p className="font-bold text-base">{channelData.channelName}</p>
                          <p className="text-xs text-zinc-500">
                            {channelData.subscriberCount} subscribers • {channelData.videoCount} uploads
                          </p>
                        </div>
                        <Link
                          href="/studio"
                          className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                        >
                          Go to Studio
                        </Link>
                      </div>
                    ) : (
                      <div className="mt-3 flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-sm">No Channel Created Yet</p>
                          <p className="text-xs text-zinc-500">Create a channel to start publishing videos.</p>
                        </div>
                        <Link
                          href="/studio"
                          className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                        >
                          Create Channel
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* Quick Creator Shortcuts */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Link
                      href="/studio/live"
                      className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-4 text-center transition hover:border-red-600 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <span className="text-xl">💻</span>
                      <span className="mt-2 text-xs font-bold">Screen Recorder</span>
                      <span className="text-[10px] text-zinc-500">Capture laptop demos</span>
                    </Link>

                    <Link
                      href="/studio/upload"
                      className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-4 text-center transition hover:border-red-600 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <span className="text-xl">☁</span>
                      <span className="mt-2 text-xs font-bold">Upload Video</span>
                      <span className="text-[10px] text-zinc-500">Publish MP4 / WebM</span>
                    </Link>

                    <Link
                      href="/studio/customize"
                      className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-4 text-center transition hover:border-red-600 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <span className="text-xl">🎨</span>
                      <span className="mt-2 text-xs font-bold">Customization</span>
                      <span className="text-[10px] text-zinc-500">Banner & Avatar</span>
                    </Link>
                  </div>

                  <button
                    onClick={() => signOut(auth)}
                    className="w-full rounded-xl border border-red-200 py-2.5 text-xs font-bold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-950/30"
                  >
                    Sign out of Streamly
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <p className="font-semibold text-sm">You are currently signed out.</p>
                  <p className="mt-1 text-xs text-zinc-500">Sign in with Google to manage your account and channel.</p>
                </div>
              )}
            </div>
          )}

          {/* SKELETON LOADING STATE */}
          {loading && currentPage !== "Home" && currentPage !== "Settings" && currentPage !== "Account" && currentPage !== "Playlists" && currentPage !== "Shorts" ? (
            <div className="grid grid-cols-1 gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="flex animate-pulse flex-col gap-3">
                  <div className="aspect-video w-full rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
                  <div className="flex gap-3">
                    <div className="h-9 w-9 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
                      <div className="h-3 w-1/2 rounded bg-zinc-200 dark:bg-zinc-800" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* SHORTS PAGE PLAYER */}
              {currentPage === "Shorts" && (
                <div className="py-1">
                  <ShortsPlayer
                    shorts={shortsVideos}
                    initialIndex={selectedShortIndex}
                  />
                </div>
              )}

              {/* CONTINUE WATCHING SECTION (Home only) */}
              {currentPage === "Home" &&
                selectedCategory === "All" &&
                !search &&
                continueWatching.length > 0 && (
                  <section className="mb-8">
                    <div className="mb-4 flex items-center justify-between">
                      <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                        Continue Watching
                      </h2>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">
                        Pick up where you left off
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {continueWatching.slice(0, 4).map((item) => (
                        <VideoCard
                          key={`cw-${item.videoId}`}
                          id={item.videoId}
                          title={item.title}
                          channel={item.channelName}
                          channelId={item.channelId}
                          thumbnail={item.thumbnailUrl}
                          views={item.views}
                          duration={formatDuration(item.durationSeconds)}
                          progressPercent={item.progressPercent}
                          remainingSeconds={item.remainingSeconds}
                          resumeSeconds={item.positionSeconds}
                        />
                      ))}
                    </div>
                  </section>
                )}

              {/* VIDEO GRID FOR FEED PAGES */}
              {currentPage !== "Settings" &&
                currentPage !== "Account" &&
                currentPage !== "Playlists" &&
                currentPage !== "Shorts" && (
                  <div className="grid grid-cols-1 gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {/* If on Home with All category and not searching, show first 4 regular videos, then YouTube-style Shorts shelf, then remaining */}
                    {currentPage === "Home" && selectedCategory === "All" && !search && shortsVideos.length > 0 ? (
                      <>
                        {filteredVideos.slice(0, 4).map((video) => (
                          <div key={String(video.id)} className="group relative flex flex-col">
                            <VideoCard
                              id={video.id}
                              title={video.title}
                              channel={video.channel}
                              channelId={video.channelId}
                              thumbnail={video.thumbnail}
                              views={video.views}
                              duration={video.duration}
                              isLive={video.isLive}
                            />
                          </div>
                        ))}

                        {/* YOUTUBE-STYLE SHORTS SHELF */}
                        <div className="col-span-full my-4 rounded-3xl border border-zinc-200/80 bg-zinc-50/50 p-6 dark:border-zinc-800 dark:bg-zinc-900/40">
                          <div className="mb-4 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-600 text-white shadow-xs">
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                                  <path d="M17.77 10.32l-1.2-.5-1.1-.47.66-.4c1.37-.84 1.8-2.65.96-4.02-.84-1.37-2.65-1.8-4.02-.96l-7.07 4.31c-1.37.84-1.8 2.65-.96 4.02.84 1.37 2.65 1.8 4.02.96l1.2.5 1.1.47-.66.4c-1.37.84-1.8 2.65-.96 4.02.84 1.37 2.65 1.8 4.02.96l7.07-4.31c1.37-.84 1.8-2.65.96-4.02z" />
                                </svg>
                              </div>
                              <div>
                                <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                                  Streamly Shorts
                                </h2>
                                <p className="text-xs text-zinc-500">Quick-bite vertical video highlights</p>
                              </div>
                            </div>
                            <button
                              onClick={() => {
                                setSelectedShortIndex(0);
                                setCurrentPage("Shorts");
                              }}
                              className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                            >
                              View all Shorts →
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-4">
                            {shortsVideos.map((short, idx) => (
                              <div
                                key={String(short.id)}
                                onClick={() => {
                                  setSelectedShortIndex(idx);
                                  setCurrentPage("Shorts");
                                }}
                                className="group cursor-pointer flex flex-col"
                              >
                                <div className="relative aspect-[9/16] w-full overflow-hidden rounded-2xl bg-zinc-900 shadow-md transition-all duration-300 group-hover:scale-[1.02] group-hover:shadow-xl">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={short.thumbnail}
                                    alt={short.title}
                                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                    loading="lazy"
                                  />
                                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-transparent to-black/25" />
                                  <div className="absolute top-2.5 right-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
                                    {short.duration}
                                  </div>
                                  <div className="absolute bottom-3 left-3 right-3 text-white">
                                    <h3 className="line-clamp-2 text-sm font-bold leading-tight drop-shadow-sm group-hover:text-red-400 transition-colors">
                                      {short.title}
                                    </h3>
                                    <p className="mt-1 text-xs text-zinc-300">
                                      {typeof short.views === "number" ? `${short.views.toLocaleString()} views` : short.views}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {filteredVideos.slice(4).map((video) => (
                          <div key={String(video.id)} className="group relative flex flex-col">
                            <VideoCard
                              id={video.id}
                              title={video.title}
                              channel={video.channel}
                              channelId={video.channelId}
                              thumbnail={video.thumbnail}
                              views={video.views}
                              duration={video.duration}
                              isLive={video.isLive}
                            />
                          </div>
                        ))}
                      </>
                    ) : (
                      filteredVideos.map((video) => (
                        <div key={String(video.id)} className="group relative flex flex-col">
                          <VideoCard
                            id={video.id}
                            title={video.title}
                            channel={video.channel}
                            channelId={video.channelId}
                            thumbnail={video.thumbnail}
                            views={video.views}
                            duration={video.duration}
                            isLive={video.isLive}
                          />

                          {/* Contextual Action for History */}
                          {currentPage === "History" && (
                            <div className="mt-2.5 flex items-center justify-between border-t border-zinc-100 pt-2 dark:border-zinc-800">
                              <span className="text-[11px] text-zinc-400">In your watch history</span>
                              <button
                                onClick={() => removeFromHistory(video.id)}
                                title="Remove from Watch History"
                                className="flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-zinc-600 transition hover:bg-red-50 hover:text-red-600 dark:text-zinc-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              >
                                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <line x1="18" y1="6" x2="6" y2="18" />
                                  <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                                Remove
                              </button>
                            </div>
                          )}

                          {/* Contextual Action for Watch Later */}
                          {currentPage === "Watch Later" && (
                            <div className="mt-2.5 flex items-center justify-between border-t border-zinc-100 pt-2 dark:border-zinc-800">
                              <span className="text-[11px] text-zinc-400">Saved to Watch Later</span>
                              <button
                                onClick={() => removeFromWatchLater(video.id)}
                                title="Remove from Watch Later"
                                className="flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                              >
                                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                                  <line x1="18" y1="6" x2="6" y2="18" />
                                  <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                                Remove
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
            </>
          )}

          {/* Clean Streamly Empty States */}
          {!loading &&
            currentPage !== "Settings" &&
            currentPage !== "Account" &&
            currentPage !== "Playlists" &&
            currentPage !== "Shorts" &&
            filteredVideos.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20 text-center">
                <div className="mb-4 flex h-24 w-24 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800/60 dark:text-zinc-500">
                  {currentPage === "Watch Later" ? (
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  ) : currentPage === "History" ? (
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                      <path d="M3 3v5h5" />
                      <path d="M12 7v5l4 2" />
                    </svg>
                  ) : currentPage === "Liked" ? (
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8a3 3 0 0 1 2 3l-1 5h5a3 3 0 0 1 3 4l-2 6a3 3 0 0 1-3 2H7" />
                    </svg>
                  ) : currentPage === "Subscriptions" ? (
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2z" />
                    </svg>
                  ) : (
                    <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  )}
                </div>

                <h2 className="text-lg font-bold text-zinc-800 dark:text-zinc-200">
                  {currentPage === "Watch Later"
                    ? "No videos in Watch Later"
                    : currentPage === "History"
                      ? "Keep track of what you watch"
                      : currentPage === "Liked"
                        ? "No liked videos yet"
                        : currentPage === "Subscriptions"
                          ? "Don't miss a new video"
                          : search
                            ? "No videos found for your search"
                            : "No videos found"}
                </h2>

                <p className="mt-1 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
                  {currentPage === "Watch Later"
                    ? "Save videos to watch them later. Your saved videos will show up right here."
                    : currentPage === "History"
                      ? "Watch history isn't viewable when signed out or empty. Open any video to begin tracking."
                      : currentPage === "Liked"
                        ? "Like videos while watching to add them to your personalized collection."
                        : currentPage === "Subscriptions"
                          ? "Subscribe to your favorite channels to see their latest videos appear in this feed."
                          : search
                            ? `We couldn't find any results matching "${search}". Try searching for something else.`
                            : "Try selecting another category above."}
                </p>

                {currentPage !== "Home" && (
                  <button
                    onClick={() => setCurrentPage("Home")}
                    className="mt-6 rounded-full bg-zinc-900 px-5 py-2 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                  >
                    Explore Videos
                  </button>
                )}
              </div>
            )}
        </main>
      </div>
    </div>
  );
}
