import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import type { ChannelDocument, VideoDocument } from "@/lib/models";

export const runtime = "nodejs";

// POST /api/live/stream — Start a live stream session
export async function POST(request: Request) {
  try {
    const uid = await verifyUser(request);
    if (!uid) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { title = "My Live Stream", description = "Live broadcast", category = "Live" } = body;

    await ensureDatabaseIndexes();
    const db = await getDatabase();

    const channel = await db
      .collection<ChannelDocument>("channels")
      .findOne({ ownerUid: uid });

    if (!channel) {
      return NextResponse.json(
        { error: "Please create a channel before starting a live stream." },
        { status: 403 }
      );
    }

    const now = new Date();

    // Clean up any previously orphaned active streams for this creator
    await db.collection<VideoDocument>("videos").updateMany(
      { ownerUid: uid, isLive: true },
      { $set: { isLive: false, liveStatus: "ended", updatedAt: now } }
    );

    const streamDoc: VideoDocument = {
      _id: new ObjectId(),
      ownerUid: uid,
      channelId: channel._id.toString(),
      title: String(title).trim().slice(0, 100) || `${channel.channelName} Live Stream`,
      description: String(description).trim().slice(0, 5000),
      category: typeof category === "string" && category.trim() ? category.trim() : "Live",
      storagePath: "live_stream",
      thumbnailPath: channel.bannerImagePath || channel.profileImagePath || null,
      durationSeconds: null,
      fileSize: 0,
      mimeType: "video/webm",
      visibility: "public",
      views: 1,
      isLive: true,
      liveStatus: "live",
      createdAt: now,
      updatedAt: now,
    };

    await db.collection<VideoDocument>("videos").insertOne(streamDoc);

    await db.collection<ChannelDocument>("channels").updateOne(
      { _id: channel._id },
      { $inc: { videoCount: 1 }, $set: { updatedAt: now } }
    );

    return NextResponse.json({
      message: "Live stream started successfully!",
      streamId: streamDoc._id.toString(),
      title: streamDoc.title,
      channelName: channel.channelName,
      isLive: true,
    });
  } catch (error) {
    console.error("Start live stream error:", error);
    return NextResponse.json(
      { error: "Could not start live stream." },
      { status: 500 }
    );
  }
}

// PATCH /api/live/stream — End an active live stream
export async function PATCH(request: Request) {
  try {
    const uid = await verifyUser(request);
    if (!uid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { streamId } = (body || {}) as { streamId?: string };

    const db = await getDatabase();
    const now = new Date();

    if (streamId && ObjectId.isValid(streamId)) {
      await db.collection<VideoDocument>("videos").updateOne(
        { _id: new ObjectId(streamId), ownerUid: uid },
        {
          $set: {
            isLive: false,
            liveStatus: "ended",
            updatedAt: now,
          },
        }
      );
    }

    // Always ensure all active live streams for this user are safely stopped
    await db.collection<VideoDocument>("videos").updateMany(
      { ownerUid: uid, isLive: true },
      {
        $set: {
          isLive: false,
          liveStatus: "ended",
          updatedAt: now,
        },
      }
    );

    return NextResponse.json({
      message: "Live stream ended successfully.",
      streamId: streamId || null,
      isLive: false,
    });
  } catch (error) {
    console.error("End live stream error:", error);
    return NextResponse.json(
      { error: "Could not end live stream." },
      { status: 500 }
    );
  }
}

// GET /api/live/stream — Check if creator has an active live stream
export async function GET(request: Request) {
  try {
    const uid = await verifyUser(request);
    if (!uid) {
      return NextResponse.json({ activeStream: null });
    }

    const db = await getDatabase();
    const activeStream = await db.collection<VideoDocument>("videos").findOne({
      ownerUid: uid,
      isLive: true,
    });

    if (!activeStream) {
      return NextResponse.json({ activeStream: null });
    }

    return NextResponse.json({
      activeStream: {
        streamId: activeStream._id.toString(),
        title: activeStream.title,
        description: activeStream.description,
        category: activeStream.category,
        createdAt: activeStream.createdAt,
        isLive: true,
      },
    });
  } catch {
    return NextResponse.json({ activeStream: null });
  }
}

