"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header";
import Sidebar, { type PageType } from "@/components/Sidebar";
import { copyTextToClipboard, parseMeetingIdInput } from "@/lib/calls";
import {
  MAX_MEETING_PARTICIPANTS_CAP,
  MIN_MEETING_PARTICIPANTS,
  getConfiguredMaxParticipants,
} from "@/lib/call-permissions";

interface CreatedMeeting {
  meetingId: string;
  title: string;
  hostUid: string;
  hostName: string;
  status: string;
  isLocked?: boolean;
  maxParticipants?: number;
  participantCount?: number;
  createdAt: string;
}

export default function VideoCallsLobbyPage() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [meetingTitle, setMeetingTitle] = useState("");
  const [maxParticipants, setMaxParticipants] = useState<number>(() =>
    getConfiguredMaxParticipants()
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdMeeting, setCreatedMeeting] = useState<CreatedMeeting | null>(
    null
  );
  const [recentMeetings, setRecentMeetings] = useState<CreatedMeeting[]>([]);
  const [copied, setCopied] = useState(false);

  const [joinInput, setJoinInput] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setRecentMeetings([]);
        return;
      }
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch("/api/calls", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (Array.isArray(data?.meetings)) {
            setRecentMeetings(data.meetings);
          }
        }
      } catch {
        // Non-fatal
      }
    });
    return () => unsub();
  }, []);

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    if (!user || creating) return;
    setCreating(true);
    setCreateError(null);

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: meetingTitle.trim() || undefined,
          maxParticipants,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.meeting) {
        setCreateError(data?.error || "Could not create meeting.");
        return;
      }

      setCreatedMeeting(data.meeting);
      setRecentMeetings((prev) => [data.meeting, ...prev.slice(0, 9)]);
      setMeetingTitle("");
    } catch {
      setCreateError("Network error while creating meeting.");
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinMeeting(e: React.FormEvent) {
    e.preventDefault();
    if (!user || joining) return;
    setJoinError(null);

    const parsedId = parseMeetingIdInput(joinInput);
    if (!parsedId) {
      setJoinError("Please enter a valid meeting ID or Streamly meeting link.");
      return;
    }

    setJoining(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/calls/${encodeURIComponent(parsedId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setJoinError(data?.error || "Meeting is invalid or unavailable.");
        return;
      }

      router.push(`/calls/${parsedId}`);
    } catch {
      setJoinError("Network error while checking meeting.");
    } finally {
      setJoining(false);
    }
  }

  const shareUrl =
    createdMeeting && typeof window !== "undefined"
      ? `${window.location.origin}/calls/${createdMeeting.meetingId}`
      : createdMeeting
      ? `/calls/${createdMeeting.meetingId}`
      : "";

  async function handleCopyLink() {
    if (!shareUrl) return;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  function handleSidebarNavigate(page: PageType) {
    setIsMobileSidebarOpen(false);
    if (page === "Home") router.push("/");
    else if (page === "Downloads") router.push("/downloads");
    else if (page === "Watch Later") router.push("/watch-later");
    else if (page === "Video Call") router.push("/calls");
    else router.push(`/?page=${encodeURIComponent(page)}`);
  }

  function handleToggleSidebar() {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setIsMobileSidebarOpen((prev) => !prev);
    } else {
      setIsSidebarCollapsed((prev) => !prev);
    }
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100 flex flex-col">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={handleToggleSidebar}
      />

      {isMobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            onClick={() => setIsMobileSidebarOpen(false)}
            className="fixed inset-0 top-14 bg-black/50 backdrop-blur-[1px]"
            aria-hidden="true"
          />
          <div className="relative z-10 mt-14 h-[calc(100vh-3.5rem)] border-r border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#0f0f0f]">
            <Sidebar
              currentPage="Video Call"
              onNavigate={handleSidebarNavigate}
            />
          </div>
        </div>
      )}

      <div className="flex flex-1">
        <div className="hidden md:block">
          <Sidebar
            currentPage="Video Call"
            onNavigate={handleSidebarNavigate}
            isCollapsed={isSidebarCollapsed}
          />
        </div>

        <main className="min-w-0 flex-1 px-4 py-8 sm:px-8 max-w-5xl mx-auto w-full">
          <div className="mb-8">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Streamly Video Calls
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              Start an instant peer-to-peer WebRTC video call or join with a meeting ID or link.
            </p>
          </div>

          {!authReady ? (
            <div className="rounded-2xl border border-zinc-200 p-8 text-center text-sm text-zinc-500 dark:border-zinc-800">
              Checking authentication...
            </div>
          ) : !user ? (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-8 text-center dark:border-zinc-800 dark:bg-zinc-900/50">
              <h2 className="text-lg font-semibold">Sign in required</h2>
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                Please use the Sign In button in the top-right header to create or join a Streamly video meeting.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Create Meeting Card */}
              <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/60">
                <div className="mb-4 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-600/10 text-red-600 dark:bg-red-600/20 dark:text-red-400">
                    <svg
                      className="h-5 w-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polygon points="23 7 16 12 23 17 23 7" />
                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                    </svg>
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">New Video Meeting</h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Create a room and share the link to invite someone
                    </p>
                  </div>
                </div>

                <form onSubmit={handleCreateMeeting} className="space-y-4">
                  <div>
                    <label
                      htmlFor="meeting-title"
                      className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      Meeting Title (Optional)
                    </label>
                    <input
                      id="meeting-title"
                      type="text"
                      value={meetingTitle}
                      onChange={(e) => setMeetingTitle(e.target.value)}
                      placeholder="e.g. Creator Sync or Study Session"
                      maxLength={80}
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-red-500 dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="max-participants"
                      className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      Max Participants ({MIN_MEETING_PARTICIPANTS}–{MAX_MEETING_PARTICIPANTS_CAP})
                    </label>
                    <select
                      id="max-participants"
                      value={maxParticipants}
                      onChange={(e) => setMaxParticipants(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-red-500 dark:border-zinc-700 dark:bg-zinc-950"
                    >
                      {Array.from(
                        {
                          length:
                            MAX_MEETING_PARTICIPANTS_CAP -
                            MIN_MEETING_PARTICIPANTS +
                            1,
                        },
                        (_, idx) => MIN_MEETING_PARTICIPANTS + idx
                      ).map((count) => (
                        <option key={count} value={count}>
                          {count} participants
                        </option>
                      ))}
                    </select>
                  </div>

                  {createError && (
                    <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
                      {createError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={creating}
                    className="w-full cursor-pointer rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
                  >
                    {creating ? "Creating Meeting..." : "Create Meeting"}
                  </button>
                </form>

                {createdMeeting && (
                  <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      Meeting Ready
                    </p>
                    <p className="mt-1 text-sm font-semibold">
                      {createdMeeting.title}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Meeting ID:{" "}
                      <code className="rounded bg-zinc-200 px-1.5 py-0.5 font-mono font-semibold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                        {createdMeeting.meetingId}
                      </code>
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                      >
                        {copied ? "Link Copied!" : "Copy Invite Link"}
                      </button>

                      <Link
                        href={`/calls/${createdMeeting.meetingId}`}
                        className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                      >
                        Join Meeting Now
                      </Link>
                    </div>
                  </div>
                )}
              </section>

              {/* Join Existing Meeting Card */}
              <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/60">
                <div className="mb-4 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-600/20 dark:text-blue-400">
                    <svg
                      className="h-5 w-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                      <polyline points="10 17 15 12 10 7" />
                      <line x1="15" y1="12" x2="3" y2="12" />
                    </svg>
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">Join a Meeting</h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Paste a meeting link or enter the meeting ID
                    </p>
                  </div>
                </div>

                <form onSubmit={handleJoinMeeting} className="space-y-4">
                  <div>
                    <label
                      htmlFor="join-meeting-input"
                      className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      Meeting ID or Link
                    </label>
                    <input
                      id="join-meeting-input"
                      type="text"
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value)}
                      placeholder="e.g. abc-defg-hij or http://localhost:3000/calls/..."
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>

                  {joinError && (
                    <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
                      {joinError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={joining || !joinInput.trim()}
                    className="w-full cursor-pointer rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                  >
                    {joining ? "Validating Meeting..." : "Join Meeting"}
                  </button>
                </form>
              </section>
            </div>
          )}

          {authReady && user && recentMeetings.filter((m) => m.status === "active").length > 0 && (
            <section className="mt-8 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/60">
              <h2 className="text-base font-bold">Your Active Hosted Meetings</h2>
              <div className="mt-4 divide-y divide-zinc-200 dark:divide-zinc-800">
                {recentMeetings
                  .filter((m) => m.status === "active")
                  .slice(0, 5)
                  .map((m) => (
                    <div
                      key={m.meetingId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">
                            {m.title}
                          </p>
                          {m.isLocked && (
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                              Locked
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                          ID: <span className="font-mono">{m.meetingId}</span> •{" "}
                          {m.participantCount ?? 0}/{m.maxParticipants ?? getConfiguredMaxParticipants()}{" "}
                          active
                        </p>
                      </div>
                      <Link
                        href={`/calls/${m.meetingId}`}
                        className="rounded-xl bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                      >
                        Rejoin
                      </Link>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
