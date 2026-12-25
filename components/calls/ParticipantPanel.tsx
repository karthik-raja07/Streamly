"use client";

import React, { useMemo, useState } from "react";
import {
  DEFAULT_COHOST_PERMISSIONS,
  canPerformModerationAction,
  getEffectivePermissions,
  resolveMeetingRole,
  type CoHostPermissions,
  type ModerationAction,
} from "@/lib/call-permissions";
import type { MeetingParticipantState } from "@/lib/useVideoCall";

interface ParticipantPanelProps {
  participants: MeetingParticipantState[];
  currentUid: string;
  hostUid: string;
  coHostUids: string[];
  coHostPermissions: Record<string, CoHostPermissions>;
  speakingUids: Record<string, boolean>;
  maxParticipants: number;
  isLocked: boolean;
  allowParticipantScreenShare: boolean;
  allowParticipantChat: boolean;
  removedUids: string[];
  busyAction: string | null;
  onModerate: (
    action: ModerationAction,
    targetUid?: string | null,
    permissions?: Partial<CoHostPermissions>,
    enabled?: boolean
  ) => Promise<void>;
  onClose?: () => void;
}

export default function ParticipantPanel({
  participants,
  currentUid,
  hostUid,
  coHostUids,
  coHostPermissions,
  speakingUids,
  maxParticipants,
  isLocked,
  allowParticipantScreenShare,
  allowParticipantChat,
  removedUids,
  busyAction,
  onModerate,
  onClose,
}: ParticipantPanelProps) {
  const [confirmRemoveTarget, setConfirmRemoveTarget] =
    useState<MeetingParticipantState | null>(null);
  const [editingCoHostUid, setEditingCoHostUid] = useState<string | null>(null);
  const [draftPerms, setDraftPerms] = useState<CoHostPermissions>({
    ...DEFAULT_COHOST_PERMISSIONS,
  });

  const viewerRole = resolveMeetingRole(currentUid, hostUid, coHostUids);
  const viewerPerms = getEffectivePermissions(
    currentUid,
    hostUid,
    coHostUids,
    coHostPermissions
  );

  // Compute deterministic raise-hand queue order by handRaisedAt timestamp ascending
  const handOrderMap = useMemo(() => {
    const raised = participants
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
  }, [participants]);

  const canLock = canPerformModerationAction({
    actorUid: currentUid,
    hostUid,
    coHostUids,
    coHostPermissions,
    action: isLocked ? "unlock" : "lock",
  }).allowed;

  const canManageScreenShareSetting = canPerformModerationAction({
    actorUid: currentUid,
    hostUid,
    coHostUids,
    coHostPermissions,
    action: "toggle-screen-share",
  }).allowed;

  const canManageChatSetting = canPerformModerationAction({
    actorUid: currentUid,
    hostUid,
    coHostUids,
    coHostPermissions,
    action: "toggle-chat",
  }).allowed;

  const canAdmitRemoved = canPerformModerationAction({
    actorUid: currentUid,
    hostUid,
    coHostUids,
    coHostPermissions,
    action: "permit-rejoin",
    targetUid: removedUids[0] || "placeholder",
  }).allowed;

  function openCoHostEditor(participant: MeetingParticipantState) {
    const existing = coHostPermissions[participant.uid];
    setDraftPerms(
      existing ? { ...existing } : { ...DEFAULT_COHOST_PERMISSIONS }
    );
    setEditingCoHostUid((prev) =>
      prev === participant.uid ? null : participant.uid
    );
  }

  return (
    <aside
      aria-label="Meeting participants"
      className="flex h-full max-h-[75vh] w-full flex-col rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/80 lg:max-h-[calc(100vh-14rem)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div>
          <h2 className="text-sm font-bold">
            Participants ({participants.length}/{maxParticipants})
          </h2>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Your role:{" "}
            <span className="font-semibold capitalize text-zinc-700 dark:text-zinc-200">
              {viewerRole}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canLock && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void onModerate(isLocked ? "unlock" : "lock")}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                isLocked
                  ? "bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 dark:text-amber-400"
                  : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              }`}
            >
              {isLocked ? "Unlock" : "Lock"}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close participant panel"
              className="cursor-pointer rounded-lg p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Host / Moderator Meeting-Wide Permission Controls */}
      {(canManageScreenShareSetting || canManageChatSetting) && (
        <div className="space-y-1.5 border-b border-zinc-200 bg-zinc-50/70 px-4 py-2.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-950/40">
          <p className="font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Meeting Permissions
          </p>
          {canManageScreenShareSetting && (
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span>Allow participants to share screen</span>
              <input
                type="checkbox"
                checked={allowParticipantScreenShare}
                disabled={Boolean(busyAction)}
                onChange={(e) =>
                  void onModerate(
                    "toggle-screen-share",
                    null,
                    undefined,
                    e.target.checked
                  )
                }
              />
            </label>
          )}
          {canManageChatSetting && (
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span>Allow participants to chat &amp; share files</span>
              <input
                type="checkbox"
                checked={allowParticipantChat}
                disabled={Boolean(busyAction)}
                onChange={(e) =>
                  void onModerate(
                    "toggle-chat",
                    null,
                    undefined,
                    e.target.checked
                  )
                }
              />
            </label>
          )}
        </div>
      )}

      {/* Participant List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {participants.map((p) => {
          const isSelf = p.uid === currentUid;
          const isSpeaking = Boolean(speakingUids[p.uid]);
          const handRank = handOrderMap.get(p.uid);

          const canMute =
            !isSelf &&
            p.micEnabled &&
            canPerformModerationAction({
              actorUid: currentUid,
              hostUid,
              coHostUids,
              coHostPermissions,
              action: "mute",
              targetUid: p.uid,
            }).allowed;

          const canLowerHand =
            !isSelf &&
            p.handRaised &&
            canPerformModerationAction({
              actorUid: currentUid,
              hostUid,
              coHostUids,
              coHostPermissions,
              action: "lower-hand",
              targetUid: p.uid,
            }).allowed;

          const canRemove =
            !isSelf &&
            canPerformModerationAction({
              actorUid: currentUid,
              hostUid,
              coHostUids,
              coHostPermissions,
              action: "remove",
              targetUid: p.uid,
            }).allowed;

          const canManageCoHost =
            !isSelf && viewerPerms.canManageCoHosts && p.uid !== hostUid;

          return (
            <div
              key={p.uid}
              className={`rounded-xl border p-2.5 transition ${
                isSpeaking
                  ? "border-emerald-500/60 bg-emerald-500/5"
                  : "border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/50"
              }`}
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="relative shrink-0">
                    {p.photoURL ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.photoURL}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className={`h-9 w-9 rounded-full object-cover ${
                          isSpeaking ? "ring-2 ring-emerald-500" : ""
                        }`}
                      />
                    ) : (
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-xs font-bold text-white ${
                          isSpeaking ? "ring-2 ring-emerald-500" : ""
                        }`}
                      >
                        {p.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    {isSpeaking && (
                      <span
                        title="Speaking"
                        className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-zinc-900"
                      />
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold">
                        {p.name} {isSelf ? "(You)" : ""}
                      </span>
                      {p.role === "host" && (
                        <span className="rounded bg-red-600/15 px-1.5 py-0.5 text-[10px] font-bold text-red-600 dark:text-red-400">
                          Host
                        </span>
                      )}
                      {p.role === "co-host" && (
                        <span className="rounded bg-blue-600/15 px-1.5 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                          Co-host
                        </span>
                      )}
                      {p.isScreenSharing && (
                        <span className="rounded bg-purple-600/15 px-1.5 py-0.5 text-[10px] font-bold text-purple-600 dark:text-purple-400">
                          Presenting
                        </span>
                      )}
                      {handRank !== undefined && (
                        <span
                          title={`Hand raised (#${handRank} in queue)`}
                          className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300"
                        >
                          ✋ #{handRank}
                        </span>
                      )}
                    </div>

                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span
                        className={
                          p.micEnabled
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-zinc-400"
                        }
                      >
                        {p.micEnabled ? "Mic on" : "Muted"}
                      </span>
                      <span>•</span>
                      <span>{p.cameraEnabled ? "Cam on" : "Cam off"}</span>
                      {isSpeaking && (
                        <>
                          <span>•</span>
                          <span className="font-semibold text-emerald-500">
                            Speaking
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Live Media Icons */}
                <div className="flex shrink-0 items-center gap-1">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full ${
                      p.micEnabled
                        ? "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                    title={p.micEnabled ? "Microphone on" : "Microphone muted"}
                  >
                    {p.micEnabled ? (
                      <svg
                        className="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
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
                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
                      </svg>
                    )}
                  </span>

                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full ${
                      p.cameraEnabled
                        ? "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                    title={p.cameraEnabled ? "Camera on" : "Camera off"}
                  >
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
                  </span>
                </div>
              </div>

              {/* Host / Co-host Moderation Actions */}
              {(canMute || canLowerHand || canRemove || canManageCoHost) && (
                <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-zinc-200/80 pt-2 dark:border-zinc-800">
                  {canMute && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void onModerate("mute", p.uid)}
                      className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                    >
                      Mute
                    </button>
                  )}

                  {canLowerHand && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void onModerate("lower-hand", p.uid)}
                      className="cursor-pointer rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                    >
                      Lower Hand
                    </button>
                  )}

                  {canManageCoHost && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => openCoHostEditor(p)}
                        className="cursor-pointer rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-[11px] font-semibold text-blue-600 transition hover:bg-blue-500/20 disabled:opacity-50 dark:text-blue-400"
                      >
                        {p.role === "co-host"
                          ? "Co-host Perms"
                          : "Make Co-host"}
                      </button>
                      {p.role === "co-host" && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            void onModerate("revoke-cohost", p.uid)
                          }
                          className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          Revoke Co-host
                        </button>
                      )}
                    </>
                  )}

                  {canRemove && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => setConfirmRemoveTarget(p)}
                      className="cursor-pointer rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-600 transition hover:bg-red-500/20 disabled:opacity-50 dark:text-red-400"
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}

              {/* Co-host Permission Assignment Box (Original Host Only) */}
              {canManageCoHost && editingCoHostUid === p.uid && (
                <div className="mt-2 rounded-lg border border-blue-500/30 bg-blue-500/5 p-2.5 text-[11px]">
                  <p className="mb-1.5 font-semibold text-blue-700 dark:text-blue-300">
                    Co-host Permissions for {p.name}
                  </p>
                  <div className="space-y-1">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canMuteParticipants}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canMuteParticipants: e.target.checked,
                          }))
                        }
                      />
                      <span>Mute participants</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canLowerHands}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canLowerHands: e.target.checked,
                          }))
                        }
                      />
                      <span>Lower raised hands</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canShareScreen}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canShareScreen: e.target.checked,
                          }))
                        }
                      />
                      <span>Allow screen sharing</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canManageChat}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canManageChat: e.target.checked,
                          }))
                        }
                      />
                      <span>Manage chat permissions</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canRemoveParticipants}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canRemoveParticipants: e.target.checked,
                          }))
                        }
                      />
                      <span>Remove participants</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPerms.canLockMeeting}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canLockMeeting: e.target.checked,
                          }))
                        }
                      />
                      <span>Lock / unlock meeting</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(draftPerms.canRecordMeeting)}
                        onChange={(e) =>
                          setDraftPerms((prev) => ({
                            ...prev,
                            canRecordMeeting: e.target.checked,
                          }))
                        }
                      />
                      <span>Record meeting</span>
                    </label>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={async () => {
                        await onModerate("assign-cohost", p.uid, draftPerms);
                        setEditingCoHostUid(null);
                      }}
                      className="cursor-pointer rounded-md bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-700"
                    >
                      Save Co-host
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCoHostUid(null)}
                      className="cursor-pointer rounded-md px-2 py-1 text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Blocked / Removed Users Section for Moderators */}
        {removedUids.length > 0 && canAdmitRemoved && (
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Removed Users ({removedUids.length})
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              Blocked from rejoining unless explicitly permitted.
            </p>
            <div className="mt-2 space-y-1.5">
              {removedUids.map((uid) => (
                <div
                  key={uid}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white/70 px-2.5 py-1.5 text-xs dark:bg-zinc-900/80"
                >
                  <span className="truncate font-mono text-[11px]">{uid}</span>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void onModerate("permit-rejoin", uid)}
                    className="cursor-pointer rounded-md bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                  >
                    Allow Rejoin
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Dialog for Participant Removal */}
      {confirmRemoveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="text-base font-bold">Remove participant?</h3>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              Remove{" "}
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                {confirmRemoveTarget.name}
              </span>{" "}
              from this meeting? They will be disconnected immediately and
              blocked from rejoining unless allowed again.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveTarget(null)}
                className="cursor-pointer rounded-xl border border-zinc-300 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={async () => {
                  const target = confirmRemoveTarget;
                  setConfirmRemoveTarget(null);
                  await onModerate("remove", target.uid);
                }}
                className="cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Remove Participant
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
