import { NextResponse } from "next/server";
import { ObjectId, MongoServerError } from "mongodb";

import { adminAuth } from "@/lib/firebase-admin";
import { verifyUser } from "@/lib/verify-user";
import {
  ensureDatabaseIndexes,
  getDatabase,
} from "@/lib/database";
import {
  isRecord,
  isValidChannelName,
  isValidDescription,
} from "@/lib/channel-validation";
import type { ChannelDocument, PublicChannel } from "@/lib/models";

export const runtime = "nodejs";

function toPublicChannel(channel: ChannelDocument): PublicChannel {
  return {
    channelId: channel._id.toHexString(),
    channelName: channel.channelName,
    description: channel.description,
    profileImagePath: channel.profileImagePath,
    bannerImagePath: channel.bannerImagePath,
    subscriberCount: channel.subscriberCount,
    videoCount: channel.videoCount,
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  };
}

// GET /api/channels
// GET /api/channels?mine=true
export async function GET(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const db = await getDatabase();
    const url = new URL(request.url);

    const mine = url.searchParams.get("mine") === "true";
    const search = url.searchParams.get("search")?.trim();

    if (mine) {
      const uid = await verifyUser(request);

      if (!uid) {
        return NextResponse.json(
          { error: "Please sign in first." },
          { status: 401 }
        );
      }

      const channel = await db
        .collection<ChannelDocument>("channels")
        .findOne({ ownerUid: uid });

      return NextResponse.json({
        channel: channel ? toPublicChannel(channel) : null,
      });
    }

    const filter = search
      ? {
          channelName: {
            $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            $options: "i",
          },
        }
      : {};

    const channels = await db
      .collection<ChannelDocument>("channels")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();

    return NextResponse.json({
      channels: channels.map(toPublicChannel),
    });
  } catch (error) {
    console.error("Channel listing failed:", error);

    return NextResponse.json(
      { error: "Could not load channels." },
      { status: 500 }
    );
  }
}

// POST /api/channels
// Create one channel for the authenticated user.
export async function POST(request: Request) {
  const uid = await verifyUser(request);

  if (!uid) {
    return NextResponse.json(
      { error: "Please sign in to create a channel." },
      { status: 401 }
    );
  }

  try {
    const body: unknown = await request.json();

    if (!isRecord(body)) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const { channelName, description } = body;

    if (!isValidChannelName(channelName)) {
      return NextResponse.json(
        {
          error: "Channel name must contain 3 to 50 characters.",
        },
        { status: 400 }
      );
    }

    const safeDescription =
      description === undefined ? "" : description;

    if (!isValidDescription(safeDescription)) {
      return NextResponse.json(
        {
          error: "Description must not exceed 1000 characters.",
        },
        { status: 400 }
      );
    }

    await ensureDatabaseIndexes();

    const db = await getDatabase();
    const channels = db.collection<ChannelDocument>("channels");

    // Check if user already owns a channel
    const existing = await channels.findOne({ ownerUid: uid });
    if (existing) {
      return NextResponse.json(
        {
          message: "You already have a channel.",
          channel: toPublicChannel(existing),
        },
        { status: 200 }
      );
    }

    // Get profile information from Firebase safely
    let displayName = "Creator";
    let photoURL: string | null = null;
    try {
      const firebaseUser = await adminAuth.getUser(uid);
      if (firebaseUser.displayName) displayName = firebaseUser.displayName;
      if (firebaseUser.photoURL) photoURL = firebaseUser.photoURL;
    } catch {
      // Continue gracefully if Firebase Admin lookup fails
    }

    const now = new Date();

    const channel: ChannelDocument = {
      _id: new ObjectId(),
      ownerUid: uid,
      channelName: channelName.trim(),
      description: safeDescription.trim(),
      profileImagePath: null,
      bannerImagePath: null,
      subscriberCount: 0,
      videoCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await channels.insertOne(channel);

    return NextResponse.json(
      {
        message: "Channel created successfully! Now proceed to upload videos or start livestreaming.",
        channel: toPublicChannel(channel),
        owner: {
          displayName,
          photoURL,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (
      error instanceof MongoServerError &&
      error.code === 11000
    ) {
      return NextResponse.json(
        {
          error: "You already have a channel.",
        },
        { status: 409 }
      );
    }

    console.error("Channel creation failed:", error);

    const message =
      error instanceof Error
        ? error.message
        : "Could not create your channel.";

    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
