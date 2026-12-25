"use client";

import React, { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header";
import ParticipantPanel from "@/components/calls/ParticipantPanel";
import ChatPanel from "@/components/calls/ChatPanel";
import DeviceAndRecordingPanel from "@/components/calls/DeviceAndRecordingPanel";
import { copyTextToClipboard, formatCallDuration } from "@/lib/calls";
import {
  canPerformModerationAction,
  canUserRecordMeeting,
  canUserSendChat,
  canUserShareScreen,
  type CoHostPermissions,
  type MeetingRole,
  type ModerationAction,
} from "@/lib/call-permissions";
import { clearCallRecoveryContext } from "@/lib/call-quality";
import { useVideoCall, type LiveMeetingState } from "@/lib/useVideoCall";

function VideoStreamTile({
  stream,
  label,
  photoURL = null,
  role = "participant",
  muted = false,
  mirrored = false,
  audioOutputId,
  micEnabled,
  cameraEnabled,
  isScreenSharing = false,
  handOrder,
  isSpeaking = false,
  isLocal = false,
  featured = false,
}: {
  stream: MediaStream | null;
  label: string;
  photoURL?: string | null;
  role?: MeetingRole;
  muted?: boolean;
  mirrored?: boolean;
  audioOutputId?: string;
  micEnabled: boolean;
  cameraEnabled: boolean;
  isScreenSharing?: boolean;
  handOrder?: number;
  isSpeaking?: boolean;
  isLocal?: boolean;
  featured?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream, cameraEnabled, isScreenSharing]);

  useEffect(() => {
    const el = videoRef.current as
      | (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (!el || muted || !audioOutputId || typeof el.setSinkId !== "function") {
      return;
    }
    void el.setSinkId(audioOutputId).catch(() => {});
  }, [audioOutputId, muted, stream]);

  const showVideoElement = Boolean(stream) && (cameraEnabled || isScreenSharing);

  return (
    <div
      className={`relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl border bg-zinc-950 shadow-xl transition-all ${
        featured ? "col-span-full" : ""
      } ${
        isScreenSharing
          ? "border-purple-500 ring-2 ring-purple-500/60"
          : isSpeaking
            ? "border-emerald-500 ring-2 ring-emerald-500/70"
            : "border-zinc-800"
      }`}
    >
      {stream && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={muted}
          className={`h-full w-full ${
            isScreenSharing ? "object-contain bg-black" : "object-cover"
          } ${mirrored && !isScreenSharing ? "-scale-x-100" : ""} ${
            showVideoElement ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        />
      )}

      {!showVideoElement && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-400">
          {photoURL ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoURL}
              alt={label}
              referrerPolicy="no-referrer"
              className="h-16 w-16 rounded-full object-cover ring-2 ring-zinc-700"
            />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-800 text-lg font-bold text-white">
              {label.slice(0, 2).toUpperCase()}
            </div>
          )}
          <span className="text-xs font-medium">
            {cameraEnabled ? "Connecting video..." : "Camera off"}
          </span>
        </div>
      )}

      {/* Top Badges: Role, Screen Share, Hand Raised, Speaking */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {role === "host" && (
            <span className="rounded-md bg-red-600/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur-sm">
              Host
            </span>
          )}
          {role === "co-host" && (
            <span className="rounded-md bg-blue-600/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur-sm">
              Co-host
            </span>
          )}
          {isScreenSharing && (
            <span className="rounded-md bg-purple-600/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur-sm">
              Sharing Screen
            </span>
          )}
          {handOrder !== undefined && (
            <span className="rounded-md bg-amber-500/95 px-2 py-0.5 text-[10px] font-bold text-black backdrop-blur-sm">
              ✋ Hand #{handOrder}
            </span>
          )}
        </div>

        {isSpeaking && (
          <span className="flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
            <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" />
            Speaking
          </span>
        )}
      </div>

      {/* Participant Label & Media Indicators */}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
        <span className="truncate rounded-lg bg-black/70 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">
          {label} {isLocal ? "(You)" : ""}
        </span>

        <div className="flex items-center gap-1.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs backdrop-blur-sm ${
              micEnabled
                ? "bg-black/65 text-white"
                : "bg-red-600/90 text-white"
            }`}
            title={micEnabled ? "Microphone on" : "Microphone muted"}
          >
            {micEnabled ? (
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
              </svg>
            ) : (
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <line x1="1" y1="1" x2="23" y2="23" />
                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
              </svg>
            )}
          </span>

          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs backdrop-blur-sm ${
              cameraEnabled
                ? "bg-black/65 text-white"
                : "bg-red-600/90 text-white"
            }`}
            title={cameraEnabled ? "Camera on" : "Camera off"}
          >
            {cameraEnabled ? (
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
            ) : (
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

function getGridClass(tileCount: number): string {
  if (tileCount <= 2) return "grid-cols-1 lg:grid-cols-2";
  if (tileCount <= 4) return "grid-cols-1 sm:grid-cols-2";
  if (tileCount <= 6) return "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3";
  return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
}

export default function MeetingRoomPage({
  params,
}: {
  params: Promise<{ meetingId: string }>;
}) {
  const { meetingId } = use(params);
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [initialMeeting, setInitialMeeting] = useState<LiveMeetingState | null>(
    null
  );
  const [meetingLoading, setMeetingLoading] = useState(true);
  const [meetingError, setMeetingError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeSidePanel, setActiveSidePanel] = useState<
    "none" | "participants" | "chat" | "settings"
  >("none");
  const [busyModeration, setBusyModeration] = useState<string | null>(null);
  const startedCallRef = useRef(false);

  const {
    localStream,
    micEnabled,
    cameraEnabled,
    isScreenSharing,
    handRaised,
    mediaError,
    permissionLoading,
    connectionStatus,
    reconnectAttempt,
    reconnectError,
    isOffline,
    remotePeers,
    meetingState,
    speakingUids,
    callDurationSeconds,
    callError,
    moderationNotice,
    chatMessages,
    unreadChatCount,
    audioInputs,
    videoInputs,
    audioOutputs,
    selectedAudioInputId,
    selectedVideoInputId,
    selectedAudioOutputId,
    supportsAudioOutputSelection,
    deviceError,
    networkStats,
    recordings,
    isLocalRecorderActive,
    recordingUploadProgress,
    recordingError,
    recordingConsentAccepted,
    requestLocalMedia,
    joinCall,
    leaveCall,
    retryConnection,
    toggleMic,
    toggleCamera,
    switchMicrophone,
    switchCamera,
    flipCamera,
    switchAudioOutput,
    refreshMediaDevices,
    startScreenShare,
    stopScreenShare,
    toggleRaiseHand,
    performModeration,
    sendChatMessage,
    uploadChatFile,
    setChatPanelOpenState,
    startRecording,
    stopRecording,
    acceptRecordingConsent,
  } = useVideoCall(meetingId);

  const activeMeeting = meetingState || initialMeeting;

  useEffect(() => {
    setChatPanelOpenState(activeSidePanel === "chat");
  }, [activeSidePanel, setChatPanelOpenState]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setMeetingLoading(false);
      return;
    }

    let active = true;
    async function loadMeeting() {
      setMeetingLoading(true);
      setMeetingError(null);
      try {
        const token = await user!.getIdToken();
        const res = await fetch(
          `/api/calls/${encodeURIComponent(meetingId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }
        );
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.meeting) {
          clearCallRecoveryContext();
          if (active) {
            setMeetingError(data?.error || "Invalid or unavailable meeting.");
          }
          return;
        }
        if (active) {
          setInitialMeeting(data.meeting);
        }
      } catch {
        if (active) {
          setMeetingError("Could not validate this meeting.");
        }
      } finally {
        if (active) setMeetingLoading(false);
      }
    }

    void loadMeeting();
    return () => {
      active = false;
    };
  }, [authReady, user, meetingId]);

  // Auto-start media & join once meeting is validated
  useEffect(() => {
    if (!initialMeeting || !user || startedCallRef.current) return;
    startedCallRef.current = true;
    void joinCall();
    return () => {
      startedCallRef.current = false;
    };
  }, [initialMeeting, user, joinCall]);

  async function handleCopyLink() {
    if (typeof window === "undefined") return;
    const ok = await copyTextToClipboard(
      `${window.location.origin}/calls/${meetingId}`
    );
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  async function handleLeave(endForAll = false) {
    await leaveCall(endForAll);
    router.push("/calls");
  }

  async function handleModerate(
    action: ModerationAction,
    targetUid?: string | null,
    permissions?: Partial<CoHostPermissions>,
    enabled?: boolean
  ) {
    setBusyModeration(`${action}:${targetUid || ""}`);
    try {
      await performModeration(action, targetUid, permissions, enabled);
    } finally {
      setBusyModeration(null);
    }
  }

  const localName =
    user?.displayName || (user?.email ? user.email.split("@")[0] : "You");
  const isHost = Boolean(
    user && activeMeeting && activeMeeting.hostUid === user.uid
  );
  const coHostUids = activeMeeting?.coHostUids || [];
  const coHostPermissions = activeMeeting?.coHostPermissions || {};
  const isLocked = Boolean(activeMeeting?.isLocked);
  const allowParticipantScreenShare =
    activeMeeting?.allowParticipantScreenShare !== false;
  const allowParticipantChat = activeMeeting?.allowParticipantChat !== false;
  const maxParticipants = activeMeeting?.maxParticipants || 6;

  const localRole: MeetingRole = isHost
    ? "host"
    : user && coHostUids.includes(user.uid)
      ? "co-host"
      : "participant";

  const canLockMeeting = Boolean(
    user &&
      activeMeeting &&
      canPerformModerationAction({
        actorUid: user.uid,
        hostUid: activeMeeting.hostUid,
        coHostUids,
        coHostPermissions,
        action: isLocked ? "unlock" : "lock",
      }).allowed
  );

  const canManageChat = Boolean(
    user &&
      activeMeeting &&
      canPerformModerationAction({
        actorUid: user.uid,
        hostUid: activeMeeting.hostUid,
        coHostUids,
        coHostPermissions,
        action: "toggle-chat",
      }).allowed
  );

  const canShareScreen = Boolean(
    user &&
      activeMeeting &&
      canUserShareScreen({
        uid: user.uid,
        hostUid: activeMeeting.hostUid,
        coHostUids,
        coHostPermissions,
        allowParticipantScreenShare,
      })
  );

  const canSendChat = Boolean(
    user &&
      activeMeeting &&
      canUserSendChat({
        uid: user.uid,
        hostUid: activeMeeting.hostUid,
        coHostUids,
        coHostPermissions,
        allowParticipantChat,
      })
  );

  const canRecordMeeting = Boolean(
    user &&
      activeMeeting &&
      canUserRecordMeeting({
        uid: user.uid,
        hostUid: activeMeeting.hostUid,
        coHostUids,
        coHostPermissions,
      })
  );

  const isMeetingRecording = Boolean(
    activeMeeting?.isRecording || isLocalRecorderActive
  );

  const participantsList = useMemo(() => {
    if (
      activeMeeting?.participants &&
      activeMeeting.participants.length > 0
    ) {
      return activeMeeting.participants;
    }
    if (user) {
      return [
        {
          uid: user.uid,
          name: localName,
          photoURL: user.photoURL || null,
          role: localRole,
          micEnabled,
          cameraEnabled,
          isScreenSharing,
          handRaised,
          handRaisedAt: handRaised ? new Date().toISOString() : null,
          joinedAt: new Date().toISOString(),
          lastSeenAt: new Date().toISOString(),
        },
      ];
    }
    return [];
  }, [
    activeMeeting?.participants,
    cameraEnabled,
    handRaised,
    isScreenSharing,
    localName,
    localRole,
    micEnabled,
    user,
  ]);

  // Reliable queue order for raised hands
  const handOrderMap = useMemo(() => {
    const raised = participantsList
      .filter((p) => p.handRaised)
      .slice()
      .sort((a, b) => {
        const ta = a.handRaisedAt ? new Date(a.handRaisedAt).getTime() : 0;
        const tb = b.handRaisedAt ? new Date(b.handRaisedAt).getTime() : 0;
        if (ta !== tb) return ta - tb;
        return a.uid.localeCompare(b.uid);
      });
    const map = new Map<string, number>();
    raised.forEach((p, idx) => map.set(p.uid, idx + 1));
    return map;
  }, [participantsList]);

  const raisedHandCount = handOrderMap.size;
  const activeScreenSharerUid =
    activeMeeting?.screenSharingUid ||
    (isScreenSharing && user ? user.uid : null) ||
    remotePeers.find((p) => p.isScreenSharing)?.uid ||
    null;
  const activeScreenSharerName =
    activeMeeting?.screenSharingName ||
    (isScreenSharing ? localName : null) ||
    remotePeers.find((p) => p.isScreenSharing)?.name ||
    null;

  const someoneElseSharing = Boolean(
    activeScreenSharerUid && user && activeScreenSharerUid !== user.uid
  );

  const totalTiles = remotePeers.length > 0 ? remotePeers.length + 1 : 2;

  const statusBadge =
    connectionStatus === "connected"
      ? { label: "Connected", cls: "bg-emerald-500/15 text-emerald-500" }
      : connectionStatus === "reconnecting"
        ? {
            label:
              reconnectAttempt > 0
                ? `Reconnecting (${reconnectAttempt}/5)...`
                : "Reconnecting...",
            cls: "bg-amber-500/15 text-amber-500",
          }
        : connectionStatus === "unstable"
          ? {
              label: "Connection unstable",
              cls: "bg-amber-500/15 text-amber-500",
            }
          : connectionStatus === "failed"
            ? { label: "Connection failed", cls: "bg-red-500/15 text-red-500" }
            : connectionStatus === "connecting"
              ? { label: "Connecting...", cls: "bg-amber-500/15 text-amber-500" }
              : connectionStatus === "removed"
                ? { label: "Removed", cls: "bg-red-500/15 text-red-500" }
                : connectionStatus === "ended"
                  ? { label: "Meeting Ended", cls: "bg-red-500/15 text-red-500" }
                  : { label: "Disconnected", cls: "bg-zinc-500/15 text-zinc-400" };

  const qualityBadge =
    networkStats.quality === "good"
      ? { label: "Good", cls: "bg-emerald-500/15 text-emerald-500" }
      : networkStats.quality === "average"
        ? { label: "Average", cls: "bg-amber-500/15 text-amber-500" }
        : networkStats.quality === "poor"
          ? { label: "Poor", cls: "bg-red-500/15 text-red-500" }
          : null;

  return (
    <div className="min-h-screen bg-white text-zinc-900 transition-colors dark:bg-[#0f0f0f] dark:text-zinc-100 flex flex-col">
      <Header
        search={search}
        setSearch={setSearch}
        onToggleSidebar={() => router.push("/calls")}
      />

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
        {!authReady || meetingLoading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
            Validating meeting...
          </div>
        ) : !user ? (
          <div className="mx-auto my-auto max-w-md rounded-2xl border border-zinc-200 p-8 text-center dark:border-zinc-800">
            <h1 className="text-lg font-bold">Sign in to join this call</h1>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
              Only authenticated Streamly users can join video meetings. Use Sign
              In in the header, then refresh or rejoin.
            </p>
            <Link
              href="/calls"
              className="mt-5 inline-block rounded-xl bg-zinc-900 px-5 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-900"
            >
              Back to Video Calls
            </Link>
          </div>
        ) : meetingError ||
          connectionStatus === "ended" ||
          connectionStatus === "removed" ? (
          <div className="mx-auto my-auto max-w-md rounded-2xl border border-red-500/30 bg-red-500/5 p-8 text-center">
            <h1 className="text-lg font-bold text-red-600 dark:text-red-400">
              {connectionStatus === "removed"
                ? "Removed from Meeting"
                : connectionStatus === "ended"
                  ? "Meeting Ended"
                  : "Meeting Unavailable"}
            </h1>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              {callError ||
                meetingError ||
                "The host ended this meeting or it is no longer active."}
            </p>
            <Link
              href="/calls"
              className="mt-5 inline-block rounded-xl bg-zinc-900 px-5 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-900"
            >
              Return to Meetings
            </Link>
          </div>
        ) : (
          <>
            {/* Top Call Info Bar */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-base font-bold sm:text-lg">
                    {activeMeeting?.title}
                  </h1>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}
                  >
                    {statusBadge.label}
                  </span>
                  {isLocked && (
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      Locked
                    </span>
                  )}
                  {isMeetingRecording && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-600/15 px-2.5 py-0.5 text-[11px] font-bold text-red-600 dark:text-red-400">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-600" />
                      REC
                    </span>
                  )}
                  {qualityBadge && (
                    <span
                      title={
                        networkStats.rttMs !== null
                          ? `RTT: ${networkStats.rttMs}ms • Loss: ${networkStats.packetLossPct ?? 0}%`
                          : "Network quality"
                      }
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${qualityBadge.cls}`}
                    >
                      Network: {qualityBadge.label}
                    </span>
                  )}
                  {raisedHandCount > 0 && (
                    <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      ✋ {raisedHandCount} hand{raisedHandCount === 1 ? "" : "s"} raised
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  ID:{" "}
                  <span className="font-mono font-semibold">{meetingId}</span>{" "}
                  • Host: {activeMeeting?.hostName} •{" "}
                  <span className="font-semibold text-zinc-700 dark:text-zinc-200">
                    {participantsList.length}/{maxParticipants} participants
                  </span>{" "}
                  • Duration:{" "}
                  <span className="font-mono font-semibold">
                    {formatCallDuration(callDurationSeconds)}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canRecordMeeting && (
                <button
                  type="button"
                  disabled={
                    !localStream ||
                    recordingUploadProgress !== null ||
                    (isMeetingRecording && !isLocalRecorderActive)
                  }
                  onClick={() =>
                    void (isLocalRecorderActive
                      ? stopRecording()
                      : startRecording())
                  }
                  className={`flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                    isLocalRecorderActive
                      ? "bg-red-600 text-white hover:bg-red-700"
                      : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isLocalRecorderActive ? "animate-pulse bg-white" : "bg-red-600"
                    }`}
                  />
                  <span>
                    {recordingUploadProgress !== null
                      ? `Saving ${recordingUploadProgress}%`
                      : isLocalRecorderActive
                        ? "Stop Rec"
                        : "Record"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setActiveSidePanel((prev) =>
                    prev === "settings" ? "none" : "settings"
                  )
                }
                className={`cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeSidePanel === "settings"
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                Devices ({audioInputs.length + videoInputs.length})
              </button>

              {canLockMeeting && (
                  <button
                    type="button"
                    disabled={Boolean(busyModeration)}
                    onClick={() =>
                      void handleModerate(isLocked ? "unlock" : "lock")
                    }
                    className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                      isLocked
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400"
                        : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                    }`}
                  >
                    {isLocked ? "Unlock Meeting" : "Lock Meeting"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setActiveSidePanel((prev) =>
                      prev === "participants" ? "none" : "participants"
                    )
                  }
                  className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    activeSidePanel === "participants"
                      ? "border-blue-500/40 bg-blue-600 text-white"
                      : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                  }`}
                >
                  Participants ({participantsList.length})
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setActiveSidePanel((prev) =>
                      prev === "chat" ? "none" : "chat"
                    )
                  }
                  className={`relative cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    activeSidePanel === "chat"
                      ? "border-blue-500/40 bg-blue-600 text-white"
                      : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                  }`}
                >
                  Chat
                  {unreadChatCount > 0 && activeSidePanel !== "chat" && (
                    <span className="ml-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                      {unreadChatCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setActiveSidePanel((prev) =>
                      prev === "settings" ? "none" : "settings"
                    )
                  }
                  className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    activeSidePanel === "settings"
                      ? "border-blue-500/40 bg-blue-600 text-white"
                      : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                  }`}
                >
                  Devices &amp; REC
                </button>

                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="cursor-pointer rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  {copied ? "Link Copied!" : "Copy Link"}
                </button>
              </div>
            </div>

            {/* Recording Consent Notification */}
            {isMeetingRecording && !recordingConsentAccepted && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300">
                <div>
                  <p className="font-bold">
                    {activeMeeting?.recordingByName || "The host"} started
                    recording this meeting.
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-90">
                    Recording captures media client-side and uploads to
                    Cloudinary for authorized participants (transport encrypted,
                    not E2EE). Stay to consent or leave the call.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={acceptRecordingConsent}
                    className="cursor-pointer rounded-lg bg-zinc-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                  >
                    Consent &amp; Continue
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLeave(false)}
                    className="cursor-pointer rounded-lg border border-red-500/40 px-3 py-1.5 text-[11px] font-semibold hover:bg-red-500/15"
                  >
                    Leave Meeting
                  </button>
                </div>
              </div>
            )}

            {/* Offline / Reconnection / Failure Banners */}
            {(isOffline ||
              connectionStatus === "reconnecting" ||
              connectionStatus === "unstable" ||
              connectionStatus === "failed") && (
              <div
                className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium ${
                  connectionStatus === "failed"
                    ? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                }`}
              >
                <span>
                  {isOffline
                    ? "Your browser appears offline. Streamly will automatically reconnect when network access returns."
                    : reconnectError ||
                      (connectionStatus === "unstable"
                        ? "Connection unstable — attempting ICE recovery..."
                        : `Reconnecting to meeting (attempt ${Math.max(1, reconnectAttempt)}/5)...`)}
                </span>
                <button
                  type="button"
                  onClick={() => void retryConnection()}
                  className="cursor-pointer rounded-lg bg-amber-600 px-3.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-700"
                >
                  Retry Connection
                </button>
              </div>
            )}

            {/* Screen Sharing Banner */}
            {activeScreenSharerUid && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-purple-500/40 bg-purple-500/10 px-4 py-2.5 text-xs font-semibold text-purple-700 dark:text-purple-300">
                <span>
                  {activeScreenSharerUid === user.uid
                    ? "You are currently sharing your screen with everyone in the meeting."
                    : `${activeScreenSharerName || "A participant"} is sharing their screen.`}
                </span>
                {activeScreenSharerUid === user.uid && (
                  <button
                    type="button"
                    onClick={() => void stopScreenShare(true)}
                    className="cursor-pointer rounded-lg bg-purple-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-purple-700"
                  >
                    Stop Sharing
                  </button>
                )}
              </div>
            )}

            {/* Moderation Notice */}
            {moderationNotice && (
              <div className="mb-4 rounded-2xl border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs font-medium text-blue-700 dark:text-blue-300">
                {moderationNotice}
              </div>
            )}

            {/* Permission / Call Errors */}
            {(mediaError || callError) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
                <span>{mediaError || callError}</span>
                {mediaError && !hasJoinedMediaCheck(localStream) && (
                  <button
                    type="button"
                    onClick={() =>
                      void requestLocalMedia().then((s) => s && joinCall())
                    }
                    disabled={permissionLoading}
                    className="cursor-pointer rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                  >
                    {permissionLoading ? "Requesting..." : "Retry Permissions"}
                  </button>
                )}
              </div>
            )}

            {/* Main Content: Responsive Video Grid + Side Panel (Participants / Chat) */}
            <div className="flex flex-1 flex-col gap-4 lg:flex-row">
              <div
                className={`grid flex-1 content-start gap-4 ${getGridClass(
                  totalTiles
                )}`}
              >
                <VideoStreamTile
                  stream={localStream}
                  label={localName}
                  photoURL={user.photoURL || null}
                  role={localRole}
                  muted
                  mirrored
                  micEnabled={micEnabled}
                  cameraEnabled={cameraEnabled}
                  isScreenSharing={isScreenSharing}
                  handOrder={handOrderMap.get(user.uid)}
                  isSpeaking={Boolean(speakingUids[user.uid])}
                  isLocal
                  featured={isScreenSharing && remotePeers.length > 0}
                />

                {remotePeers.length > 0 ? (
                  remotePeers.map((peer) => (
                    <VideoStreamTile
                      key={peer.uid}
                      stream={peer.stream}
                      label={peer.name}
                      photoURL={peer.photoURL}
                      role={peer.role}
                      audioOutputId={selectedAudioOutputId}
                      micEnabled={peer.micEnabled}
                      cameraEnabled={peer.cameraEnabled}
                      isScreenSharing={
                        peer.isScreenSharing ||
                        activeScreenSharerUid === peer.uid
                      }
                      handOrder={handOrderMap.get(peer.uid)}
                      isSpeaking={Boolean(speakingUids[peer.uid])}
                      featured={
                        (peer.isScreenSharing ||
                          activeScreenSharerUid === peer.uid) &&
                        remotePeers.length > 0
                      }
                    />
                  ))
                ) : (
                  <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 p-6 text-center dark:border-zinc-800 dark:bg-zinc-900/40">
                    <div className="mb-3 h-10 w-10 animate-pulse rounded-full bg-zinc-200 dark:bg-zinc-800" />
                    <p className="text-sm font-semibold">
                      Waiting for other participants to join...
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Share the meeting ID ({meetingId}) or click Copy Link
                      above.
                    </p>
                  </div>
                )}
              </div>

              {/* Desktop Side Panel */}
              {activeSidePanel !== "none" && (
                <div className="hidden w-80 shrink-0 lg:block xl:w-96">
                  {activeSidePanel === "participants" ? (
                    <ParticipantPanel
                      participants={participantsList}
                      currentUid={user.uid}
                      hostUid={activeMeeting?.hostUid || ""}
                      coHostUids={coHostUids}
                      coHostPermissions={coHostPermissions}
                      speakingUids={speakingUids}
                      maxParticipants={maxParticipants}
                      isLocked={isLocked}
                      allowParticipantScreenShare={allowParticipantScreenShare}
                      allowParticipantChat={allowParticipantChat}
                      removedUids={activeMeeting?.removedUids || []}
                      busyAction={busyModeration}
                      onModerate={handleModerate}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  ) : activeSidePanel === "chat" ? (
                    <ChatPanel
                      messages={chatMessages}
                      currentUid={user.uid}
                      canSendChat={canSendChat}
                      allowParticipantChat={allowParticipantChat}
                      canManageChat={canManageChat}
                      onToggleParticipantChat={(enabled) =>
                        handleModerate("toggle-chat", null, undefined, enabled)
                      }
                      onSendMessage={sendChatMessage}
                      onUploadFile={uploadChatFile}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  ) : (
                    <DeviceAndRecordingPanel
                      audioInputs={audioInputs}
                      videoInputs={videoInputs}
                      audioOutputs={audioOutputs}
                      selectedAudioInputId={selectedAudioInputId}
                      selectedVideoInputId={selectedVideoInputId}
                      selectedAudioOutputId={selectedAudioOutputId}
                      supportsAudioOutputSelection={supportsAudioOutputSelection}
                      deviceError={deviceError}
                      networkStats={networkStats}
                      canRecordMeeting={canRecordMeeting}
                      isMeetingRecording={isMeetingRecording}
                      isLocalRecorderActive={isLocalRecorderActive}
                      recordingByName={activeMeeting?.recordingByName || null}
                      recordingUploadProgress={recordingUploadProgress}
                      recordingError={recordingError}
                      recordings={recordings}
                      onSwitchMicrophone={switchMicrophone}
                      onSwitchCamera={switchCamera}
                      onFlipCamera={flipCamera}
                      onSwitchAudioOutput={switchAudioOutput}
                      onRefreshDevices={refreshMediaDevices}
                      onStartRecording={startRecording}
                      onStopRecording={stopRecording}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Mobile Side Panel Drawer */}
            {activeSidePanel !== "none" && (
              <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-xs lg:hidden">
                <div className="h-full w-full max-w-sm bg-white p-3 dark:bg-[#0f0f0f]">
                  {activeSidePanel === "participants" ? (
                    <ParticipantPanel
                      participants={participantsList}
                      currentUid={user.uid}
                      hostUid={activeMeeting?.hostUid || ""}
                      coHostUids={coHostUids}
                      coHostPermissions={coHostPermissions}
                      speakingUids={speakingUids}
                      maxParticipants={maxParticipants}
                      isLocked={isLocked}
                      allowParticipantScreenShare={allowParticipantScreenShare}
                      allowParticipantChat={allowParticipantChat}
                      removedUids={activeMeeting?.removedUids || []}
                      busyAction={busyModeration}
                      onModerate={handleModerate}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  ) : activeSidePanel === "chat" ? (
                    <ChatPanel
                      messages={chatMessages}
                      currentUid={user.uid}
                      canSendChat={canSendChat}
                      allowParticipantChat={allowParticipantChat}
                      canManageChat={canManageChat}
                      onToggleParticipantChat={(enabled) =>
                        handleModerate("toggle-chat", null, undefined, enabled)
                      }
                      onSendMessage={sendChatMessage}
                      onUploadFile={uploadChatFile}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  ) : (
                    <DeviceAndRecordingPanel
                      audioInputs={audioInputs}
                      videoInputs={videoInputs}
                      audioOutputs={audioOutputs}
                      selectedAudioInputId={selectedAudioInputId}
                      selectedVideoInputId={selectedVideoInputId}
                      selectedAudioOutputId={selectedAudioOutputId}
                      supportsAudioOutputSelection={supportsAudioOutputSelection}
                      deviceError={deviceError}
                      networkStats={networkStats}
                      canRecordMeeting={canRecordMeeting}
                      isMeetingRecording={isMeetingRecording}
                      isLocalRecorderActive={isLocalRecorderActive}
                      recordingByName={activeMeeting?.recordingByName || null}
                      recordingUploadProgress={recordingUploadProgress}
                      recordingError={recordingError}
                      recordings={recordings}
                      onSwitchMicrophone={switchMicrophone}
                      onSwitchCamera={switchCamera}
                      onFlipCamera={flipCamera}
                      onSwitchAudioOutput={switchAudioOutput}
                      onRefreshDevices={refreshMediaDevices}
                      onStartRecording={startRecording}
                      onStopRecording={stopRecording}
                      onClose={() => setActiveSidePanel("none")}
                    />
                  )}
                </div>
              </div>
            )}

            {/* Bottom Call Control Bar */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/70">
              <button
                type="button"
                onClick={toggleMic}
                disabled={!localStream}
                className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                  micEnabled
                    ? "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                    : "bg-red-600 text-white hover:bg-red-700"
                }`}
              >
                {micEnabled ? "Mute Mic" : "Unmute Mic"}
              </button>

              <button
                type="button"
                onClick={() => void toggleCamera()}
                disabled={!localStream}
                className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                  cameraEnabled
                    ? "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                    : "bg-red-600 text-white hover:bg-red-700"
                }`}
              >
                {cameraEnabled ? "Turn Camera Off" : "Turn Camera On"}
              </button>

              <button
                type="button"
                onClick={() =>
                  void (isScreenSharing
                    ? stopScreenShare(true)
                    : startScreenShare())
                }
                disabled={
                  !localStream ||
                  (!isScreenSharing && (!canShareScreen || someoneElseSharing))
                }
                title={
                  !canShareScreen
                    ? "Screen sharing is disabled by the host"
                    : someoneElseSharing
                      ? `${activeScreenSharerName || "Another participant"} is already sharing`
                      : isScreenSharing
                        ? "Stop sharing screen"
                        : "Share your screen"
                }
                className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  isScreenSharing
                    ? "bg-purple-600 text-white hover:bg-purple-700"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                {isScreenSharing ? "Stop Sharing" : "Share Screen"}
              </button>

              <button
                type="button"
                onClick={() => void toggleRaiseHand()}
                disabled={!localStream}
                className={`flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                  handRaised
                    ? "bg-amber-500 text-black hover:bg-amber-400"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                <span>✋</span>
                <span>{handRaised ? "Lower Hand" : "Raise Hand"}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveSidePanel((prev) =>
                    prev === "participants" ? "none" : "participants"
                  )
                }
                className={`cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeSidePanel === "participants"
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                Participants ({participantsList.length})
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveSidePanel((prev) =>
                    prev === "chat" ? "none" : "chat"
                  )
                }
                className={`relative cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeSidePanel === "chat"
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                Chat
                {unreadChatCount > 0 && activeSidePanel !== "chat" && (
                  <span className="ml-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {unreadChatCount}
                  </span>
                )}
              </button>

              {canRecordMeeting && (
                <button
                  type="button"
                  disabled={
                    !localStream ||
                    recordingUploadProgress !== null ||
                    (isMeetingRecording && !isLocalRecorderActive)
                  }
                  onClick={() =>
                    void (isLocalRecorderActive
                      ? stopRecording()
                      : startRecording())
                  }
                  className={`flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                    isLocalRecorderActive
                      ? "bg-red-600 text-white hover:bg-red-700"
                      : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isLocalRecorderActive ? "animate-pulse bg-white" : "bg-red-600"
                    }`}
                  />
                  <span>
                    {recordingUploadProgress !== null
                      ? `Saving ${recordingUploadProgress}%`
                      : isLocalRecorderActive
                        ? "Stop Rec"
                        : "Record"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setActiveSidePanel((prev) =>
                    prev === "settings" ? "none" : "settings"
                  )
                }
                className={`cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeSidePanel === "settings"
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                }`}
              >
                Devices ({audioInputs.length + videoInputs.length})
              </button>

              {canLockMeeting && (
                <button
                  type="button"
                  disabled={Boolean(busyModeration)}
                  onClick={() =>
                    void handleModerate(isLocked ? "unlock" : "lock")
                  }
                  className={`cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:opacity-50 ${
                    isLocked
                      ? "bg-amber-600 text-white hover:bg-amber-700"
                      : "bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
                  }`}
                >
                  {isLocked ? "Unlock Room" : "Lock Room"}
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleLeave(false)}
                className="cursor-pointer rounded-xl bg-red-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                Leave Meeting
              </button>

              {isHost && (
                <button
                  type="button"
                  onClick={() => void handleLeave(true)}
                  className="cursor-pointer rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs font-semibold text-red-600 transition hover:bg-red-500/20 dark:text-red-400"
                >
                  End for All
                </button>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function hasJoinedMediaCheck(stream: MediaStream | null): boolean {
  return Boolean(stream && stream.getTracks().some((t) => t.readyState === "live"));
}
