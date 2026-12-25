import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import cloudinary from "@/lib/cloudinary";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import type { ChannelDocument } from "@/lib/models";

export const runtime = "nodejs";

type AssetType = "profile" | "banner";

function isValidText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length <= maxLength;
}

async function verifyChannelImage(
  publicId: unknown,
  version: unknown,
  signature: unknown,
  uid: string,
  channelId: string,
  assetType: AssetType
): Promise<boolean> {
  if (
    typeof publicId !== "string" ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    typeof signature !== "string"
  ) {
    return false;
  }

  const expectedFolder =
    `youtube-app/users/${uid}/channels/${channelId}/${assetType}`;

  if (
    !publicId.startsWith(`${expectedFolder}/`) ||
    publicId.includes("..")
  ) {
    return false;
  }

  const expectedSignature = cloudinary.utils.api_sign_request(
    { public_id: publicId, version },
    process.env.CLOUDINARY_API_SECRET!
  );

  if (signature !== expectedSignature) return false;

  try {
    const resource = await cloudinary.api.resource(publicId, {
      resource_type: "image",
    });

    return (
      resource.public_id === publicId &&
      resource.resource_type === "image" &&
      resource.bytes <= 10 * 1024 * 1024 &&
      ["jpg", "jpeg", "png", "webp"].includes(resource.format)
    );
  } catch {
    return false;
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ channelId: string }> }
) {
  try {
    const { channelId } = await params;

    const db = await getDatabase();
    const query = ObjectId.isValid(channelId)
      ? { $or: [{ _id: new ObjectId(channelId) }, { ownerUid: channelId }] }
      : { ownerUid: channelId };

    const channel = await db.collection<ChannelDocument>("channels").findOne(query);

    if (!channel) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }

    return NextResponse.json({
      channel: {
        channelId: channel._id.toString(),
        channelName: channel.channelName,
        description: channel.description,
        profileImagePath: channel.profileImagePath,
        bannerImagePath: channel.bannerImagePath,
        subscriberCount: channel.subscriberCount,
        videoCount: channel.videoCount,
        createdAt: channel.createdAt,
        updatedAt: channel.updatedAt,
      },
    });
  } catch (error) {
    console.error("Get channel error:", error);
    return NextResponse.json(
      { error: "Unable to load channel" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ channelId: string }> }
) {
  try {
    const uid = await verifyUser(request);

    if (!uid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { channelId } = await params;

    if (!ObjectId.isValid(channelId)) {
      return NextResponse.json({ error: "Invalid channel ID" }, { status: 400 });
    }

    const body: unknown = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const data = body as Record<string, unknown>;
    const db = await getDatabase();
    const channels = db.collection<ChannelDocument>("channels");

    const channel = await channels.findOne({
      _id: new ObjectId(channelId),
      ownerUid: uid,
    });

    if (!channel) {
      return NextResponse.json(
        { error: "Channel not found or access denied" },
        { status: 404 }
      );
    }

    const update: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if ("channelName" in data) {
      if (
        !isValidText(data.channelName, 50) ||
        data.channelName.trim().length < 3
      ) {
        return NextResponse.json(
          { error: "Channel name must be 3–50 characters" },
          { status: 400 }
        );
      }

      update.channelName = data.channelName.trim();
    }

    if ("description" in data) {
      if (!isValidText(data.description, 1000)) {
        return NextResponse.json(
          { error: "Description must be 1000 characters or less" },
          { status: 400 }
        );
      }

      update.description = data.description.trim();
    }

    for (const assetType of ["profile", "banner"] as const) {
      const publicIdKey =
        assetType === "profile" ? "profileImagePath" : "bannerImagePath";

      const versionKey = `${assetType}Version`;
      const signatureKey = `${assetType}Signature`;

      if (publicIdKey in data) {
        if (data[publicIdKey] === null || data[publicIdKey] === "") {
          update[publicIdKey] = null;
        } else {
          const valid = await verifyChannelImage(
            data[publicIdKey],
            data[versionKey],
            data[signatureKey],
            uid,
            channelId,
            assetType
          );

          if (!valid) {
            return NextResponse.json(
              { error: `Invalid ${assetType} image upload` },
              { status: 400 }
            );
          }

          update[publicIdKey] = data[publicIdKey];
        }
      }
    }

    await channels.updateOne(
      { _id: new ObjectId(channelId), ownerUid: uid },
      { $set: update }
    );

    const updatedChannel = await channels.findOne({
      _id: new ObjectId(channelId),
      ownerUid: uid,
    });

    return NextResponse.json({
      message: "Channel updated successfully",
      channel: updatedChannel
        ? {
            channelId: updatedChannel._id.toString(),
            channelName: updatedChannel.channelName,
            description: updatedChannel.description,
            profileImagePath: updatedChannel.profileImagePath,
            bannerImagePath: updatedChannel.bannerImagePath,
            subscriberCount: updatedChannel.subscriberCount,
            videoCount: updatedChannel.videoCount,
          }
        : null,
    });
  } catch (error) {
    console.error("Update channel error:", error);
    return NextResponse.json(
      { error: "Unable to update channel" },
      { status: 500 }
    );
  }
}
