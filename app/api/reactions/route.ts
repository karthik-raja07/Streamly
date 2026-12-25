import { NextResponse } from "next/server";
import { ObjectId, type Db } from "mongodb";
import clientPromise from "@/lib/mongodb";
import { verifyUser } from "@/lib/verify-user";

export const runtime = "nodejs";

type Reaction = "like" | "dislike";

function parseVideoId(raw: unknown): number | string | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isSafeInteger(num) && num > 0) return num;
    }
    if (ObjectId.isValid(trimmed) || (trimmed.length >= 1 && trimmed.length <= 100)) {
      return trimmed;
    }
  }
  return null;
}

async function getBaseCounts(videoId: number | string, db?: Db) {
  if (typeof videoId === "number") {
    // Stable demo counts: the same mock video always gets the same starting values.
    const seed = videoId * 7919;
    return {
      likes: 5 + (seed % 46),
      dislikes: 3 + ((seed * 7) % 18),
    };
  }

  // For MongoDB videos, derive realistic base reactions from total views if available
  if (db && typeof videoId === "string") {
    try {
      const cleanId = videoId.trim();
      const query = ObjectId.isValid(cleanId)
        ? { $or: [{ _id: new ObjectId(cleanId) }, { storagePath: cleanId }] }
        : { storagePath: cleanId };

      const video = await db.collection("videos").findOne(query);
      if (video && typeof video.views === "number" && video.views > 0) {
        return {
          likes: Math.round(video.views / 25),
          dislikes: Math.round(video.views / 500),
        };
      }
    } catch (e) {
      console.warn("Could not retrieve video base reactions:", e);
    }
  }

  // User uploaded videos without views start at 0
  return {
    likes: 0,
    dislikes: 0,
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);

    // Support fetching all liked videos for current user: GET /api/reactions?mine=true
    if (url.searchParams.get("mine") === "true") {
      const userId = await verifyUser(request);
      if (!userId) {
        return NextResponse.json({ likedVideoIds: [] });
      }
      const client = await clientPromise;
      const db = client.db(process.env.MONGODB_DB || "youtube");
      const userLikes = await db
        .collection("videoReactions")
        .find({ userId, reaction: "like" })
        .toArray();
      return NextResponse.json({
        likedVideoIds: userLikes.map((r) => r.videoId),
      });
    }

    const videoId = parseVideoId(url.searchParams.get("videoId"));

    if (videoId === null) {
      return NextResponse.json(
        { error: "A valid videoId is required." },
        { status: 400 }
      );
    }

    const userId = await verifyUser(request);
    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");
    const reactions = db.collection("videoReactions");

    const [likes, dislikes, userReaction, base] = await Promise.all([
      reactions.countDocuments({ videoId, reaction: "like" }),
      reactions.countDocuments({ videoId, reaction: "dislike" }),
      userId
        ? reactions.findOne({ videoId, userId })
        : Promise.resolve(null),
      getBaseCounts(videoId, db),
    ]);

    return NextResponse.json({
      likes: base.likes + likes,
      dislikes: base.dislikes + dislikes,
      userReaction: userReaction?.reaction ?? null,
    });
  } catch (error) {
    console.error("Could not load reactions:", error);

    return NextResponse.json(
      { error: "Could not load reactions." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const userId = await verifyUser(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in to react to videos." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json();
    const videoId = parseVideoId(body.videoId);
    const reaction = body.reaction;

    if (
      videoId === null ||
      !["like", "dislike", null].includes(reaction)
    ) {
      return NextResponse.json(
        { error: "Invalid video ID or reaction." },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");
    const reactions = db.collection("videoReactions");

    // Ensure each user can have only one reaction per video.
    await reactions.createIndex(
      { videoId: 1, userId: 1 },
      { unique: true }
    );

    const filter = { videoId, userId };

    if (reaction === null) {
      await reactions.deleteOne(filter);
    } else {
      await reactions.updateOne(
        filter,
        {
          $set: {
            videoId,
            userId,
            reaction: reaction as Reaction,
            updatedAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    const [likes, dislikes, userReaction, base] = await Promise.all([
      reactions.countDocuments({ videoId, reaction: "like" }),
      reactions.countDocuments({ videoId, reaction: "dislike" }),
      reactions.findOne(filter),
      getBaseCounts(videoId, db),
    ]);

    return NextResponse.json({
      likes: base.likes + likes,
      dislikes: base.dislikes + dislikes,
      userReaction: userReaction?.reaction ?? null,
    });
  } catch (error) {
    console.error("Could not save reaction:", error);

    return NextResponse.json(
      { error: "Could not save your reaction." },
      { status: 500 }
    );
  }
}
