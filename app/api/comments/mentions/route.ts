import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/database";
import type { ChannelDocument, CommentDocument } from "@/lib/models";

export const runtime = "nodejs";

function resolveProfilePicture(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  const cloudName =
    process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  if (cloudName) {
    return `https://res.cloudinary.com/${cloudName}/image/upload/${trimmed}`;
  }
  return null;
}

// GET /api/comments/mentions?query=...
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = (url.searchParams.get("query") || url.searchParams.get("q") || "").trim();

    const db = await getDatabase();
    const safeRegex = new RegExp(
      query ? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : ".*",
      "i"
    );

    // Search channels
    const channels = await db
      .collection<ChannelDocument>("channels")
      .find({ channelName: { $regex: safeRegex } })
      .limit(8)
      .toArray();

    const resultsMap = new Map<
      string,
      { username: string; profilePicture: string | null; userId?: string }
    >();

    for (const ch of channels) {
      resultsMap.set(ch.channelName.toLowerCase(), {
        username: ch.channelName,
        profilePicture: resolveProfilePicture(ch.profileImagePath),
        userId: ch.ownerUid,
      });
    }

    // If fewer than 5 results and query has characters, supplement from recent commenters
    if (resultsMap.size < 5 && query) {
      const recentCommenters = await db
        .collection<CommentDocument>("comments")
        .find({ username: { $regex: safeRegex } })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray();

      for (const c of recentCommenters) {
        if (!resultsMap.has(c.username.toLowerCase())) {
          resultsMap.set(c.username.toLowerCase(), {
            username: c.username,
            profilePicture: resolveProfilePicture(c.profilePicture),
            userId: c.userId,
          });
        }
      }
    }

    return NextResponse.json({
      users: Array.from(resultsMap.values()).slice(0, 8),
    });
  } catch (error) {
    console.error("Mentions search failed:", error);
    return NextResponse.json({ users: [] });
  }
}

