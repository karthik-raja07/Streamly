"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useTheme } from "@/context/ThemeContext";

const navItems = [
  {
    label: "Dashboard",
    href: "/studio",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={active ? "0" : "2"}
      >
        <path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z" />
      </svg>
    ),
  },
  {
    label: "Content",
    href: "/studio/videos",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={active ? "0" : "2"}
      >
        <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
      </svg>
    ),
  },
  {
    label: "Moderation",
    href: "/studio/moderation",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? "2.5" : "2"}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
  },
  {
    label: "Go Live",
    href: "/studio/live",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? "2.5" : "2"}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
        <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
        <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
        <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
      </svg>
    ),
  },
  {
    label: "Customization",
    href: "/studio/customize",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? "2.5" : "2"}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
      </svg>
    ),
  },
  {
    label: "Upload video",
    href: "/studio/upload",
    icon: (active: boolean) => (
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? "2.5" : "2"}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
  },
];

export default function StudioLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const [userPhoto, setUserPhoto] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [hasActiveLive, setHasActiveLive] = useState(false);
  const [isStoppingLive, setIsStoppingLive] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function checkLive() {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        if (isMounted) setHasActiveLive(false);
        return;
      }

      try {
        const token = await currentUser.getIdToken();
        const res = await fetch("/api/live/stream", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setHasActiveLive(Boolean(data.activeStream));
          }
        }
      } catch {
        // ignore
      }
    }

    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        setUserPhoto(user.photoURL);
        setUserName(user.displayName || user.email || "Creator");
        checkLive();
      } else {
        setUserPhoto(null);
        setUserName(null);
        if (isMounted) setHasActiveLive(false);
      }
    });

    function onLiveChanged() {
      checkLive();
    }

    window.addEventListener("streamly:live-status-changed", onLiveChanged);
    const interval = setInterval(checkLive, 8000);

    return () => {
      isMounted = false;
      unsub();
      window.removeEventListener("streamly:live-status-changed", onLiveChanged);
      clearInterval(interval);
    };
  }, []);

  async function handleStopLiveGlobal() {
    if (!confirm("Are you sure you want to stop your active livestream?")) return;
    setIsStoppingLive(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;

      const token = await currentUser.getIdToken();
      await fetch("/api/live/stream", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });

      // Stop any local screen recording session if running
      if (
        typeof window !== "undefined" &&
        (window as unknown as { __streamlyRecordingSession?: { recorder?: MediaRecorder; screenStream?: MediaStream; micStream?: MediaStream } }).__streamlyRecordingSession
      ) {
        try {
          const s = (window as unknown as { __streamlyRecordingSession?: { recorder?: MediaRecorder; screenStream?: MediaStream; micStream?: MediaStream } }).__streamlyRecordingSession;
          if (s?.recorder && s.recorder.state !== "inactive") {
            s.recorder.stop();
          }
          s?.screenStream?.getTracks().forEach((t) => t.stop());
          s?.micStream?.getTracks().forEach((t) => t.stop());
          (window as unknown as { __streamlyRecordingSession?: unknown }).__streamlyRecordingSession = null;
        } catch {}
      }

      setHasActiveLive(false);
      window.dispatchEvent(new CustomEvent("streamly:live-status-changed"));
    } catch (err) {
      console.error("Stop live error:", err);
    } finally {
      setIsStoppingLive(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100 flex flex-col">
      {/* Studio Header Bar */}
      <header className="sticky top-0 z-50 flex h-14 items-center justify-between border-b border-zinc-200 bg-white/95 px-4 backdrop-blur-md dark:border-zinc-800 dark:bg-[#0f0f0f]/95">
        <div className="flex items-center gap-4">
          <button
            onClick={() => setSidebarOpen((prev) => !prev)}
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-200 dark:hover:bg-zinc-800"
            aria-label="Toggle navigation"
            title="Toggle Studio menu"
          >
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <Link href="/studio" className="flex items-center gap-2 group">
            <div className="flex h-7 w-9 items-center justify-center rounded-lg bg-red-600 text-white shadow-xs transition group-hover:scale-105">
              <svg className="h-3.5 w-3.5 translate-x-0.5 fill-current" viewBox="0 0 24 24">
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-lg font-extrabold tracking-tight">STREAMLY</span>
              <span className="text-[10px] font-semibold uppercase text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 px-1.5 py-0.5 rounded">
                STUDIO
              </span>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-2.5">
          {hasActiveLive ? (
            <div className="flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-600/10 px-2.5 py-1 text-xs">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-600" />
              </span>
              <Link
                href="/studio/live"
                className="font-bold text-red-600 dark:text-red-400 hover:underline"
              >
                LIVE
              </Link>
              <button
                onClick={handleStopLiveGlobal}
                disabled={isStoppingLive}
                title="Stop active livestream"
                className="ml-1 cursor-pointer rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
              >
                {isStoppingLive ? "..." : "⏹ Stop"}
              </button>
            </div>
          ) : (
            <Link
              href="/studio/live"
              className="hidden sm:flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-100 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
              <span>Go Live</span>
            </Link>
          )}

          <Link
            href="/studio/upload"
            className="flex items-center gap-1.5 rounded-full bg-red-600 px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 active:scale-95"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Create</span>
          </Link>

          <Link
            href="/"
            className="hidden sm:flex items-center gap-1.5 rounded-full border border-zinc-200 px-3.5 py-1.5 text-xs sm:text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            title="Back to Streamly home"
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
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back to Streamly</span>
          </Link>

          {/* Theme Toggle Button */}
          <button
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            title={`Switch to ${theme === "dark" ? "Light" : "Dark"} mode (Current: ${theme === "dark" ? "Dark Mode" : "Light Mode"})`}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {theme === "dark" ? (
              <svg
                className="h-4 w-4 text-amber-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="5" fill="currentColor" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg
                className="h-4 w-4 text-zinc-700 dark:text-zinc-300"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>

          {userPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={userPhoto}
              alt={userName || "Profile"}
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-full object-cover ring-1 ring-zinc-200 dark:ring-zinc-700"
            />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
              {(userName || "C").charAt(0).toUpperCase()}
            </div>
          )}
        </div>
      </header>

      {/* Main Container: Sidebar + Content */}
      <div className="flex flex-1">
        {/* Studio Sidebar */}
        <aside
          className={`shrink-0 border-r border-zinc-200 bg-white transition-all duration-200 dark:border-zinc-800 dark:bg-[#0f0f0f] ${
            sidebarOpen ? "w-64" : "w-18"
          } hidden md:flex flex-col justify-between py-3`}
        >
          <nav className="space-y-1 px-2">
            {navItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-4 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    active
                      ? "bg-red-50 text-red-600 font-semibold dark:bg-red-950/30 dark:text-red-400"
                      : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  }`}
                  title={item.label}
                >
                  <div className="shrink-0">{item.icon(active)}</div>
                  {sidebarOpen && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-zinc-100 px-2 pt-3 dark:border-zinc-800">
            <Link
              href="/"
              className="flex items-center gap-4 rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <svg
                className="h-5 w-5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
              </svg>
              {sidebarOpen && <span>Exit Studio</span>}
            </Link>
          </div>
        </aside>

        {/* Studio Content Area */}
        <div className="min-w-0 flex-1 overflow-x-hidden p-4 sm:p-6 lg:p-8">
          {children}
        </div>
      </div>
    </div>
  );
}
