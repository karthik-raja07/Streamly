import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import {
  canPerformModerationAction,
  canUserShareScreen,
  sanitizeCoHostPermissions,
  type CoHostPermissions,
  type ModerationAction,
} from "@/lib/call-permissions";
import {
  checkCallActionRateLimit,
  pruneStaleParticipants,
  serializeMeetingState,
} from "@/lib/call-server";
import type { CallSignalDocument, VideoMeetingDocument } from "@/lib/models";

export const runtime = "nodejs";

const VALID_MODERATION_ACTIONS: ModerationAction[] = [
  "mute",
  "remove",
  "permit-rejoin",
  "lock",
  "unlock",
  "lower-hand",
  "toggle-screen-share",
  "toggle-chat",
  "start-recording",
  "stop-recording",
  "assign-cohost",
  "revoke-cohost",
];

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { meetingId: rawId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Invalid meeting ID." }, { status: 400 });
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const action = body.action as ModerationAction;
    if (!VALID_MODERATION_ACTIONS.includes(action)) {
      return NextResponse.json(
        { error: "Invalid moderation action." },
        { status: 400 }
      );
    }

    const targetUid =
      typeof body.targetUid === "string" && body.targetUid.trim()
        ? body.targetUid.trim()
        : null;

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const rate = await checkCallActionRateLimit(
      db,
      user.uid,
      "moderate",
      40,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Too many moderation requests. Wait ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }
    const meetingsCol = db.collection<VideoMeetingDocument>("videoMeetings");
    const signalsCol = db.collection<CallSignalDocument>("callSignals");

    const meeting = await meetingsCol.findOne({ meetingId });
    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
    }
    if (meeting.status !== "active") {
      return NextResponse.json({ error: "Meeting has ended." }, { status: 410 });
    }

    const activeParticipants = await pruneStaleParticipants(db, meeting);

    const actorIsParticipant = activeParticipants.some(
      (p) => p.uid === user.uid
    );
    if (user.uid !== meeting.hostUid && !actorIsParticipant) {
      return NextResponse.json(
        { error: "Only active meeting members can issue moderation requests." },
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

    const authCheck = canPerformModerationAction({
      actorUid: user.uid,
      hostUid: meeting.hostUid,
      coHostUids,
      coHostPermissions,
      action,
      targetUid,
    });

    if (!authCheck.allowed) {
      return NextResponse.json(
        { error: authCheck.reason || "Forbidden." },
        { status: 403 }
      );
    }

    if (
      targetUid &&
      action !== "permit-rejoin" &&
      !activeParticipants.some((p) => p.uid === targetUid)
    ) {
      return NextResponse.json(
        { error: "Target participant is not currently in this meeting." },
        { status: 404 }
      );
    }

    const actorName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Host");
    const now = new Date();

    if (action === "lock" || action === "unlock") {
      const isLocked = action === "lock";
      await meetingsCol.updateOne(
        { meetingId },
        { $set: { isLocked, updatedAt: now } }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: { action, isLocked, byUid: user.uid, byName: actorName },
        createdAt: now,
      });
    } else if (action === "toggle-screen-share") {
      const allowParticipantScreenShare = Boolean(body.enabled);
      const sharerUid = meeting.screenSharingUid;
      let stopSharerUid: string | null = null;

      if (sharerUid) {
        const sharerStillAllowed = canUserShareScreen({
          uid: sharerUid,
          hostUid: meeting.hostUid,
          coHostUids,
          coHostPermissions,
          allowParticipantScreenShare,
        });
        if (!sharerStillAllowed) {
          stopSharerUid = sharerUid;
        }
      }

      await meetingsCol.updateOne(
        { meetingId },
        {
          $set: {
            allowParticipantScreenShare,
            updatedAt: now,
            ...(stopSharerUid
              ? { screenSharingUid: null, screenSharingName: null }
              : {}),
          },
        }
      );

      if (stopSharerUid) {
        await meetingsCol.updateOne(
          { meetingId, "participants.uid": stopSharerUid },
          { $set: { "participants.$.isScreenSharing": false } }
        );
        await signalsCol.insertOne({
          meetingId,
          fromUid: user.uid,
          fromName: actorName,
          toUid: stopSharerUid,
          type: "moderation",
          payload: {
            action: "stop-screen-share",
            targetUid: stopSharerUid,
            byUid: user.uid,
            byName: actorName,
          },
          createdAt: now,
        });
      }

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "toggle-screen-share",
          enabled: allowParticipantScreenShare,
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "toggle-chat") {
      const allowParticipantChat = Boolean(body.enabled);
      await meetingsCol.updateOne(
        { meetingId },
        { $set: { allowParticipantChat, updatedAt: now } }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "toggle-chat",
          enabled: allowParticipantChat,
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "mute" && targetUid) {
      // Temporary one-time remote mute command (never locks the participant out of unmuting)
      await meetingsCol.updateOne(
        { meetingId, "participants.uid": targetUid },
        {
          $set: {
            "participants.$.micEnabled": false,
            "participants.$.mutedByHost": false,
            updatedAt: now,
          },
        }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: targetUid,
        type: "moderation",
        payload: {
          action: "mute",
          targetUid,
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "lower-hand" && targetUid) {
      await meetingsCol.updateOne(
        { meetingId, "participants.uid": targetUid },
        {
          $set: {
            "participants.$.handRaised": false,
            "participants.$.handRaisedAt": null,
            updatedAt: now,
          },
        }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: targetUid,
        type: "moderation",
        payload: {
          action: "lower-hand",
          targetUid,
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "remove" && targetUid) {
      const targetParticipant = activeParticipants.find(
        (p) => p.uid === targetUid
      );
      await meetingsCol.updateOne(
        { meetingId },
        {
          $addToSet: { removedUids: targetUid },
          $pull: {
            participants: { uid: targetUid },
            coHostUids: targetUid,
          },
          $unset: { [`coHostPermissions.${targetUid}`]: "" },
          $set: {
            updatedAt: now,
            ...(meeting.screenSharingUid === targetUid
              ? { screenSharingUid: null, screenSharingName: null }
              : {}),
          },
        }
      );

      await signalsCol.insertMany([
        {
          meetingId,
          fromUid: user.uid,
          fromName: actorName,
          toUid: targetUid,
          type: "moderation",
          payload: {
            action: "remove",
            targetUid,
            byUid: user.uid,
            byName: actorName,
          },
          createdAt: now,
        },
        {
          meetingId,
          fromUid: targetUid,
          fromName: targetParticipant?.name || "Participant",
          toUid: null,
          type: "leave",
          payload: { removedByHost: true },
          createdAt: now,
        },
      ]);
    } else if (action === "permit-rejoin" && targetUid) {
      await meetingsCol.updateOne(
        { meetingId },
        {
          $pull: { removedUids: targetUid },
          $set: { updatedAt: now },
        }
      );
    } else if (action === "assign-cohost" && targetUid) {
      const permissions = sanitizeCoHostPermissions(
        body.permissions as Partial<CoHostPermissions> | undefined
      );
      await meetingsCol.updateOne(
        { meetingId },
        {
          $addToSet: { coHostUids: targetUid },
          $set: {
            [`coHostPermissions.${targetUid}`]: permissions,
            updatedAt: now,
          },
        }
      );
      await meetingsCol.updateOne(
        { meetingId, "participants.uid": targetUid },
        {
          $set: {
            "participants.$.role": "co-host",
            updatedAt: now,
          },
        }
      );

      if (
        !permissions.canShareScreen &&
        meeting.screenSharingUid === targetUid
      ) {
        await meetingsCol.updateOne(
          { meetingId },
          {
            $set: {
              screenSharingUid: null,
              screenSharingName: null,
              "participants.$[p].isScreenSharing": false,
            },
          },
          { arrayFilters: [{ "p.uid": targetUid }] }
        );
        await signalsCol.insertOne({
          meetingId,
          fromUid: user.uid,
          fromName: actorName,
          toUid: targetUid,
          type: "moderation",
          payload: {
            action: "stop-screen-share",
            targetUid,
            byUid: user.uid,
            byName: actorName,
          },
          createdAt: now,
        });
      }

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "assign-cohost",
          targetUid,
          role: "co-host",
          permissions,
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "revoke-cohost" && targetUid) {
      await meetingsCol.updateOne(
        { meetingId },
        {
          $pull: { coHostUids: targetUid },
          $unset: { [`coHostPermissions.${targetUid}`]: "" },
          $set: { updatedAt: now },
        }
      );
      await meetingsCol.updateOne(
        { meetingId, "participants.uid": targetUid },
        {
          $set: {
            "participants.$.role": "participant",
            updatedAt: now,
          },
        }
      );

      if (
        meeting.allowParticipantScreenShare === false &&
        meeting.screenSharingUid === targetUid
      ) {
        await meetingsCol.updateOne(
          { meetingId },
          {
            $set: {
              screenSharingUid: null,
              screenSharingName: null,
            },
          }
        );
        await meetingsCol.updateOne(
          { meetingId, "participants.uid": targetUid },
          { $set: { "participants.$.isScreenSharing": false } }
        );
        await signalsCol.insertOne({
          meetingId,
          fromUid: user.uid,
          fromName: actorName,
          toUid: targetUid,
          type: "moderation",
          payload: {
            action: "stop-screen-share",
            targetUid,
            byUid: user.uid,
            byName: actorName,
          },
          createdAt: now,
        });
      }

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "revoke-cohost",
          targetUid,
          role: "participant",
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "start-recording") {
      if (meeting.isRecording && meeting.recordingByUid !== user.uid) {
        return NextResponse.json(
          {
            error: meeting.recordingByName
              ? `${meeting.recordingByName} is already recording this meeting.`
              : "A recording is already active in this meeting.",
          },
          { status: 409 }
        );
      }

      const activeRecordingId = crypto.randomUUID();
      await meetingsCol.updateOne(
        { meetingId },
        {
          $set: {
            isRecording: true,
            recordingStartedAt: now,
            recordingByUid: user.uid,
            recordingByName: actorName,
            activeRecordingId,
            updatedAt: now,
          },
        }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "start-recording",
          activeRecordingId,
          startedAt: now.toISOString(),
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    } else if (action === "stop-recording") {
      if (
        meeting.isRecording &&
        meeting.recordingByUid &&
        meeting.recordingByUid !== user.uid &&
        user.uid !== meeting.hostUid
      ) {
        return NextResponse.json(
          {
            error: "Only the recording owner or the original host can stop this recording.",
          },
          { status: 403 }
        );
      }

      await meetingsCol.updateOne(
        { meetingId },
        {
          $set: {
            isRecording: false,
            recordingStartedAt: null,
            recordingByUid: null,
            recordingByName: null,
            activeRecordingId: null,
            updatedAt: now,
          },
        }
      );

      await signalsCol.insertOne({
        meetingId,
        fromUid: user.uid,
        fromName: actorName,
        toUid: null,
        type: "moderation",
        payload: {
          action: "stop-recording",
          byUid: user.uid,
          byName: actorName,
        },
        createdAt: now,
      });
    }

    const updated = await meetingsCol.findOne({ meetingId });
    return NextResponse.json({
      ok: true,
      meeting: updated ? serializeMeetingState(updated, user.uid) : null,
    });
  } catch (error) {
    console.error("Moderation error:", error);
    return NextResponse.json(
      { error: "Failed to execute moderation action." },
      { status: 500 }
    );
  }
}
