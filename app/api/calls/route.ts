import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { normalizeMaxParticipants } from "@/lib/call-permissions";
import { checkCallActionRateLimit, pruneStaleParticipants } from "@/lib/call-server";
import type { VideoMeetingDocument } from "@/lib/models";

export const runtime = "nodejs";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function generateMeetingId(): string {
  const bytes = crypto.randomBytes(10);
  let chars = "";
  for (let i = 0; i < 10; i++) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${chars.slice(0, 3)}-${chars.slice(3, 7)}-${chars.slice(7, 10)}`;
}

export async function GET(request: Request) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to view your meetings." },
      { status: 401 }
    );
  }

  try {
    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const meetings = await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .find({ hostUid: user.uid })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    const activeLists = await Promise.all(
      meetings.map((m) => pruneStaleParticipants(db, m))
    );

    return NextResponse.json({
      meetings: meetings.map((m, idx) => ({
        meetingId: m.meetingId,
        title: m.title,
        hostUid: m.hostUid,
        hostName: m.hostName,
        status: m.status,
        isLocked: Boolean(m.isLocked),
        maxParticipants: m.maxParticipants || normalizeMaxParticipants(undefined),
        participantCount: activeLists[idx]?.length || 0,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("Failed to list meetings:", error);
    return NextResponse.json(
      { error: "Could not load your meetings." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to create a video meeting." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const rawTitle = typeof body?.title === "string" ? body.title.trim() : "";
    const title =
      rawTitle.length > 0
        ? rawTitle.slice(0, 80)
        : "Streamly Video Meeting";
    const maxParticipants = normalizeMaxParticipants(body?.maxParticipants);

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const rate = await checkCallActionRateLimit(db, user.uid, "create-meeting", 15, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Too many meetings created. Wait ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }
    const col = db.collection<VideoMeetingDocument>("videoMeetings");

    let meetingId = generateMeetingId();
    for (let attempt = 0; attempt < 5; attempt++) {
      const exists = await col.findOne({ meetingId });
      if (!exists) break;
      meetingId = generateMeetingId();
    }

    const hostName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Streamly Host");
    const now = new Date();

    const doc: VideoMeetingDocument = {
      meetingId,
      title,
      hostUid: user.uid,
      hostName,
      status: "active",
      isLocked: false,
      allowParticipantScreenShare: true,
      allowParticipantChat: true,
      screenSharingUid: null,
      screenSharingName: null,
      maxParticipants,
      coHostUids: [],
      coHostPermissions: {},
      removedUids: [],
      mutedUids: [],
      joinedUids: [user.uid],
      isRecording: false,
      recordingStartedAt: null,
      recordingByUid: null,
      recordingByName: null,
      activeRecordingId: null,
      participants: [],
      createdAt: now,
      updatedAt: now,
      endedAt: null,
    };

    await col.insertOne(doc);

    return NextResponse.json(
      {
        meeting: {
          meetingId,
          title,
          hostUid: user.uid,
          hostName,
          status: "active",
          isLocked: false,
          maxParticipants,
          createdAt: now.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Failed to create meeting:", error);
    return NextResponse.json(
      { error: "Could not create meeting." },
      { status: 500 }
    );
  }
}
