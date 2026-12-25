import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";

import cloudinary from "@/lib/cloudinary";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import type { ChannelDocument } from "@/lib/models";

export const runtime = "nodejs";

type AssetType = "video" | "profile" | "banner";

export async function POST(request: Request) {
  try {
    // 1. Verify the signed-in user.
    const uid = await verifyUser(request);

    if (!uid) {
      return NextResponse.json(
        { error: "Please sign in first." },
        { status: 401 }
      );
    }

    // 2. Validate the request.
    const body: unknown = await request.json();

    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body)
    ) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const { channelId, assetType } = body as {
      channelId?: unknown;
      assetType?: AssetType;
    };

    if (
      assetType !== "video" &&
      assetType !== "profile" &&
      assetType !== "banner"
    ) {
      return NextResponse.json(
        { error: "Invalid upload type." },
        { status: 400 }
      );
    }

    // 3. Check channel ownership.
    const db = await getDatabase();
    let channel: ChannelDocument | null = null;

    if (typeof channelId === "string" && ObjectId.isValid(channelId)) {
      channel = await db
        .collection<ChannelDocument>("channels")
        .findOne({
          _id: new ObjectId(channelId),
          ownerUid: uid,
        });
    } else {
      channel = await db
        .collection<ChannelDocument>("channels")
        .findOne({
          ownerUid: uid,
        });
    }

    if (!channel) {
      return NextResponse.json(
        { error: "Channel not found or access denied. Please create a channel first." },
        { status: 403 }
      );
    }

    const resolvedChannelId = channel._id.toString();

    // 4. Generate a unique Cloudinary asset ID.
    const timestamp = Math.floor(Date.now() / 1000);

    const folder =
      `youtube-app/users/${uid}/channels/${resolvedChannelId}/${assetType}`;

    const publicId = `${assetType}_${crypto.randomUUID()}`;

    const resourceType =
      assetType === "video" ? "video" : "image";

    // 5. Sign the upload parameters on the server.
    const uploadParams = {
      timestamp,
      folder,
      public_id: publicId,
      overwrite: false,
    };

    const signature = cloudinary.utils.api_sign_request(
      uploadParams,
      process.env.CLOUDINARY_API_SECRET!
    );

    // 6. Send the signature to the authenticated browser.
    return NextResponse.json({
      signature,
      timestamp,
      folder,
      publicId,
      resourceType,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
    });
  } catch (error) {
    console.error("Upload signature generation failed:", error);

    return NextResponse.json(
      { error: "Could not prepare the upload." },
      { status: 500 }
    );
  }
}
