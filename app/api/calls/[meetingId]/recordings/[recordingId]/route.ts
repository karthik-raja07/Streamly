import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import { canUserAccessMeetingResources } from "@/lib/call-permissions";
import { pruneStaleParticipants } from "@/lib/call-server";
import type {
  CallRecordingDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ meetingId: string; recordingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { meetingId: rawId, recordingId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId) || !ObjectId.isValid(recordingId)) {
    return NextResponse.json(
      { error: "Invalid meeting or recording ID." },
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
          error: "You do not have permission to download this recording.",
          code: "FORBIDDEN_RECORDING_ACCESS",
        },
        { status: 403 }
      );
    }

    const recording = await db
      .collection<CallRecordingDocument>("callRecordings")
      .findOne({ _id: new ObjectId(recordingId), meetingId });

    if (!recording || !recording.url || recording.status !== "completed") {
      return NextResponse.json(
        { error: "Recording not found or still processing." },
        { status: 404 }
      );
    }

    const upstream = await fetch(recording.url);
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: "Unable to retrieve recording from storage." },
        { status: 502 }
      );
    }

    const ext = recording.mimeType === "video/mp4" ? "mp4" : "webm";
    const safeTitle = (recording.title || `streamly-${meetingId}`)
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .slice(0, 64);

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": recording.mimeType || "video/webm",
        "Content-Disposition": `attachment; filename="${safeTitle}.${ext}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Call recording download error:", error);
    return NextResponse.json(
      { error: "Failed to download recording." },
      { status: 500 }
    );
  }
}
