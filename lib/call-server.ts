import "server-only";

import type { Db } from "mongodb";
import {
  STALE_PARTICIPANT_TTL_MS,
  getConfiguredMaxParticipants,
  resolveMeetingRole,
  sanitizeCoHostPermissions,
  type CoHostPermissions,
} from "@/lib/call-permissions";
import type {
  CallChatMessageDocument,
  CallRecordingDocument,
  MeetingParticipantInfo,
  RateLimitDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export interface SerializedParticipant {
  uid: string;
  name: string;
  photoURL: string | null;
  role: "host" | "co-host" | "participant";
  micEnabled: boolean;
  cameraEnabled: boolean;
  isScreenSharing: boolean;
  handRaised: boolean;
  handRaisedAt: string | null;
  joinedAt: string;
  lastSeenAt: string;
}

export interface SerializedMeetingState {
  meetingId: string;
  title: string;
  hostUid: string;
  hostName: string;
  status: "active" | "ended";
  isLocked: boolean;
  allowParticipantScreenShare: boolean;
  allowParticipantChat: boolean;
  screenSharingUid: string | null;
  screenSharingName: string | null;
  maxParticipants: number;
  coHostUids: string[];
  coHostPermissions: Record<string, CoHostPermissions>;
  removedUids: string[];
  isRecording: boolean;
  recordingStartedAt: string | null;
  recordingByUid: string | null;
  recordingByName: string | null;
  activeRecordingId: string | null;
  participants: SerializedParticipant[];
  createdAt: string;
  updatedAt: string;
}

export interface SerializedCallRecording {
  id: string;
  meetingId: string;
  ownerUid: string;
  ownerName: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  status: "recording" | "completed" | "failed";
  downloadUrl: string | null;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
}

export interface SerializedCallChatMessage {
  id: string;
  meetingId: string;
  senderUid: string;
  senderName: string;
  senderPhoto: string | null;
  type: "text" | "file";
  text: string;
  file: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    downloadUrl: string;
  } | null;
  createdAt: string;
}

/**
 * Deduplicates participants by UID, removes entries whose `lastSeenAt`
 * exceeded `STALE_PARTICIPANT_TTL_MS`, and clears orphaned `screenSharingUid`.
 */
export async function pruneStaleParticipants(
  db: Db,
  meeting: VideoMeetingDocument
): Promise<MeetingParticipantInfo[]> {
  const rawList = Array.isArray(meeting.participants)
    ? meeting.participants
    : [];
  const cutoffMs = Date.now() - STALE_PARTICIPANT_TTL_MS;
  const deduped = new Map<string, MeetingParticipantInfo>();

  for (const p of rawList) {
    if (!p?.uid) continue;
    const seenMs = p.lastSeenAt ? new Date(p.lastSeenAt).getTime() : 0;
    if (seenMs < cutoffMs) continue;
    const prev = deduped.get(p.uid);
    if (!prev || new Date(prev.lastSeenAt).getTime() <= seenMs) {
      deduped.set(p.uid, p);
    }
  }

  const active = Array.from(deduped.values());
  const sharerStillActive =
    !meeting.screenSharingUid ||
    active.some((p) => p.uid === meeting.screenSharingUid);
  const recorderStillActive =
    !meeting.isRecording ||
    !meeting.recordingByUid ||
    active.some((p) => p.uid === meeting.recordingByUid);

  if (active.length !== rawList.length || !sharerStillActive || !recorderStillActive) {
    const updateSet: Record<string, unknown> = {
      participants: active,
      updatedAt: new Date(),
    };
    if (!sharerStillActive) {
      updateSet.screenSharingUid = null;
      updateSet.screenSharingName = null;
    }
    if (!recorderStillActive) {
      updateSet.isRecording = false;
      updateSet.recordingStartedAt = null;
      updateSet.recordingByUid = null;
      updateSet.recordingByName = null;
      updateSet.activeRecordingId = null;
    }
    await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .updateOne({ meetingId: meeting.meetingId }, { $set: updateSet });
  }

  return active;
}

export function serializeMeetingState(
  meeting: VideoMeetingDocument,
  viewerUid: string,
  activeParticipants?: MeetingParticipantInfo[]
): SerializedMeetingState {
  const coHostUids = Array.isArray(meeting.coHostUids)
    ? meeting.coHostUids
    : [];
  const rawCoHostPerms = meeting.coHostPermissions || {};
  const coHostPermissions: Record<string, CoHostPermissions> = {};
  for (const uid of coHostUids) {
    coHostPermissions[uid] = sanitizeCoHostPermissions(rawCoHostPerms[uid]);
  }

  const viewerRole = resolveMeetingRole(viewerUid, meeting.hostUid, coHostUids);
  const removedUids =
    viewerRole === "host" || viewerRole === "co-host"
      ? Array.isArray(meeting.removedUids)
        ? meeting.removedUids
        : []
      : [];

  const list = activeParticipants ?? meeting.participants ?? [];
  const activeSharer = list.find((p) => p.uid === meeting.screenSharingUid);

  const participants: SerializedParticipant[] = list.map((p) => {
    const role = resolveMeetingRole(p.uid, meeting.hostUid, coHostUids);
    return {
      uid: p.uid,
      name: p.name,
      photoURL: p.photoURL || null,
      role,
      micEnabled: p.micEnabled !== false,
      cameraEnabled: p.cameraEnabled !== false,
      isScreenSharing:
        Boolean(p.isScreenSharing) && meeting.screenSharingUid === p.uid,
      handRaised: Boolean(p.handRaised),
      handRaisedAt: p.handRaisedAt
        ? new Date(p.handRaisedAt).toISOString()
        : null,
      joinedAt: new Date(p.joinedAt).toISOString(),
      lastSeenAt: new Date(p.lastSeenAt).toISOString(),
    };
  });

  return {
    meetingId: meeting.meetingId,
    title: meeting.title,
    hostUid: meeting.hostUid,
    hostName: meeting.hostName,
    status: meeting.status,
    isLocked: Boolean(meeting.isLocked),
    allowParticipantScreenShare:
      meeting.allowParticipantScreenShare !== false,
    allowParticipantChat: meeting.allowParticipantChat !== false,
    screenSharingUid: activeSharer ? activeSharer.uid : null,
    screenSharingName: activeSharer ? activeSharer.name : null,
    maxParticipants:
      typeof meeting.maxParticipants === "number" && meeting.maxParticipants >= 2
        ? meeting.maxParticipants
        : getConfiguredMaxParticipants(),
    coHostUids,
    coHostPermissions,
    removedUids,
    isRecording: Boolean(meeting.isRecording),
    recordingStartedAt: meeting.recordingStartedAt
      ? new Date(meeting.recordingStartedAt).toISOString()
      : null,
    recordingByUid: meeting.recordingByUid || null,
    recordingByName: meeting.recordingByName || null,
    activeRecordingId: meeting.activeRecordingId || null,
    participants,
    createdAt: new Date(meeting.createdAt).toISOString(),
    updatedAt: new Date(meeting.updatedAt || meeting.createdAt).toISOString(),
  };
}

export function serializeChatMessage(
  doc: CallChatMessageDocument
): SerializedCallChatMessage {
  const id = doc._id ? String(doc._id) : "";
  return {
    id,
    meetingId: doc.meetingId,
    senderUid: doc.senderUid,
    senderName: doc.senderName,
    senderPhoto: doc.senderPhoto || null,
    type: doc.type,
    text: doc.text || "",
    file: doc.file
      ? {
          fileName: doc.file.fileName,
          mimeType: doc.file.mimeType,
          sizeBytes: doc.file.sizeBytes,
          downloadUrl: `/api/calls/${encodeURIComponent(
            doc.meetingId
          )}/files/${encodeURIComponent(id)}`,
        }
      : null,
    createdAt: new Date(doc.createdAt).toISOString(),
  };
}

export function serializeCallRecording(
  doc: CallRecordingDocument
): SerializedCallRecording {
  const id = doc._id ? String(doc._id) : "";
  return {
    id,
    meetingId: doc.meetingId,
    ownerUid: doc.ownerUid,
    ownerName: doc.ownerName,
    title: doc.title,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    durationSeconds: doc.durationSeconds,
    status: doc.status,
    downloadUrl:
      doc.status === "completed" && doc.url
        ? `/api/calls/${encodeURIComponent(
            doc.meetingId
          )}/recordings/${encodeURIComponent(id)}`
        : null,
    startedAt: new Date(doc.startedAt).toISOString(),
    endedAt: doc.endedAt ? new Date(doc.endedAt).toISOString() : null,
    createdAt: new Date(doc.createdAt).toISOString(),
  };
}

/**
 * Sliding-window rate limiter backed by the existing MongoDB `rateLimits` collection
 * for sensitive video-call actions (create meeting, moderation, uploads, recordings).
 */
export async function checkCallActionRateLimit(
  db: Db,
  userId: string,
  actionKey: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  const now = new Date();
  const nowMs = now.getTime();
  const action = `call:${actionKey}`;

  const collection = db.collection<RateLimitDocument>("rateLimits");
  const existing = await collection.findOne({ userId, action });
  const recent = (existing?.timestamps || [])
    .map((t) => new Date(t).getTime())
    .filter((t) => nowMs - t < windowMs);

  if (recent.length >= maxRequests) {
    const oldest = recent[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowMs - (nowMs - oldest)) / 1000)
    );
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(nowMs);
  await collection.updateOne(
    { userId, action },
    {
      $set: {
        timestamps: recent.map((ms) => new Date(ms)),
        updatedAt: now,
      },
      $setOnInsert: {
        userId,
        action,
        violationCount: 0,
        requiresCaptcha: false,
      },
    },
    { upsert: true }
  );

  return { allowed: true };
}
