
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import cloudinary from "@/lib/cloudinary";

export async function POST(request: NextRequest) {
  try {
    const uid = await verifyUser(request);

    if (!uid) {
      return NextResponse.json(
        { error: "Unauthorized." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { channelId, publicId } = body;

    if (
      typeof channelId !== "string" ||
      !ObjectId.isValid(channelId) ||
      typeof publicId !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid cleanup request." },
        { status: 400 }
      );
    }

    const db = await getDatabase();

    const channel = await db.collection("channels").findOne({
      _id: new ObjectId(channelId),
      ownerUid: uid,
    });

    if (!channel) {
      return NextResponse.json(
        { error: "Channel not found or access denied." },
        { status: 403 }
      );
    }

    const expectedPrefix =
      `youtube-app/users/${uid}/channels/${channelId}/video/`;

    if (
      !publicId.startsWith(expectedPrefix) ||
      publicId.includes("..") ||
      publicId.includes("\\")
    ) {
      return NextResponse.json(
        { error: "Invalid video path." },
        { status: 400 }
      );
    }

    const result = await cloudinary.uploader.destroy(publicId, {
      resource_type: "video",
      invalidate: true,
    });

    if (result.result !== "ok" && result.result !== "not found") {
      return NextResponse.json(
        { error: "Cloudinary cleanup failed." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Uploaded video cleanup completed.",
    });
  } catch (error) {
    console.error("Upload cleanup error:", error);

    return NextResponse.json(
      { error: "Unable to clean up uploaded video." },
      { status: 500 }
    );
  }
}
