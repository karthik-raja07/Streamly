import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import { canUserSendChat, type CoHostPermissions } from "@/lib/call-permissions";
import {
  pruneStaleParticipants,
  serializeChatMessage,
} from "@/lib/call-server";
import type {
  CallChatMessageDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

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
    if (meeting.status !== "active") {
      return NextResponse.json({ error: "Meeting has ended." }, { status: 410 });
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

    const activeParticipants = await pruneStaleParticipants(db, meeting);
    const isAuthorizedMember =
      user.uid === meeting.hostUid ||
      activeParticipants.some((p) => p.uid === user.uid);

    if (!isAuthorizedMember) {
      return NextResponse.json(
        { error: "Join the meeting to view chat messages." },
        { status: 403 }
      );
    }

    const messages = await db
      .collection<CallChatMessageDocument>("callMessages")
      .find({ meetingId })
      .sort({ createdAt: 1 })
      .limit(200)
      .toArray();

    return NextResponse.json({
      messages: messages.map(serializeChatMessage),
    });
  } catch (error) {
    console.error("Fetch call chat error:", error);
    return NextResponse.json(
      { error: "Failed to load chat messages." },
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
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const rawText = typeof body?.text === "string" ? body.text.trim() : "";
    if (!rawText) {
      return NextResponse.json(
        { error: "Message cannot be empty." },
        { status: 400 }
      );
    }
    const text = rawText.slice(0, 1000);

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
        { error: "You were removed from this meeting.", code: "REMOVED_FROM_MEETING" },
        { status: 403 }
      );
    }

    const activeParticipants = await pruneStaleParticipants(db, meeting);
    const isMember = activeParticipants.some((p) => p.uid === user.uid);
    if (!isMember) {
      return NextResponse.json(
        { error: "You must be an active participant to send messages." },
        { status: 403 }
      );
    }

    const canSend = canUserSendChat({
      uid: user.uid,
      hostUid: meeting.hostUid,
      coHostUids: meeting.coHostUids || [],
      coHostPermissions: (meeting.coHostPermissions || {}) as Record<
        string,
        CoHostPermissions
      >,
      allowParticipantChat: meeting.allowParticipantChat,
    });

    if (!canSend) {
      return NextResponse.json(
        { error: "Chat is currently disabled by the meeting host." },
        { status: 403 }
      );
    }

    const senderName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Participant");
    const now = new Date();

    const doc: CallChatMessageDocument = {
      _id: new ObjectId(),
      meetingId,
      senderUid: user.uid,
      senderName,
      senderPhoto: user.picture || null,
      type: "text",
      text,
      file: null,
      createdAt: now,
    };

    await db.collection<CallChatMessageDocument>("callMessages").insertOne(doc);

    return NextResponse.json(
      { message: serializeChatMessage(doc) },
      { status: 201 }
    );
  } catch (error) {
    console.error("Post call chat error:", error);
    return NextResponse.json(
      { error: "Failed to send message." },
      { status: 500 }
    );
  }
}
