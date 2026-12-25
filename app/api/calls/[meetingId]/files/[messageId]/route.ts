import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import { pruneStaleParticipants } from "@/lib/call-server";
import type {
  CallChatMessageDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ meetingId: string; messageId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { meetingId: rawId, messageId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId) || !ObjectId.isValid(messageId)) {
    return NextResponse.json(
      { error: "Invalid meeting or file ID." },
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
    if (meeting.status !== "active") {
      return NextResponse.json({ error: "Meeting has ended." }, { status: 410 });
    }

    if (
      user.uid !== meeting.hostUid &&
      Array.isArray(meeting.removedUids) &&
      meeting.removedUids.includes(user.uid)
    ) {
      return NextResponse.json(
        {
          error: "You were removed from this meeting and cannot download its files.",
          code: "REMOVED_FROM_MEETING",
        },
        { status: 403 }
      );
    }

    const activeParticipants = await pruneStaleParticipants(db, meeting);
    const isAuthorized =
      user.uid === meeting.hostUid ||
      activeParticipants.some((p) => p.uid === user.uid);
    if (!isAuthorized) {
      return NextResponse.json(
        { error: "Only active meeting participants can download shared files." },
        { status: 403 }
      );
    }

    const msg = await db
      .collection<CallChatMessageDocument>("callMessages")
      .findOne({ _id: new ObjectId(messageId), meetingId, type: "file" });

    if (!msg || !msg.file?.url) {
      return NextResponse.json({ error: "Shared file not found." }, { status: 404 });
    }

    const upstream = await fetch(msg.file.url);
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: "Unable to retrieve file from storage." },
        { status: 502 }
      );
    }

    const safeDownloadName = msg.file.fileName.replace(/"/g, "");
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": msg.file.mimeType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeDownloadName}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Call file download error:", error);
    return NextResponse.json(
      { error: "Failed to download file." },
      { status: 500 }
    );
  }
}
