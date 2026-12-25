"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";

export type PageType =
  | "Home"
  | "Explore"
  | "Subscriptions"
  | "Shorts"
  | "History"
  | "Playlists"
  | "Liked"
  | "Watch Later"
  | "Downloads"
  | "Video Call"
  | "Settings"
  | "Account";

type SidebarProps = {
  currentPage: PageType;
  onNavigate: (page: PageType) => void;
  isCollapsed?: boolean;
};

export default function Sidebar({
  currentPage,
  onNavigate,
  isCollapsed = false,
}: SidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    function handleToggleMobile() {
      setMobileOpen((prev) => !prev);
    }
    function handleResize() {
      if (window.innerWidth >= 768) {
        setMobileOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileOpen(false);
      }
    }
    window.addEventListener("streamly:toggle-mobile-sidebar", handleToggleMobile);
    window.addEventListener("resize", handleResize);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("streamly:toggle-mobile-sidebar", handleToggleMobile);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  function handleNav(page: PageType) {
    setMobileOpen(false);
    onNavigate(page);
  }

  if (isCollapsed && !mobileOpen) {
    return (
      <aside
        className="sticky top-14 hidden w-18 shrink-0 flex-col items-center py-2 transition-all duration-200 md:flex"
        aria-label="Sidebar navigation"
      >
        <nav className="flex w-full flex-col items-center gap-1.5">
          <Link
            href="/"
            onClick={() => onNavigate("Home")}
            title="Home"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Home"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill={currentPage === "Home" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={currentPage === "Home" ? "0" : "1.8"}>
              <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
            </svg>
            <span className="text-[10px] tracking-tight">Home</span>
          </Link>

          <button
            onClick={() => onNavigate("Explore")}
            title="Explore"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Explore"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="10" />
              <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
            </svg>
            <span className="text-[10px] tracking-tight">Explore</span>
          </button>

          <button
            onClick={() => onNavigate("Subscriptions")}
            title="Subscriptions"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Subscriptions"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill={currentPage === "Subscriptions" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={currentPage === "Subscriptions" ? "0" : "1.8"}>
              <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
            </svg>
            <span className="text-[10px] tracking-tight">Subs</span>
          </button>

          <button
            onClick={() => onNavigate("Shorts")}
            title="Shorts"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Shorts"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span className="text-[10px] tracking-tight">Shorts</span>
          </button>

          <div className="my-1.5 h-px w-8 bg-zinc-200 dark:bg-zinc-800" />

          <button
            onClick={() => onNavigate("History")}
            title="History"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "History"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M12 7v5l4 2" />
            </svg>
            <span className="text-[10px] tracking-tight">History</span>
          </button>

          <Link
            href="/downloads"
            title="Downloads"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Downloads"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span className="text-[10px] tracking-tight">Downloads</span>
          </Link>

          <Link
            href="/subscription"
            title="Memberships"
            className="flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <svg className="h-5 w-5 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
            <span className="text-[10px] tracking-tight">VIP Plans</span>
          </Link>

          <Link
            href="/calls"
            title="Video Call"
            className={`flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center transition ${
              currentPage === "Video Call"
                ? "font-semibold text-red-600 dark:text-red-500"
                : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <svg className="h-5 w-5 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="23 7 16 12 23 17 23 7" />
              <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
            </svg>
            <span className="text-[10px] tracking-tight">Call</span>
          </Link>

          <Link
            href="/studio"
            title="Streamly Studio"
            className="flex w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-center text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <svg className="h-5 w-5 text-red-600" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
            </svg>
            <span className="text-[10px] tracking-tight">Studio</span>
          </Link>
        </nav>
      </aside>
    );
  }

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 top-14 z-40 bg-black/50 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={`${
          mobileOpen
            ? "fixed top-14 bottom-0 left-0 z-50 block h-[calc(100dvh-3.5rem)] w-64 max-w-[85vw] overscroll-contain border-r border-zinc-200 bg-white pb-8 shadow-2xl dark:border-zinc-800 dark:bg-[#0f0f0f]"
            : "sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 md:block"
        } shrink-0 overflow-y-auto px-3 py-3 transition-all duration-200`}
        aria-label="Sidebar navigation"
        onClick={(e) => {
          if (!mobileOpen) return;
          const target = e.target as HTMLElement;
          if (target.closest("a") || target.closest("button")) {
            setMobileOpen(false);
          }
        }}
      >
      <div className="flex flex-col gap-5 text-sm">
        {/* MAIN SECTION */}
        <div>
          <span className="mb-1 block px-3.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
            Main
          </span>
          <nav className="flex flex-col gap-0.5">
            <Link
              href="/"
              onClick={() => handleNav("Home")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Home"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill={currentPage === "Home" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={currentPage === "Home" ? "0" : "1.8"}>
                <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
              </svg>
              <span>Home</span>
            </Link>

            <button
              onClick={() => onNavigate("Explore")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Explore"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="10" />
                <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
              </svg>
              <span>Explore</span>
            </button>

            <button
              onClick={() => onNavigate("Subscriptions")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Subscriptions"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill={currentPage === "Subscriptions" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={currentPage === "Subscriptions" ? "0" : "1.8"}>
                <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
              </svg>
              <span>Subscriptions</span>
            </button>

            <button
              onClick={() => onNavigate("Shorts")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Shorts"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <span>Shorts</span>
            </button>
          </nav>
        </div>

        <div className="h-px bg-zinc-200 dark:bg-zinc-800" />

        {/* LIBRARY SECTION */}
        <div>
          <span className="mb-1 block px-3.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
            Library
          </span>
          <nav className="flex flex-col gap-0.5">
            <button
              onClick={() => onNavigate("History")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "History"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M12 7v5l4 2" />
              </svg>
              <span>History</span>
            </button>

            <button
              onClick={() => onNavigate("Playlists")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Playlists"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </svg>
              <span>Playlists</span>
            </button>

            <button
              onClick={() => onNavigate("Liked")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Liked"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8a3 3 0 0 1 2 3l-1 5h5a3 3 0 0 1 3 4l-2 6a3 3 0 0 1-3 2H7" />
              </svg>
              <span>Liked Videos</span>
            </button>

            <button
              onClick={() => onNavigate("Watch Later")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Watch Later"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span>Watch Later</span>
            </button>

            <Link
              href="/downloads"
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Downloads"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Downloads</span>
            </Link>

            <Link
              href="/studio/videos"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
              <span>Your Videos</span>
            </Link>
          </nav>
        </div>

        <div className="h-px bg-zinc-200 dark:bg-zinc-800" />

        {/* CREATOR SECTION */}
        <div>
          <span className="mb-1 block px-3.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
            Creator
          </span>
          <nav className="flex flex-col gap-0.5">
            <Link
              href="/calls"
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Video Call"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
              <span>Video Call</span>
            </Link>

            <Link
              href="/studio"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0 text-red-600" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
              </svg>
              <span>Creator Studio</span>
            </Link>

            <Link
              href="/studio/live"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="2" fill="currentColor" />
                <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
                <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
              </svg>
              <div className="flex items-center gap-2">
                <span>Go Live / Record</span>
                <span className="rounded bg-red-100 px-1.5 py-0.2 text-[9px] font-bold text-red-600 dark:bg-red-950/60 dark:text-red-400">
                  REC
                </span>
              </div>
            </Link>

            <Link
              href="/studio/upload"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              <span>Upload Video</span>
            </Link>

            <Link
              href="/studio/customize"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
              <span>Your Channel</span>
            </Link>
          </nav>
        </div>

        <div className="h-px bg-zinc-200 dark:bg-zinc-800" />

        {/* SETTINGS SECTION */}
        <div>
          <span className="mb-1 block px-3.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
            Settings
          </span>
          <nav className="flex flex-col gap-0.5">
            <Link
              href="/subscription"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
              <div className="flex items-center gap-2">
                <span>Memberships</span>
                <span className="rounded bg-amber-100 px-1.5 py-0.2 text-[9px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-400">
                  VIP
                </span>
              </div>
            </Link>

            <Link
              href="/settings/security"
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            >
              <svg className="h-5 w-5 shrink-0 text-blue-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span>Security</span>
            </Link>

            <button
              onClick={() => onNavigate("Settings")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Settings"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span>Settings</span>
            </button>

            <button
              onClick={() => onNavigate("Account")}
              className={`flex w-full cursor-pointer items-center gap-4 rounded-xl px-3.5 py-2.5 text-left transition ${
                currentPage === "Account"
                  ? "bg-red-50 font-semibold text-red-600 dark:bg-red-950/30 dark:text-red-400"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              <span>Account</span>
            </button>
          </nav>
        </div>

        {/* Footer info */}
        <div className="pt-2 text-[11px] text-zinc-400">
          <p className="font-semibold text-zinc-500">STREAMLY</p>
          <p className="text-[10px] tracking-wider text-zinc-400">WATCH. CREATE. SHARE.</p>
          <p className="mt-2 text-[10px]">© 2026 Streamly Platform</p>
        </div>
      </div>
    </aside>
    </>
  );
}
