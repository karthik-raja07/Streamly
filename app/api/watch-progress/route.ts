import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import cloudinary from "@/lib/cloudinary";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import {
  MAX_WATCH_DELTA_PER_REQUEST,
  computeWatchProgressMetrics,
  shouldOfferResume,
  type ContinueWatchingItem,
  type WatchProgressRecord,
} from "@/lib/watch-progress";
import type { ChannelDocument, VideoDocument } from "@/lib/models";

export const runtime = "nodejs";

function parseVideoId(raw: unknown): number | string | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 100) return null;
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isSafeInteger(num) && num > 0) return num;
    }
    return trimmed;
  }
  return null;
}

function buildThumbnailUrl(v: VideoDocument): string {
  if (v.thumbnailPath) {
    return cloudinary.url(v.thumbnailPath, {
      resource_type: "image",
      secure: true,
    });
  }
  return cloudinary.url(v.storagePath, {
    resource_type: "video",
    format: "jpg",
    secure: true,
  });
}

function toWatchProgressRecord(
  doc: Record<string, unknown>
): WatchProgressRecord {
  const positionSeconds = Number(doc.positionSeconds || 0);
  const durationSeconds = Number(doc.durationSeconds || 0);
  const watchedSeconds = Number(doc.watchedSeconds || 0);
  const completed = Boolean(doc.completed);
  const metrics = computeWatchProgressMetrics({
    positionSeconds,
    durationSeconds,
    watchedSeconds,
    previouslyCompleted: completed,
  });

  return {
    videoId: String(doc.videoId),
    positionSeconds: metrics.positionSeconds,
    durationSeconds: metrics.durationSeconds,
    watchedSeconds: metrics.watchedSeconds,
    completed: metrics.completed,
    isShort: typeof doc.isShort === "boolean" ? doc.isShort : undefined,
    progressPercent: metrics.progressPercent,
    remainingSeconds: metrics.remainingSeconds,
    watchedAt:
      doc.watchedAt instanceof Date
        ? doc.watchedAt.toISOString()
        : String(doc.watchedAt || new Date().toISOString()),
  };
}

export async function GET(request: Request) {
  const userId = await verifyUser(request);
  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in first." },
      { status: 401 }
    );
  }

  try {
    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const { searchParams } = new URL(request.url);
    const rawVideoId = searchParams.get("videoId");

    if (rawVideoId) {
      const videoId = parseVideoId(rawVideoId);
      if (videoId === null) {
        return NextResponse.json(
          { error: "Invalid video ID." },
          { status: 400 }
        );
      }

      const doc = await db.collection("watchHistory").findOne({
        userId,
        videoId: { $in: [videoId, String(videoId)] },
      });

      return NextResponse.json({
        progress: doc ? toWatchProgressRecord(doc) : null,
      });
    }

    const historyDocs = await db
      .collection("watchHistory")
      .find({ userId })
      .sort({ watchedAt: -1 })
      .limit(50)
      .toArray();

    const records = historyDocs.map((d) => toWatchProgressRecord(d));
    const completedVideoIds = records
      .filter((r) => r.completed)
      .map((r) => r.videoId);

    const partialRecords = records.filter(
      (r) => shouldOfferResume(r) && !r.isShort
    );

    if (partialRecords.length === 0) {
      return NextResponse.json({
        items: [] as ContinueWatchingItem[],
        completedVideoIds,
      });
    }

    const objectIds = partialRecords
      .map((r) => (ObjectId.isValid(r.videoId) ? new ObjectId(r.videoId) : null))
      .filter((id): id is ObjectId => id !== null);

    const videos =
      objectIds.length > 0
        ? await db
            .collection<VideoDocument>("videos")
            .find({
              _id: { $in: objectIds },
              visibility: "public",
              isLive: { $ne: true },
              isShort: { $ne: true },
            })
            .toArray()
        : [];

    const channelIds = Array.from(
      new Set(videos.map((v) => String(v.channelId)))
    )
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const channels =
      channelIds.length > 0
        ? await db
            .collection<ChannelDocument>("channels")
            .find({ _id: { $in: channelIds } })
            .toArray()
        : [];

    const channelMap = new Map(
      channels.map((c) => [String(c._id), c.channelName])
    );
    const videoMap = new Map(videos.map((v) => [String(v._id), v]));

    const items: ContinueWatchingItem[] = [];
    for (const rec of partialRecords) {
      const videoDoc = videoMap.get(rec.videoId);
      if (!videoDoc) continue;
      const effectiveDuration =
        rec.durationSeconds > 0
          ? rec.durationSeconds
          : Number(videoDoc.durationSeconds || 0);
      const metrics = computeWatchProgressMetrics({
        positionSeconds: rec.positionSeconds,
        durationSeconds: effectiveDuration,
        watchedSeconds: rec.watchedSeconds,
        previouslyCompleted: rec.completed,
      });

      items.push({
        ...rec,
        durationSeconds: metrics.durationSeconds,
        progressPercent: metrics.progressPercent,
        remainingSeconds: metrics.remainingSeconds,
        title: videoDoc.title,
        channelName:
          channelMap.get(String(videoDoc.channelId)) || "Streamly Creator",
        channelId: String(videoDoc.channelId),
        thumbnailUrl: buildThumbnailUrl(videoDoc),
        views: Number(videoDoc.views || 0),
        category: videoDoc.category,
      });
    }

    return NextResponse.json({
      items,
      completedVideoIds,
    });
  } catch (error) {
    console.error("Failed to fetch watch progress:", error);
    return NextResponse.json(
      { error: "Could not load watch progress." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const userId = await verifyUser(request);
  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in first." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const videoId = parseVideoId(body.videoId);
    if (videoId === null) {
      return NextResponse.json(
        { error: "Invalid video ID." },
        { status: 400 }
      );
    }

    const rawPos = Number(body.positionSeconds ?? 0);
    const rawDur = Number(body.durationSeconds ?? 0);
    const rawDelta = Number(body.watchedDeltaSeconds ?? 0);
    const reset = Boolean(body.reset);
    const isShort = Boolean(body.isShort);

    if (!Number.isFinite(rawPos) || rawPos < 0) {
      return NextResponse.json(
        { error: "Invalid playback position." },
        { status: 400 }
      );
    }

    await ensureDatabaseIndexes();
    const db = await getDatabase();

    let serverDuration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
    let videoDoc: VideoDocument | null = null;

    if (typeof videoId === "string" && ObjectId.isValid(videoId)) {
      videoDoc = await db
        .collection<VideoDocument>("videos")
        .findOne({ _id: new ObjectId(videoId) });
      if (!videoDoc) {
        return NextResponse.json(
          { error: "Video not found." },
          { status: 404 }
        );
      }
      if (
        videoDoc.visibility === "private" &&
        videoDoc.ownerUid !== userId
      ) {
        return NextResponse.json(
          { error: "Forbidden." },
          { status: 403 }
        );
      }
      if (
        typeof videoDoc.durationSeconds === "number" &&
        videoDoc.durationSeconds > 0 &&
        serverDuration <= 0
      ) {
        serverDuration = videoDoc.durationSeconds;
      }
    }

    const existing = await db.collection("watchHistory").findOne({
      userId,
      videoId: { $in: [videoId, String(videoId)] },
    });

    const safeDelta =
      Number.isFinite(rawDelta) && rawDelta > 0
        ? Math.min(rawDelta, MAX_WATCH_DELTA_PER_REQUEST)
        : 0;

    const effectiveDuration =
      serverDuration > 0
        ? serverDuration
        : Number(existing?.durationSeconds || 0);

    const metrics = computeWatchProgressMetrics({
      positionSeconds: rawPos,
      durationSeconds: effectiveDuration,
      watchedSeconds: reset ? 0 : Number(existing?.watchedSeconds || 0) + safeDelta,
      previouslyCompleted: Boolean(existing?.completed),
      reset,
    });

    const now = new Date();
    const canonicalVideoId = String(videoId);

    await db.collection("watchHistory").updateOne(
      { userId, videoId: { $in: [videoId, canonicalVideoId] } },
      {
        $set: {
          userId,
          videoId: canonicalVideoId,
          positionSeconds: metrics.positionSeconds,
          durationSeconds: metrics.durationSeconds,
          watchedSeconds: metrics.watchedSeconds,
          completed: metrics.completed,
          isShort: isShort || Boolean(videoDoc?.isShort),
          watchedAt: now,
        },
      },
      { upsert: true }
    );

    return NextResponse.json({
      progress: {
        videoId: canonicalVideoId,
        ...metrics,
        isShort: isShort || Boolean(videoDoc?.isShort),
        watchedAt: now.toISOString(),
      } satisfies WatchProgressRecord,
    });
  } catch (error) {
    console.error("Failed to save watch progress:", error);
    return NextResponse.json(
      { error: "Could not save watch progress." },
      { status: 500 }
    );
  }
}
