import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import cloudinary from "@/lib/cloudinary";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import type { ChannelDocument, VideoDocument } from "@/lib/models";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ videoId: string }>;
};

async function getOwnedVideo(request: Request, videoId: string) {
  const uid = await verifyUser(request);

  if (!uid) {
    return { error: "Unauthorized", status: 401 as const };
  }

  if (!ObjectId.isValid(videoId)) {
    return { error: "Invalid video ID", status: 400 as const };
  }

  const db = await getDatabase();

  const video = await db.collection<VideoDocument>("videos").findOne({
    _id: new ObjectId(videoId),
    ownerUid: uid,
  });

  if (!video) {
    return { error: "Video not found or access denied", status: 404 as const };
  }

  return { uid, db, video };
}

// GET: Retrieve a public video or its owner's private video.
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const { videoId } = await params;

    if (!ObjectId.isValid(videoId)) {
      return NextResponse.json(
        { error: "Invalid video ID" },
        { status: 400 }
      );
    }

    const db = await getDatabase();

    const video = await db.collection<VideoDocument>("videos").findOne({
      _id: new ObjectId(videoId),
    });

    if (!video) {
      return NextResponse.json(
        { error: "Video not found" },
        { status: 404 }
      );
    }

    if (video.visibility === "private") {
      const uid = await verifyUser(request);

      if (!uid || uid !== video.ownerUid) {
        return NextResponse.json(
          { error: "You do not have permission to view this video" },
          { status: 403 }
        );
      }
    }

    // Increment views for watching
    await db.collection<VideoDocument>("videos").updateOne(
      { _id: video._id },
      { $inc: { views: 1 } }
    );

    const channel = await db
      .collection<ChannelDocument>("channels")
      .findOne({ _id: new ObjectId(video.channelId) });

    const isLive = Boolean(video.isLive);
    let resolvedVideoUrl = "";
    let resolvedThumbnailUrl = "";

    if (isLive || video.storagePath === "live_stream") {
      resolvedVideoUrl = "live_stream";
      resolvedThumbnailUrl =
        channel?.bannerImagePath || channel?.profileImagePath
          ? cloudinary.url(channel.bannerImagePath || channel.profileImagePath!, {
              resource_type: "image",
              secure: true,
            })
          : "https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?auto=format&fit=crop&w=800&q=80";
    } else {
      const transformation = video.isShort
        ? [{ aspect_ratio: "9:16", crop: "fill" }]
        : undefined;

      resolvedVideoUrl = cloudinary.url(video.storagePath, {
        resource_type: "video",
        secure: true,
        transformation,
      });
      resolvedThumbnailUrl = video.thumbnailPath
        ? cloudinary.url(video.thumbnailPath, { resource_type: "image", secure: true })
        : cloudinary.url(video.storagePath, {
            resource_type: "video",
            format: "jpg",
            secure: true,
            transformation,
          });
    }

    return NextResponse.json({
      video: {
        videoId: video._id.toString(),
        title: video.title,
        description: video.description,
        category: video.category,
        channelId: video.channelId,
        channelName: channel?.channelName ?? "Unknown channel",
        channelSubscriberCount: channel?.subscriberCount ?? 0,
        channelProfileImage: channel?.profileImagePath ?? null,
        videoUrl: resolvedVideoUrl,
        thumbnailUrl: resolvedThumbnailUrl,
        durationSeconds: video.durationSeconds,
        fileSize: video.fileSize,
        mimeType: video.mimeType,
        views: video.views + 1,
        visibility: video.visibility,
        isLive,
        liveStatus: video.liveStatus || (isLive ? "live" : "ended"),
        isShort: Boolean(video.isShort),
        aspectRatio: video.aspectRatio || (video.isShort ? "9:16" : "16:9"),
        createdAt: video.createdAt,
      },
    });
  } catch (error) {
    console.error("Get video error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve video" },
      { status: 500 }
    );
  }
}

// PATCH: Update video details.
export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const { videoId } = await params;
    const result = await getOwnedVideo(request, videoId);

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    const body: unknown = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }

    const data = body as Record<string, unknown>;
    const update: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if ("title" in data) {
      if (
        typeof data.title !== "string" ||
        data.title.trim().length < 1 ||
        data.title.trim().length > 100
      ) {
        return NextResponse.json(
          { error: "Title must contain 1–100 characters" },
          { status: 400 }
        );
      }

      update.title = data.title.trim();
    }

    if ("description" in data) {
      if (
        typeof data.description !== "string" ||
        data.description.length > 5000
      ) {
        return NextResponse.json(
          { error: "Description must be 5000 characters or less" },
          { status: 400 }
        );
      }

      update.description = data.description.trim();
    }

    if ("category" in data) {
      if (
        typeof data.category !== "string" ||
        data.category.trim().length < 1 ||
        data.category.trim().length > 50
      ) {
        return NextResponse.json(
          { error: "Invalid category" },
          { status: 400 }
        );
      }

      update.category = data.category.trim();
    }

    if ("visibility" in data) {
      if (data.visibility !== "public" && data.visibility !== "private") {
        return NextResponse.json(
          { error: "Invalid visibility" },
          { status: 400 }
        );
      }

      update.visibility = data.visibility;
    }

    await result.db.collection<VideoDocument>("videos").updateOne(
      { _id: result.video._id, ownerUid: result.uid },
      { $set: update }
    );

    return NextResponse.json({
      message: "Video updated successfully",
      videoId,
    });
  } catch (error) {
    console.error("Update video error:", error);

    return NextResponse.json(
      { error: "Unable to update video" },
      { status: 500 }
    );
  }
}

// DELETE: Delete the owner's video from Cloudinary and MongoDB.
export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    const { videoId } = await params;
    const result = await getOwnedVideo(request, videoId);

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    const deletion = await cloudinary.uploader.destroy(
      result.video.storagePath,
      { resource_type: "video" }
    );

    if (deletion.result !== "ok" && deletion.result !== "not found") {
      return NextResponse.json(
        { error: "Unable to delete video from storage" },
        { status: 502 }
      );
    }

    await result.db.collection<VideoDocument>("videos").deleteOne({
      _id: result.video._id,
      ownerUid: result.uid,
    });

    await result.db.collection<ChannelDocument>("channels").updateOne(
      {
        _id: new ObjectId(result.video.channelId),
        ownerUid: result.uid,
      },
      {
        $inc: { videoCount: -1 },
        $set: { updatedAt: new Date() },
      }
    );

    return NextResponse.json({
      message: "Video deleted successfully",
      videoId,
    });
  } catch (error) {
    console.error("Delete video error:", error);

    return NextResponse.json(
      { error: "Unable to delete video" },
      { status: 500 }
    );
  }
}
