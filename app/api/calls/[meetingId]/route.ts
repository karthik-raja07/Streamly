import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import {
  canUserShareScreen,
  getConfiguredMaxParticipants,
  resolveMeetingRole,
  type CoHostPermissions,
} from "@/lib/call-permissions";
import {
  pruneStaleParticipants,
  serializeMeetingState,
} from "@/lib/call-server";
import type {
  MeetingParticipantInfo,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to access this meeting." },
      { status: 401 }
    );
  }

  const { meetingId: rawId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json(
      { error: "Invalid meeting ID format." },
      { status: 400 }
    );
  }

  try {
    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const meeting = await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json(
        { error: "Meeting not found. Please check the meeting ID or link." },
        { status: 404 }
      );
    }

    if (meeting.status !== "active") {
      return NextResponse.json(
        { error: "This meeting has ended and is no longer active." },
        { status: 410 }
      );
    }

    const activeParticipants = await pruneStaleParticipants(db, meeting);
    const removedUids = Array.isArray(meeting.removedUids)
      ? meeting.removedUids
      : [];

    if (removedUids.includes(user.uid) && user.uid !== meeting.hostUid) {
      return NextResponse.json(
        {
          error:
            "You were removed from this meeting by the host and cannot rejoin unless permitted.",
          code: "REMOVED_FROM_MEETING",
        },
        { status: 403 }
      );
    }

    const alreadyInRoom = activeParticipants.some((p) => p.uid === user.uid);
    const maxParticipants =
      typeof meeting.maxParticipants === "number" && meeting.maxParticipants >= 2
        ? meeting.maxParticipants
        : getConfiguredMaxParticipants();

    if (meeting.isLocked && user.uid !== meeting.hostUid && !alreadyInRoom) {
      return NextResponse.json(
        {
          error: "This meeting is locked by the host. New participants cannot join right now.",
          code: "MEETING_LOCKED",
        },
        { status: 423 }
      );
    }

    if (!alreadyInRoom && activeParticipants.length >= maxParticipants) {
      return NextResponse.json(
        {
          error: `This meeting is full (${maxParticipants}/${maxParticipants} participants).`,
          code: "MEETING_FULL",
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      meeting: serializeMeetingState(meeting, user.uid, activeParticipants),
    });
  } catch (error) {
    console.error("Failed to fetch meeting:", error);
    return NextResponse.json(
      { error: "Could not load meeting details." },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  const { meetingId: rawId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json(
      { error: "Invalid meeting ID format." },
      { status: 400 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const action = typeof body?.action === "string" ? body.action : "";

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const col = db.collection<VideoMeetingDocument>("videoMeetings");
    const meeting = await col.findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json(
        { error: "Meeting not found." },
        { status: 404 }
      );
    }

    const now = new Date();
    const displayName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Participant");

    if (action === "end") {
      if (meeting.hostUid !== user.uid) {
        return NextResponse.json(
          { error: "Only the meeting host can end this meeting for everyone." },
          { status: 403 }
        );
      }
      await col.updateOne(
        { meetingId },
        {
          $set: {
            status: "ended",
            endedAt: now,
            updatedAt: now,
            screenSharingUid: null,
            screenSharingName: null,
            isRecording: false,
            recordingStartedAt: null,
            recordingByUid: null,
            recordingByName: null,
            activeRecordingId: null,
            participants: [],
          },
        }
      );
      return NextResponse.json({ status: "ended" });
    }

    if (meeting.status !== "active") {
      return NextResponse.json(
        { error: "This meeting has already ended." },
        { status: 410 }
      );
    }

    if (action === "leave") {
      const leaveSet: Record<string, unknown> = { updatedAt: now };
      if (meeting.screenSharingUid === user.uid) {
        leaveSet.screenSharingUid = null;
        leaveSet.screenSharingName = null;
      }
      if (meeting.isRecording && meeting.recordingByUid === user.uid) {
        leaveSet.isRecording = false;
        leaveSet.recordingStartedAt = null;
        leaveSet.recordingByUid = null;
        leaveSet.recordingByName = null;
        leaveSet.activeRecordingId = null;
      }
      await col.updateOne(
        { meetingId },
        {
          $pull: { participants: { uid: user.uid } },
          $set: leaveSet,
        }
      );
      return NextResponse.json({ ok: true });
    }

    if (action === "heartbeat") {
      const removedUids = Array.isArray(meeting.removedUids)
        ? meeting.removedUids
        : [];
      if (removedUids.includes(user.uid) && user.uid !== meeting.hostUid) {
        return NextResponse.json(
          { error: "You were removed from this meeting.", code: "REMOVED_FROM_MEETING" },
          { status: 403 }
        );
      }

      await pruneStaleParticipants(db, meeting);
      const res = await col.updateOne(
        { meetingId, status: "active", "participants.uid": user.uid },
        {
          $set: {
            "participants.$.lastSeenAt": now,
            updatedAt: now,
          },
        }
      );
      if (res.matchedCount === 0) {
        return NextResponse.json(
          { error: "You are no longer an active participant in this meeting." },
          { status: 403 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "raise-hand" || action === "lower-hand") {
      const activeParticipants = await pruneStaleParticipants(db, meeting);
      const currentEntry = activeParticipants.find((p) => p.uid === user.uid);
      if (!currentEntry) {
        return NextResponse.json(
          { error: "Only active participants can change hand status." },
          { status: 403 }
        );
      }
      const raise = action === "raise-hand";
      const nextRaisedAt = raise
        ? currentEntry.handRaised && currentEntry.handRaisedAt
          ? currentEntry.handRaisedAt
          : now
        : null;

      await col.updateOne(
        { meetingId, status: "active", "participants.uid": user.uid },
        {
          $set: {
            "participants.$.handRaised": raise,
            "participants.$.handRaisedAt": nextRaisedAt,
            "participants.$.lastSeenAt": now,
            updatedAt: now,
          },
        }
      );
      const updated = await col.findOne({ meetingId });
      return NextResponse.json({
        ok: true,
        meeting: updated ? serializeMeetingState(updated, user.uid) : null,
      });
    }

    if (action === "start-screen-share") {
      const activeParticipants = await pruneStaleParticipants(db, meeting);
      const isMember = activeParticipants.some((p) => p.uid === user.uid);
      if (!isMember) {
        return NextResponse.json(
          { error: "Join the meeting before sharing your screen." },
          { status: 403 }
        );
      }

      const coHostUids = Array.isArray(meeting.coHostUids)
        ? meeting.coHostUids
        : [];
      const coHostPermissions = (meeting.coHostPermissions || {}) as Record<
        string,
        CoHostPermissions
      >;

      const allowed = canUserShareScreen({
        uid: user.uid,
        hostUid: meeting.hostUid,
        coHostUids,
        coHostPermissions,
        allowParticipantScreenShare: meeting.allowParticipantScreenShare,
      });

      if (!allowed) {
        return NextResponse.json(
          { error: "Screen sharing is currently disabled by the host." },
          { status: 403 }
        );
      }

      const shareRes = await col.updateOne(
        {
          meetingId,
          status: "active",
          "participants.uid": user.uid,
          $or: [
            { screenSharingUid: null },
            { screenSharingUid: { $exists: false } },
            { screenSharingUid: user.uid },
          ],
        },
        {
          $set: {
            screenSharingUid: user.uid,
            screenSharingName: displayName,
            "participants.$.isScreenSharing": true,
            "participants.$.lastSeenAt": now,
            updatedAt: now,
          },
        }
      );

      if (shareRes.matchedCount === 0) {
        const latest = await col.findOne({ meetingId });
        return NextResponse.json(
          {
            error: latest?.screenSharingName
              ? `${latest.screenSharingName} is already sharing their screen.`
              : "Another participant is already sharing their screen.",
          },
          { status: 409 }
        );
      }

      const updated = await col.findOne({ meetingId });
      return NextResponse.json({
        ok: true,
        meeting: updated ? serializeMeetingState(updated, user.uid) : null,
      });
    }

    if (action === "stop-screen-share") {
      const setPayload: Record<string, unknown> = {
        "participants.$.isScreenSharing": false,
        "participants.$.lastSeenAt": now,
        updatedAt: now,
      };
      if (meeting.screenSharingUid === user.uid) {
        setPayload.screenSharingUid = null;
        setPayload.screenSharingName = null;
      }

      await col.updateOne(
        { meetingId, "participants.uid": user.uid },
        { $set: setPayload }
      );
      const updated = await col.findOne({ meetingId });
      return NextResponse.json({
        ok: true,
        meeting: updated ? serializeMeetingState(updated, user.uid) : null,
      });
    }

    if (action === "join") {
      const activeParticipants = await pruneStaleParticipants(db, meeting);
      const removedUids = Array.isArray(meeting.removedUids)
        ? meeting.removedUids
        : [];
      if (removedUids.includes(user.uid) && user.uid !== meeting.hostUid) {
        return NextResponse.json(
          {
            error:
              "You were removed from this meeting by the host and cannot rejoin unless permitted.",
            code: "REMOVED_FROM_MEETING",
          },
          { status: 403 }
        );
      }

      const coHostUids = Array.isArray(meeting.coHostUids)
        ? meeting.coHostUids
        : [];
      const maxParticipants =
        typeof meeting.maxParticipants === "number" && meeting.maxParticipants >= 2
          ? meeting.maxParticipants
          : getConfiguredMaxParticipants();

      const role = resolveMeetingRole(user.uid, meeting.hostUid, coHostUids);
      const micEnabled = body?.micEnabled !== false;
      const cameraEnabled = body?.cameraEnabled !== false;

      const existingEntry = activeParticipants.find((p) => p.uid === user.uid);

      if (meeting.isLocked && user.uid !== meeting.hostUid && !existingEntry) {
        return NextResponse.json(
          {
            error: "This meeting is locked by the host. New participants cannot join right now.",
            code: "MEETING_LOCKED",
          },
          { status: 423 }
        );
      }

      if (existingEntry) {
        await col.updateOne(
          { meetingId, status: "active", "participants.uid": user.uid },
          {
            $addToSet: { joinedUids: user.uid },
            $set: {
              "participants.$.name": displayName,
              "participants.$.photoURL": user.picture || null,
              "participants.$.role": role,
              "participants.$.lastSeenAt": now,
              "participants.$.micEnabled": micEnabled,
              "participants.$.cameraEnabled": cameraEnabled,
              "participants.$.mutedByHost": false,
              "participants.$.isScreenSharing": false,
              updatedAt: now,
              ...(meeting.screenSharingUid === user.uid
                ? { screenSharingUid: null, screenSharingName: null }
                : {}),
            },
          }
        );
      } else {
        const participantEntry: MeetingParticipantInfo = {
          uid: user.uid,
          name: displayName,
          photoURL: user.picture || null,
          role,
          joinedAt: now,
          lastSeenAt: now,
          micEnabled,
          cameraEnabled,
          mutedByHost: false,
          isScreenSharing: false,
          handRaised: false,
          handRaisedAt: null,
        };

        const joinRes = await col.updateOne(
          {
            meetingId,
            status: "active",
            ...(user.uid !== meeting.hostUid
              ? { removedUids: { $ne: user.uid }, isLocked: { $ne: true } }
              : {}),
            "participants.uid": { $ne: user.uid },
            $expr: {
              $lt: [
                { $size: { $ifNull: ["$participants", []] } },
                maxParticipants,
              ],
            },
          },
          {
            $push: { participants: participantEntry },
            $addToSet: { joinedUids: user.uid },
            $set: { updatedAt: now },
          }
        );

        if (joinRes.matchedCount === 0) {
          const latest = await col.findOne({ meetingId });
          if (!latest || latest.status !== "active") {
            return NextResponse.json(
              { error: "This meeting has already ended." },
              { status: 410 }
            );
          }
          if (
            user.uid !== latest.hostUid &&
            Array.isArray(latest.removedUids) &&
            latest.removedUids.includes(user.uid)
          ) {
            return NextResponse.json(
              {
                error:
                  "You were removed from this meeting by the host and cannot rejoin unless permitted.",
                code: "REMOVED_FROM_MEETING",
              },
              { status: 403 }
            );
          }
          if (user.uid !== latest.hostUid && latest.isLocked) {
            return NextResponse.json(
              {
                error:
                  "This meeting is locked by the host. New participants cannot join right now.",
                code: "MEETING_LOCKED",
              },
              { status: 423 }
            );
          }
          if (
            Array.isArray(latest.participants) &&
            latest.participants.some((p) => p.uid === user.uid)
          ) {
            await col.updateOne(
              { meetingId, "participants.uid": user.uid },
              {
                $set: {
                  "participants.$.name": displayName,
                  "participants.$.photoURL": user.picture || null,
                  "participants.$.role": role,
                  "participants.$.lastSeenAt": now,
                  "participants.$.micEnabled": micEnabled,
                  "participants.$.cameraEnabled": cameraEnabled,
                  "participants.$.mutedByHost": false,
                  updatedAt: now,
                },
              }
            );
          } else {
            return NextResponse.json(
              {
                error: `This meeting is full (${maxParticipants}/${maxParticipants} participants).`,
                code: "MEETING_FULL",
              },
              { status: 409 }
            );
          }
        }
      }

      const updated = await col.findOne({ meetingId });
      if (!updated) {
        return NextResponse.json(
          { error: "Meeting not found." },
          { status: 404 }
        );
      }

      return NextResponse.json({
        meeting: serializeMeetingState(updated, user.uid),
      });
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  } catch (error) {
    console.error("Failed to update meeting:", error);
    return NextResponse.json(
      { error: "Could not update meeting state." },
      { status: 500 }
    );
  }
}
