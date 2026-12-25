import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import clientPromise from "@/lib/mongodb";
import { verifyUser } from "@/lib/verify-user";
import type { ChannelDocument } from "@/lib/models";

export const runtime = "nodejs";

export type UserDataResponse = {
  watchLater: (number | string)[];
  watchHistory: (number | string)[];
  subscriptions: string[];
  preferredLanguage?: string;
  theme?: "light" | "dark";
  isManualTheme?: boolean;
};

const validActions = [
  "saveVideo",
  "removeSavedVideo",
  "addHistory",
  "removeHistory",
  "subscribe",
  "unsubscribe",
  "setPreferredLanguage",
  "setTheme",
] as const;

function isValidObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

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

export async function GET(request: Request) {
  const userId = await verifyUser(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in first." },
      { status: 401 }
    );
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");

    const [saved, history, subscriptions, pref] = await Promise.all([
      db.collection("watchLater").find({ userId }).toArray(),
      db.collection("watchHistory")
        .find({ userId })
        .sort({ watchedAt: -1 })
        .toArray(),
      db.collection("subscriptions").find({ userId }).toArray(),
      db.collection("userPreferences").findOne({ userId }),
    ]);

    return NextResponse.json({
      watchLater: saved.map((item) => item.videoId as number | string),
      watchHistory: history.map((item) => item.videoId as number | string),
      subscriptions: subscriptions.map((item) => item.channel as string),
      preferredLanguage: pref?.preferredLanguage || "en",
      theme: pref?.theme || "dark",
      isManualTheme: Boolean(pref?.isManualTheme),
    } satisfies UserDataResponse);
  } catch (error) {
    console.error("Could not load user data:", error);

    return NextResponse.json(
      { error: "Could not load your data." },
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
    const body: unknown = await request.json();

    if (!isValidObject(body)) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const { action, channel } = body;
    const videoId = parseVideoId(body.videoId);

    if (
      typeof action !== "string" ||
      !validActions.includes(action as (typeof validActions)[number])
    ) {
      return NextResponse.json(
        { error: "Invalid action." },
        { status: 400 }
      );
    }

    const videoActions = [
      "saveVideo",
      "removeSavedVideo",
      "addHistory",
      "removeHistory",
    ];

    if (videoActions.includes(action)) {
      if (videoId === null) {
        return NextResponse.json(
          { error: "Invalid video ID." },
          { status: 400 }
        );
      }
    }

    if (action === "subscribe" || action === "unsubscribe") {
      if (
        typeof channel !== "string" ||
        channel.trim().length === 0 ||
        channel.length > 100
      ) {
        return NextResponse.json(
          { error: "Invalid channel." },
          { status: 400 }
        );
      }
    }

    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");

    if (action === "saveVideo") {
      await db.collection("watchLater").updateOne(
        { userId, videoId },
        { $setOnInsert: { userId, videoId, createdAt: new Date() } },
        { upsert: true }
      );
    } else if (action === "removeSavedVideo") {
      await db.collection("watchLater").deleteOne({ userId, videoId });
    } else if (action === "addHistory") {
      await db.collection("watchHistory").updateOne(
        { userId, videoId },
        { $set: { userId, videoId, watchedAt: new Date() } },
        { upsert: true }
      );
    } else if (action === "removeHistory") {
      await db.collection("watchHistory").deleteOne({ userId, videoId });
    } else if (action === "subscribe") {
      const channelName = (channel as string).trim();
      const subResult = await db.collection("subscriptions").updateOne(
        { userId, channel: channelName },
        { $setOnInsert: { userId, channel: channelName, createdAt: new Date() } },
        { upsert: true }
      );

      // If this was a new subscription, increment subscriberCount on MongoDB channel if it exists
      if (subResult.upsertedCount > 0) {
        const channelQuery = ObjectId.isValid(channelName)
          ? { $or: [{ _id: new ObjectId(channelName) }, { channelName }] }
          : { channelName };

        await db
          .collection<ChannelDocument>("channels")
          .updateOne(channelQuery, { $inc: { subscriberCount: 1 } });
      }
    } else if (action === "unsubscribe") {
      const channelName = (channel as string).trim();
      const delResult = await db
        .collection("subscriptions")
        .deleteOne({ userId, channel: channelName });

      // If a subscription was removed, decrement subscriberCount on MongoDB channel if > 0
      if (delResult.deletedCount > 0) {
        const channelQuery = ObjectId.isValid(channelName)
          ? { $or: [{ _id: new ObjectId(channelName) }, { channelName }] }
          : { channelName };

        await db
          .collection<ChannelDocument>("channels")
          .updateOne(
            { ...channelQuery, subscriberCount: { $gt: 0 } },
            { $inc: { subscriberCount: -1 } }
          );
      }
    } else if (action === "setPreferredLanguage") {
      const language =
        typeof body.language === "string"
          ? body.language.toLowerCase().trim()
          : "en";

      await db.collection("userPreferences").updateOne(
        { userId },
        {
          $set: {
            preferredLanguage: language,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );

      return NextResponse.json({ success: true, preferredLanguage: language });
    } else if (action === "setTheme") {
      const themeVal = (body as Record<string, unknown>).theme;
      if (themeVal !== "light" && themeVal !== "dark") {
        return NextResponse.json(
          { error: "Invalid theme. Must be 'light' or 'dark'." },
          { status: 400 }
        );
      }

      await db.collection("userPreferences").updateOne(
        { userId },
        {
          $set: {
            theme: themeVal,
            isManualTheme: true,
            themeUpdatedAt: new Date(),
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );

      return NextResponse.json({ success: true, theme: themeVal, isManualTheme: true });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

    console.error("Could not update user data:", error);

    return NextResponse.json(
      { error: "Could not update your data." },
      { status: 500 }
    );
  }
}
