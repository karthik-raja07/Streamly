import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import crypto from "node:crypto";
import cloudinary from "@/lib/cloudinary";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import { canUserSendChat, type CoHostPermissions } from "@/lib/call-permissions";
import {
  checkCallActionRateLimit,
  pruneStaleParticipants,
  serializeChatMessage,
} from "@/lib/call-server";
import {
  getCallMaxFileSizeBytes,
  getCallMaxFileSizeMb,
  validateCallFileContent,
} from "@/lib/call-files";
import type {
  CallChatMessageDocument,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";

function uploadBufferToCloudinary(
  buffer: Buffer,
  options: {
    folder: string;
    publicId: string;
    resourceType: "image" | "raw";
  }
): Promise<{ secure_url: string; public_id: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder,
        public_id: options.publicId,
        resource_type: options.resourceType,
        overwrite: false,
      },
      (error, result) => {
        if (error || !result) {
          reject(error || new Error("Cloudinary upload failed"));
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
    const rate = await checkCallActionRateLimit(db, user.uid, "chat-upload", 12, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `File upload limit reached. Wait ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }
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
        { error: "You must join the meeting before sharing files." },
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
        { error: "Chat and file sharing are currently disabled by the host." },
        { status: 403 }
      );
    }

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: "Invalid multipart form data." },
        { status: 400 }
      );
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "No file provided for upload." },
        { status: 400 }
      );
    }

    if (fileEntry.size > getCallMaxFileSizeBytes()) {
      return NextResponse.json(
        {
          error: `File exceeds the ${getCallMaxFileSizeMb()} MB upload limit.`,
        },
        { status: 413 }
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const validation = validateCallFileContent(
      buffer,
      fileEntry.name,
      fileEntry.type
    );
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const publicId =
      validation.resourceType === "raw"
        ? `file_${crypto.randomUUID()}${validation.ext}`
        : `img_${crypto.randomUUID()}`;

    const uploaded = await uploadBufferToCloudinary(buffer, {
      folder: `streamly-calls/${meetingId}/${user.uid}`,
      publicId,
      resourceType: validation.resourceType,
    });

    const rawCaption = formData.get("caption");
    const caption =
      typeof rawCaption === "string" ? rawCaption.trim().slice(0, 500) : "";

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
      type: "file",
      text: caption,
      file: {
        fileName: validation.safeName,
        mimeType: validation.mimeType,
        sizeBytes: uploaded.bytes || buffer.length,
        url: uploaded.secure_url,
        publicId: uploaded.public_id,
        resourceType: validation.resourceType,
      },
      createdAt: now,
    };

    await db.collection<CallChatMessageDocument>("callMessages").insertOne(doc);

    return NextResponse.json(
      { message: serializeChatMessage(doc) },
      { status: 201 }
    );
  } catch (error) {
    console.error("Call file upload error:", error);
    return NextResponse.json(
      { error: "Failed to upload file." },
      { status: 500 }
    );
  }
}
