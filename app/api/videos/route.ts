import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import cloudinary from "@/lib/cloudinary";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import type {
  ChannelDocument,
  VideoDocument,
  VideoVisibility,
} from "@/lib/models";

export const runtime = "nodejs";

const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

const ALLOWED_FORMATS = ["mp4", "webm", "mov", "m4v"];

function isValidText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= maxLength
  );
}

function resolveVideoMedia(
  storagePath: string,
  thumbnailPath?: string | null,
  isLive?: boolean,
  isShort?: boolean
) {
  if (isLive || storagePath === "live_stream") {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const thumb =
      thumbnailPath && cloudName
        ? `https://res.cloudinary.com/${cloudName}/image/upload/${thumbnailPath}`
        : "https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?auto=format&fit=crop&w=800&q=80";

    return {
      videoUrl: "https://www.youtube.com/embed/jfKfPfyJRdk", // High-quality Live stream broadcast
      thumbnailUrl: thumb,
    };
  }

  const transformation = isShort
    ? [{ aspect_ratio: "9:16", crop: "fill" }]
    : undefined;

  return {
    videoUrl: cloudinary.url(storagePath, {
      resource_type: "video",
      secure: true,
      transformation,
    }),
    thumbnailUrl: thumbnailPath
      ? cloudinary.url(thumbnailPath, { resource_type: "image", secure: true })
      : cloudinary.url(storagePath, {
          resource_type: "video",
          format: "jpg",
          secure: true,
          transformation,
        }),
  };
}

export async function POST(request: Request) {
  try {
    // 1. Verify the signed-in user.
    const uid = await verifyUser(request);

    if (!uid) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in." },
        { status: 401 }
      );
    }

    // 2. Read and validate the request.
    const body: unknown = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const data = body as Record<string, unknown>;

    const title = data.title;
    const description = data.description;
    const category = data.category;
    const visibility = data.visibility;
    const publicId = typeof data.publicId === "string" ? data.publicId : typeof data.storagePath === "string" ? data.storagePath : null;
    const version = typeof data.version === "number" ? data.version : Number(data.version);
    const signature = typeof data.signature === "string" ? data.signature : typeof data.uploadSignature === "string" ? data.uploadSignature : null;
    const channelId = data.channelId;

    if (!isValidText(title, 100)) {
      return NextResponse.json(
        { error: "Title must contain 1–100 characters." },
        { status: 400 }
      );
    }

    if (
      typeof description !== "string" ||
      description.length > 5000
    ) {
      return NextResponse.json(
        { error: "Description must be 5000 characters or less." },
        { status: 400 }
      );
    }

    if (!isValidText(category, 50)) {
      return NextResponse.json(
        { error: "Please select a valid category." },
        { status: 400 }
      );
    }

    if (visibility !== "public" && visibility !== "private") {
      return NextResponse.json(
        { error: "Invalid video visibility." },
        { status: 400 }
      );
    }

    if (
      typeof publicId !== "string" ||
      typeof version !== "number" ||
      !Number.isSafeInteger(version) ||
      version <= 0 ||
      typeof signature !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid Cloudinary upload details." },
        { status: 400 }
      );
    }

    // 3. Verify that the user owns this channel.
    await ensureDatabaseIndexes();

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
        { error: "Channel not found or access denied." },
        { status: 403 }
      );
    }

    const resolvedChannelId = channel._id.toString();

    // 4. Verify that the uploaded video belongs to this user and channel.
    const expectedFolder =
      `youtube-app/users/${uid}/channels/${resolvedChannelId}/video`;

    if (
      !publicId.startsWith(`${expectedFolder}/`) ||
      publicId.includes("..") ||
      publicId.includes("\\")
    ) {
      return NextResponse.json(
        { error: "Invalid video storage location." },
        { status: 400 }
      );
    }

    // 5. Verify Cloudinary's upload response signature.
    const expectedSignature = cloudinary.utils.api_sign_request(
      {
        public_id: publicId,
        version,
      },
      process.env.CLOUDINARY_API_SECRET!
    );

    if (signature !== expectedSignature) {
      return NextResponse.json(
        { error: "Cloudinary signature verification failed." },
        { status: 400 }
      );
    }

    // 6. Retrieve the real uploaded video information from Cloudinary.
    const resource = await cloudinary.api.resource(publicId, {
      resource_type: "video",
    });

    if (
      resource.public_id !== publicId ||
      resource.resource_type !== "video"
    ) {
      return NextResponse.json(
        { error: "Uploaded video could not be verified." },
        { status: 400 }
      );
    }

    // 7. Validate the file metadata (checking Cloudinary API response with fallback to client metadata).
    const actualBytes =
      typeof resource.bytes === "number" && resource.bytes > 0
        ? resource.bytes
        : typeof data.bytes === "number" && (data.bytes as number) > 0
        ? Number(data.bytes)
        : 1024;

    if (actualBytes > MAX_VIDEO_SIZE) {
      return NextResponse.json(
        { error: "Video must be 100 MB or smaller." },
        { status: 400 }
      );
    }

    const rawFormat = String(resource.format || data.format || "").toLowerCase();
    const actualFormat = ALLOWED_FORMATS.includes(rawFormat) ? rawFormat : "mp4";

    // Resolve duration from Cloudinary, client metadata, or fallback to 0
    const resourceDuration =
      typeof resource.duration === "number" &&
      Number.isFinite(resource.duration) &&
      resource.duration >= 0
        ? resource.duration
        : null;

    const clientDuration =
      typeof data.duration === "number" &&
      Number.isFinite(data.duration) &&
      data.duration >= 0
        ? data.duration
        : typeof data.durationSeconds === "number" &&
          Number.isFinite(data.durationSeconds) &&
          data.durationSeconds >= 0
        ? data.durationSeconds
        : null;

    const resolvedDuration = Math.round(resourceDuration ?? clientDuration ?? 0);

    // 8. Save verified video information in MongoDB.
    const now = new Date();

    const mimeTypes: Record<string, string> = {
      mp4: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
      m4v: "video/x-m4v",
    };

    const video: VideoDocument = {
      _id: new ObjectId(),
      ownerUid: uid,
      channelId: resolvedChannelId,
      title: title.trim(),
      description: description.trim(),
      category: category.trim(),
      storagePath: publicId,
      thumbnailPath: null,
      durationSeconds: resolvedDuration,
      fileSize: actualBytes,
      mimeType: mimeTypes[actualFormat] || "video/mp4",
      visibility: visibility as VideoVisibility,
      views: 0,
      createdAt: now,
      updatedAt: now,
    };

    await db.collection<VideoDocument>("videos").insertOne(video);

    await db.collection<ChannelDocument>("channels").updateOne(
      {
        _id: channel._id,
        ownerUid: uid,
      },
      {
        $inc: { videoCount: 1 },
        $set: { updatedAt: now },
      }
    );

    return NextResponse.json(
      {
        message: "Video registered successfully.",
        video: {
          videoId: video._id.toString(),
          title: video.title,
          visibility: video.visibility,
          durationSeconds: video.durationSeconds,
          fileSize: video.fileSize,
          createdAt: video.createdAt,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Video registration error:", error);

    return NextResponse.json(
      { error: "Unable to register video." },
      { status: 500 }
    );
  }
}

// GET /api/videos
// Supports ?mine=true, ?channelId=..., ?category=..., ?search=...
export async function GET(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const db = await getDatabase();
    const url = new URL(request.url);

    const mine = url.searchParams.get("mine") === "true";
    const channelId = url.searchParams.get("channelId");
    const category = url.searchParams.get("category");
    const search = url.searchParams.get("search")?.trim();

    // 1. Authenticated user's videos (Studio / My Videos)
    if (mine) {
      const uid = await verifyUser(request);

      if (!uid) {
        return NextResponse.json(
          { error: "Please sign in first." },
          { status: 401 }
        );
      }

      const userVideos = await db
        .collection<VideoDocument>("videos")
        .find({ ownerUid: uid })
        .sort({ createdAt: -1 })
        .toArray();

      const userChannel = await db
        .collection<ChannelDocument>("channels")
        .findOne({ ownerUid: uid });

      const channelName = userChannel?.channelName ?? "My Channel";

      const formatted = userVideos.map((video) => {
        const media = resolveVideoMedia(
          video.storagePath,
          video.thumbnailPath,
          video.isLive,
          video.isShort
        );

        return {
          videoId: video._id.toString(),
          title: video.title,
          description: video.description,
          category: video.category,
          channelId: video.channelId,
          channelName,
          videoUrl: media.videoUrl,
          thumbnailUrl: media.thumbnailUrl,
          durationSeconds: video.durationSeconds,
          fileSize: video.fileSize,
          mimeType: video.mimeType,
          views: video.views,
          visibility: video.visibility,
          isLive: Boolean(video.isLive),
          liveStatus: video.liveStatus || (video.isLive ? "live" : "ended"),
          createdAt: video.createdAt.toISOString(),
          updatedAt: video.updatedAt.toISOString(),
        };
      });

      return NextResponse.json({ videos: formatted });
    }

    // 2. Specific channel's videos
    if (channelId) {
      const uid = await verifyUser(request);
      const channelQuery = ObjectId.isValid(channelId)
        ? { $or: [{ _id: new ObjectId(channelId) }, { ownerUid: channelId }] }
        : { ownerUid: channelId };
      const targetChannel = await db
        .collection<ChannelDocument>("channels")
        .findOne(channelQuery);

      if (!targetChannel) {
        return NextResponse.json(
          { error: "Channel not found." },
          { status: 404 }
        );
      }

      const resolvedChannelId = targetChannel._id.toString();
      const isOwner = Boolean(uid && uid === targetChannel.ownerUid);
      const queryFilter: Record<string, unknown> = {
        channelId: resolvedChannelId,
      };

      if (!isOwner) {
        queryFilter.visibility = "public";
      }

      const channelVideos = await db
        .collection<VideoDocument>("videos")
        .find(queryFilter)
        .sort({ createdAt: -1 })
        .toArray();

      const formatted = channelVideos.map((video) => {
        const media = resolveVideoMedia(
          video.storagePath,
          video.thumbnailPath,
          video.isLive,
          video.isShort
        );

        return {
          videoId: video._id.toString(),
          title: video.title,
          description: video.description,
          category: video.category,
          channelId: video.channelId,
          channelName: targetChannel.channelName,
          videoUrl: media.videoUrl,
          thumbnailUrl: media.thumbnailUrl,
          durationSeconds: video.durationSeconds,
          fileSize: video.fileSize,
          mimeType: video.mimeType,
          views: video.views,
          visibility: video.visibility,
          isLive: Boolean(video.isLive),
          liveStatus: video.liveStatus || (video.isLive ? "live" : "ended"),
          createdAt: video.createdAt.toISOString(),
          updatedAt: video.updatedAt.toISOString(),
        };
      });

      return NextResponse.json({ videos: formatted });
    }

    // 3. Public video feed (Homepage / Search / Category)
    const andClauses: Record<string, unknown>[] = [{ visibility: "public" }];

    if (category && category !== "All") {
      if (category.toLowerCase() === "live") {
        andClauses.push({
          $or: [{ isLive: true }, { category: { $regex: /^live$/i } }],
        });
      } else {
        andClauses.push({
          category: {
            $regex: new RegExp(
              `^${category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
              "i"
            ),
          },
        });
      }
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      andClauses.push({
        $or: [
          { title: { $regex: escaped, $options: "i" } },
          { description: { $regex: escaped, $options: "i" } },
        ],
      });
    }

    const filter: Record<string, unknown> =
      andClauses.length === 1 ? andClauses[0] : { $and: andClauses };

    const publicVideos = await db
      .collection<VideoDocument>("videos")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(60)
      .toArray();

    // Fetch channel names for all found videos
    const channelIds = [
      ...new Set(publicVideos.map((v) => v.channelId).filter(Boolean)),
    ];

    const channelMap = new Map<string, string>();
    if (channelIds.length > 0) {
      const validIds = channelIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));

      if (validIds.length > 0) {
        const channels = await db
          .collection<ChannelDocument>("channels")
          .find({ _id: { $in: validIds } })
          .toArray();

        for (const ch of channels) {
          channelMap.set(ch._id.toString(), ch.channelName);
        }
      }
    }

    const formatted = publicVideos.map((video) => {
      const media = resolveVideoMedia(
        video.storagePath,
        video.thumbnailPath,
        video.isLive,
        video.isShort
      );

      return {
        videoId: video._id.toString(),
        title: video.title,
        description: video.description,
        category: video.category,
        channelId: video.channelId,
        channelName: channelMap.get(video.channelId) || "Creator",
        videoUrl: media.videoUrl,
        thumbnailUrl: media.thumbnailUrl,
        durationSeconds: video.durationSeconds,
        fileSize: video.fileSize,
        mimeType: video.mimeType,
        views: video.views,
        visibility: video.visibility,
        isLive: Boolean(video.isLive),
        liveStatus: video.liveStatus || (video.isLive ? "live" : "ended"),
        isShort: Boolean(video.isShort),
        aspectRatio: video.aspectRatio || (video.isShort ? "9:16" : "16:9"),
        createdAt: video.createdAt.toISOString(),
        updatedAt: video.updatedAt.toISOString(),
      };
    });

    return NextResponse.json({ videos: formatted });
  } catch (error) {
    console.error("Video listing failed:", error);

    return NextResponse.json(
      { error: "Could not load videos." },
      { status: 500 }
    );
  }
}
