import { NextResponse } from "next/server";
import crypto from "node:crypto";
import cloudinary from "@/lib/cloudinary";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import {
  canUserAccessMeetingResources,
  canUserRecordMeeting,
  type CoHostPermissions,
} from "@/lib/call-permissions";
import {
  checkCallActionRateLimit,
  pruneStaleParticipants,
  serializeCallRecording,
} from "@/lib/call-server";
import {
  getCallMaxRecordingSizeMb,
  validateCallRecordingContent,
} from "@/lib/call-files";
import type {
  CallRecordingDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

function uploadRecordingToCloudinary(
  buffer: Buffer,
  options: {
    folder: string;
    publicId: string;
  }
): Promise<{ secure_url: string; public_id: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder,
        public_id: options.publicId,
        resource_type: "video",
        overwrite: false,
      },
      (error, result) => {
        if (error || !result) {
          reject(error || new Error("Cloudinary recording upload failed"));
          return;
        }
        resolve({
          secure_url: result.secure_url,
          public_id: result.public_id,
          bytes: result.bytes,
        });
      }
    );
    stream.end(buffer);
  });
}

export async function GET(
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
    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const meeting = await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
    }

    const activeParticipants =
      meeting.status === "active"
        ? await pruneStaleParticipants(db, meeting)
        : meeting.participants || [];

    const authorized = canUserAccessMeetingResources({
      uid: user.uid,
      hostUid: meeting.hostUid,
      coHostUids: meeting.coHostUids || [],
      removedUids: meeting.removedUids || [],
      joinedUids: meeting.joinedUids || [],
      activeParticipantUids: activeParticipants.map((p) => p.uid),
    });

    if (!authorized) {
      return NextResponse.json(
        {
          error: "Only authorized meeting participants can view recordings.",
          code: "FORBIDDEN_RECORDING_ACCESS",
        },
        { status: 403 }
      );
    }

    const docs = await db
      .collection<CallRecordingDocument>("callRecordings")
      .find({ meetingId, status: "completed" })
      .sort({ createdAt: -1 })
      .limit(20)
      .toArray();

    return NextResponse.json({
      recordings: docs.map(serializeCallRecording),
      maxRecordingSizeMb: getCallMaxRecordingSizeMb(),
    });
  } catch (error) {
    console.error("Failed to fetch recordings:", error);
    return NextResponse.json(
      { error: "Could not load meeting recordings." },
      { status: 500 }
    );
  }
}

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
    await ensureDatabaseIndexes();
    const db = await getDatabase();

    const rate = await checkCallActionRateLimit(
      db,
      user.uid,
      "recording-upload",
      10,
      5 * 60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Recording upload limit reached. Try again in ${rate.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const meeting = await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
    }

    const justEndedWindow =
      meeting.status === "ended" &&
      meeting.endedAt &&
      Date.now() - new Date(meeting.endedAt).getTime() <= 120_000;

    if (meeting.status !== "active" && !justEndedWindow) {
      return NextResponse.json(
        { error: "Cannot save recordings for an expired ended meeting." },
        { status: 410 }
      );
    }

    if (
      user.uid !== meeting.hostUid &&
      Array.isArray(meeting.removedUids) &&
      meeting.removedUids.includes(user.uid)
    ) {
      return NextResponse.json(
        { error: "You were removed from this meeting.", code: "REMOVED_FROM_MEETING" },
        { status: 403 }
      );
    }

    const coHostPermissions = (meeting.coHostPermissions || {}) as Record<
      string,
      CoHostPermissions
    >;
    const allowedToRecord = canUserRecordMeeting({
      uid: user.uid,
      hostUid: meeting.hostUid,
      coHostUids: meeting.coHostUids || [],
      coHostPermissions,
    });

    if (!allowedToRecord) {
      return NextResponse.json(
        {
          error: "Only the meeting host or an authorized co-host can save recordings.",
        },
        { status: 403 }
      );
    }

    if (meeting.status === "active") {
      const activeParticipants = await pruneStaleParticipants(db, meeting);
      const isMember =
        user.uid === meeting.hostUid ||
        activeParticipants.some((p) => p.uid === user.uid);
      if (!isMember) {
        return NextResponse.json(
          { error: "You must be active in the meeting to upload a recording." },
          { status: 403 }
        );
      }
    }

    const formData = await request.formData();
    const file = formData.get("recording");
    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { error: "Missing recording file." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const validation = validateCallRecordingContent(buffer, file.type);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const rawDuration = Number(formData.get("durationSeconds") || 0);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.round(rawDuration)
        : 0;
    const rawStartedAt = formData.get("startedAt");
    const startedAt =
      typeof rawStartedAt === "string" && !Number.isNaN(Date.parse(rawStartedAt))
        ? new Date(rawStartedAt)
        : new Date(Date.now() - durationSeconds * 1000);
    const endedAt = new Date();
    const ownerName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Meeting Host");
    const rawTitle = formData.get("title");
    const title =
      typeof rawTitle === "string" && rawTitle.trim()
        ? rawTitle.trim().slice(0, 120)
        : `${meeting.title} - Recording`;

    const publicId = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
    const uploaded = await uploadRecordingToCloudinary(buffer, {
      folder: `streamly/call-recordings/${meetingId}`,
      publicId,
    });

    const recordingDoc: CallRecordingDocument = {
      meetingId,
      ownerUid: user.uid,
      ownerName,
      title,
      mimeType: validation.mimeType,
      sizeBytes: uploaded.bytes || buffer.length,
      durationSeconds,
      url: uploaded.secure_url,
      publicId: uploaded.public_id,
      status: "completed",
      startedAt,
      endedAt,
      createdAt: endedAt,
    };

    const insertRes = await db
      .collection<CallRecordingDocument>("callRecordings")
      .insertOne(recordingDoc);
    recordingDoc._id = insertRes.insertedId;

    if (
      meeting.isRecording &&
      (meeting.recordingByUid === user.uid || user.uid === meeting.hostUid)
    ) {
      await db.collection<VideoMeetingDocument>("videoMeetings").updateOne(
        { meetingId },
        {
          $set: {
            isRecording: false,
            recordingStartedAt: null,
            recordingByUid: null,
            recordingByName: null,
            activeRecordingId: null,
            updatedAt: endedAt,
          },
        }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        recording: serializeCallRecording(recordingDoc),
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Failed to upload recording:", error);
    return NextResponse.json(
      { error: "Failed to upload meeting recording." },
      { status: 500 }
    );
  }
}
