"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  signOut,
} from "firebase/auth";
import { auth } from "../lib/firebase";
import { useTheme } from "@/context/ThemeContext";
import AuthDialog from "@/components/AuthDialog";
import {
  trackLoginEvent,
  resetSessionId,
  revokeCurrentSessionOnSignOut,
} from "@/lib/session-client";

type HeaderProps = {
  search: string;
  setSearch: (value: string) => void;
  onToggleSidebar: () => void;
};

type UserInfo = {
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
};

export default function Header({
  search,
  setSearch,
  onToggleSidebar,
}: HeaderProps) {
  const { theme, toggleTheme, isManual } = useTheme();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [isAuthDialogOpen, setIsAuthDialogOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [hasActiveLive, setHasActiveLive] = useState(false);
  const [isStoppingLive, setIsStoppingLive] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);

  // Listen for Firebase authentication changes.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        console.info("[Header] Auth state signed in:", {
          uid: currentUser.uid,
          emailVerified: currentUser.emailVerified,
        });
        setUser({
          displayName: currentUser.displayName,
          email: currentUser.email,
          photoURL:
            currentUser.providerData.find(
              (provider) => provider.providerId === "google.com"
            )?.photoURL || currentUser.photoURL,
        });

        const providerId = currentUser.providerData[0]?.providerId;
        const loginMethod =
          providerId === "password" ? "Email & Password" : "Google Authentication";

        currentUser.getIdToken().then((token) => {
          trackLoginEvent({ token, status: "success", loginMethod });
        }).catch(() => {});
      } else {
        console.info("[Header] Auth state signed out");
        setUser(null);
      }
    });

    return () => unsubscribe();
  }, []);

  // Close the profile menu when clicking outside.
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setIsMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Poll and listen for active live streams for the current creator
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

    checkLive();

    function onLiveChanged() {
      checkLive();
    }

    window.addEventListener("streamly:live-status-changed", onLiveChanged);
    const interval = setInterval(checkLive, 8000);

    return () => {
      isMounted = false;
      window.removeEventListener("streamly:live-status-changed", onLiveChanged);
      clearInterval(interval);
    };
  }, [user]);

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

  // Sign out the current user.
  async function handleSignOut() {
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      if (token) {
        await revokeCurrentSessionOnSignOut(token);
      }
      resetSessionId();
      await signOut(auth);
      setIsMenuOpen(false);
    } catch (error) {
      console.error("Sign-out failed:", error);
      alert("Sign-out failed. Please try again.");
    }
  }

  // Voice search.
  function handleVoiceSearch() {
    type SpeechResult = {
      [index: number]: {
        transcript: string;
      };
    };

    type SpeechEvent = {
      results: ArrayLike<SpeechResult>;
    };

    type SpeechRecognitionLike = {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((event: SpeechEvent) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
    };

    type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

    const speechWindow = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };

    const SpeechRecognitionAPI =
      speechWindow.SpeechRecognition ||
      speechWindow.webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
      alert("Voice search is not supported in this browser.");
      return;
    }

    setIsListening(true);

    const recognition = new SpeechRecognitionAPI();

    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;

      if (transcript) {
        setSearch(transcript);
      }

      setIsListening(false);
    };

    recognition.onerror = () => {
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.start();
  }

  function handleHamburgerClick() {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      window.dispatchEvent(new CustomEvent("streamly:toggle-mobile-sidebar"));
      return;
    }
    onToggleSidebar();
  }

  return (
    <header className="sticky top-0 z-50 flex h-14 items-center justify-between gap-2 border-b border-zinc-200 bg-white/95 px-2 backdrop-blur-md transition-colors dark:border-zinc-800 dark:bg-[#0f0f0f]/95 sm:gap-4 sm:px-4">
      {/* Mobile Expanded Search Overlay */}
      {isMobileSearchOpen && (
        <div className="flex w-full items-center gap-2 md:hidden">
          <button
            type="button"
            onClick={() => setIsMobileSearchOpen(false)}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            aria-label="Close search"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="relative flex flex-1 items-center min-w-0">
            <input
              type="text"
              autoFocus
              placeholder="Search Streamly"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 w-full rounded-full border border-zinc-300 bg-transparent pl-3.5 pr-8 text-sm text-zinc-900 placeholder-zinc-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder-zinc-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleVoiceSearch}
            title={isListening ? "Listening..." : "Search with your voice"}
            aria-label="Search with your voice"
            className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition ${
              isListening
                ? "animate-pulse bg-red-600 text-white"
                : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            }`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="22" />
            </svg>
          </button>
        </div>
      )}

      {/* Left: Hamburger and Brand */}

      <div className={`${isMobileSearchOpen ? "hidden md:flex" : "flex"} shrink-0 items-center gap-1.5 sm:gap-3`}>
        <button
          onClick={handleHamburgerClick}
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:h-10 sm:w-10"
          aria-label="Toggle sidebar"
          title="Guide"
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

        <Link
          href="/"
          className="group flex shrink-0 items-center gap-1.5 focus:outline-none sm:gap-2"
          title="Streamly Home"
        >
          <div className="flex h-7 w-8 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm transition group-hover:scale-105 sm:w-9">
            <svg
              className="h-3.5 w-3.5 translate-x-0.5 fill-current"
              viewBox="0 0 24 24"
            >
              <polygon points="5 3 19 12 5 21 5 3" />
            </svg>
          </div>

          <span className="text-base font-extrabold tracking-tight text-zinc-900 dark:text-white sm:text-xl">
            STREAMLY
          </span>
        </Link>
      </div>

      {/* Center: Desktop/Tablet Search Bar */}

      <div className="mx-auto hidden max-w-2xl flex-1 items-center justify-center gap-3 md:flex">
        <div className="flex w-full max-w-xl items-center">
          <div className="relative flex flex-1 items-center">
            <input
              type="text"
              placeholder="Search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-10 w-full rounded-l-full border border-zinc-300 bg-transparent px-4 text-sm text-zinc-900 placeholder-zinc-500 shadow-inner outline-none transition focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder-zinc-400"
            />

            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-3 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          <button
            aria-label="Search"
            title="Search"
            className="flex h-10 w-16 cursor-pointer items-center justify-center rounded-r-full border border-l-0 border-zinc-300 bg-zinc-100 text-zinc-600 transition hover:bg-zinc-200 active:bg-zinc-300 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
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
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
        </div>

        {/* Microphone Button */}

        <button
          onClick={handleVoiceSearch}
          title={
            isListening
              ? "Listening..."
              : "Search with your voice"
          }
          aria-label="Search with your voice"
          className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition ${isListening
            ? "animate-pulse bg-red-600 text-white"
            : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-95 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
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
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="22" />
          </svg>
        </button>
      </div>

      {/* Right: Authentication and Profile */}

      <div className={`${isMobileSearchOpen ? "hidden md:flex" : "flex"} shrink-0 items-center gap-1 sm:gap-2`}>
        {/* Mobile Search Trigger */}
        <button
          type="button"
          onClick={() => setIsMobileSearchOpen(true)}
          aria-label="Open search"
          title="Search"
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-200 dark:hover:bg-zinc-800 md:hidden"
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
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </button>

        {/* Quick Light/Dark Theme Toggle */}
        <button
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          title={`Switch to ${theme === "dark" ? "Light" : "Dark"} mode (Current: ${theme === "dark" ? "Dark Mode" : "Light Mode"})`}
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:h-10 sm:w-10"
        >
          {theme === "dark" ? (
            <svg
              className="h-5 w-5 text-amber-400"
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
              className="h-5 w-5 text-zinc-700 dark:text-zinc-300"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>

        {user ? (
          <>
            {hasActiveLive && (
              <div className="flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-600/10 px-2.5 py-1 text-xs">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-red-600" />
                </span>
                <Link
                  href="/studio/live"
                  title="View live control room"
                  className="font-bold text-red-600 dark:text-red-400 hover:underline"
                >
                  LIVE
                </Link>
                <button
                  onClick={handleStopLiveGlobal}
                  disabled={isStoppingLive}
                  title="Stop your active livestream"
                  className="ml-1 cursor-pointer rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                >
                  {isStoppingLive ? "..." : "⏹ Stop"}
                </button>
              </div>
            )}

            <Link
              href="/studio/upload"
              title="Create video"
              className="flex h-9 items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1.5 text-xs sm:text-sm font-semibold text-zinc-800 transition hover:bg-zinc-200 active:scale-95 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <svg
                className="h-4 w-4 text-red-600"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span className="hidden sm:inline">Create</span>
            </Link>

            <div className="relative" ref={menuRef}>
            <button
              onClick={() => setIsMenuOpen((prev) => !prev)}
              aria-label="User account menu"
              className="flex cursor-pointer items-center gap-2 rounded-full p-0.5 ring-2 ring-transparent transition hover:ring-zinc-300 dark:hover:ring-zinc-700"
            >
              {user.photoURL ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.photoURL}
                  alt={user.displayName || "Google profile"}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full object-cover ring-1 ring-zinc-200 dark:ring-zinc-700"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
                  {(user.displayName || user.email || "U")
                    .charAt(0)
                    .toUpperCase()}
                </div>
              )}
            </button>

            {/* Profile Dropdown */}

            {isMenuOpen && (
              <div className="absolute right-0 mt-2 w-72 origin-top-right rounded-2xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center gap-3 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                  {user.photoURL ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.photoURL}
                      alt={user.displayName || "Google profile"}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white">
                      {(user.displayName || user.email || "U")
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {user.displayName || "User"}
                    </p>

                    <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {user.email}
                    </p>
                  </div>
                </div>

                <div className="border-b border-zinc-100 py-2 dark:border-zinc-800 space-y-0.5">
                  <Link
                    href="/studio"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-red-600 shrink-0"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                    >
                      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
                    </svg>
                    <span>Streamly Studio</span>
                  </Link>

                  <Link
                    href="/studio/upload"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-zinc-600 dark:text-zinc-400 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="17 8 12 3 7 8" />
                      <line x1="12" y1="3" x2="12" y2="15" />
                    </svg>
                    <span>Upload video</span>
                  </Link>

                  <Link
                    href="/studio/live"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-red-600 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
                      <circle cx="12" cy="12" r="2" fill="currentColor" />
                      <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
                    </svg>
                    <span>Go live</span>
                  </Link>

                  <Link
                    href="/studio/customize"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-zinc-600 dark:text-zinc-400 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </svg>
                    <span>Customize channel</span>
                  </Link>

                  <Link
                    href="/downloads"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-zinc-600 dark:text-zinc-400 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    <span>Downloads & Quota</span>
                  </Link>

                  <Link
                    href="/subscription"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-amber-500 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                    <div className="flex items-center gap-2">
                      <span>Memberships & Plans</span>
                      <span className="rounded bg-amber-100 px-1.5 py-0.2 text-[9px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-400">
                        VIP
                      </span>
                    </div>
                  </Link>

                  <Link
                    href="/settings/security"
                    onClick={() => setIsMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <svg
                      className="h-5 w-5 text-blue-500 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    </svg>
                    <span>Account Security</span>
                  </Link>

                  <button
                    onClick={toggleTheme}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <div className="flex items-center gap-3">
                      {theme === "dark" ? (
                        <svg className="h-5 w-5 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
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
                        <svg className="h-5 w-5 text-zinc-600 dark:text-zinc-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                        </svg>
                      )}
                      <span>Appearance: {theme === "dark" ? "Dark" : "Light"}</span>
                    </div>
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {isManual ? "Manual" : "Auto (IST)"}
                    </span>
                  </button>
                </div>

                <div className="pt-2">
                  <button
                    onClick={handleSignOut}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-red-600 transition hover:bg-red-50 dark:hover:bg-red-950/30"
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
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>

                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
          </>
        ) : (
          <button
            onClick={() => setIsAuthDialogOpen(true)}
            className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-zinc-300 px-2.5 py-1.5 text-xs font-medium text-blue-600 transition hover:border-blue-500 hover:bg-blue-50/50 active:scale-95 dark:border-zinc-700 dark:text-blue-400 dark:hover:bg-blue-950/30 sm:gap-2 sm:px-3.5 sm:text-sm"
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
              <circle cx="12" cy="8" r="4" />
              <path d="M20 21a8 8 0 1 0-16 0" />
            </svg>

            <span>Sign in</span>
          </button>
        )}
      </div>

      <AuthDialog
        isOpen={isAuthDialogOpen}
        onClose={() => setIsAuthDialogOpen(false)}
      />
    </header>
  );
}