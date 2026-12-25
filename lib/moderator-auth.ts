/**
 * STREAMLY SERVER-SIDE MODERATOR AUTHORIZATION
 *
 * Securely verifies administrative / moderator privileges on the server.
 * Never trusts client-side role claims.
 */

import { verifyAuthUser } from "./verify-user";
import { getDatabase } from "./database";
import type { ChannelDocument, VideoDocument } from "./models";

export interface ModeratorIdentity {
  uid: string;
  email?: string;
  name?: string;
  isModerator: boolean;
  isGlobalModerator: boolean;
  ownedVideoIds: string[];
}

/**
 * Verifies if an incoming HTTP request belongs to an authorized moderator or administrator.
 */
export async function verifyModerator(
  request: Request
): Promise<ModeratorIdentity | null> {
  const authUser = await verifyAuthUser(request);
  if (!authUser) {
    return null;
  }

  const { uid, email, name } = authUser;

  // 1. Check environment configured moderator emails / UIDs
  const configuredEmails = (process.env.STREAMLY_MODERATOR_EMAILS || "")
    .toLowerCase()
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);

  const configuredUids = (process.env.STREAMLY_MODERATOR_UIDS || "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);

  if (email && configuredEmails.includes(email.toLowerCase())) {
    return {
      uid,
      email,
      name,
      isModerator: true,
      isGlobalModerator: true,
      ownedVideoIds: [],
    };
  }

  if (configuredUids.includes(uid)) {
    return {
      uid,
      email,
      name,
      isModerator: true,
      isGlobalModerator: true,
      ownedVideoIds: [],
    };
  }

  // 2. Check MongoDB collection "moderators"
  const db = await getDatabase();
  const modRecord = await db.collection("moderators").findOne({
    $or: [
      { uid },
      ...(email ? [{ email: email.toLowerCase() }] : []),
    ],
  });

  if (modRecord) {
    return {
      uid,
      email,
      name,
      isModerator: true,
      isGlobalModerator: true,
      ownedVideoIds: [],
    };
  }

  // 3. Channel-owner scoped moderation fallback:
  // Creators can moderate comments strictly on their own uploaded videos.
  if (configuredEmails.length === 0 && configuredUids.length === 0) {
    const userChannel = await db
      .collection<ChannelDocument>("channels")
      .findOne({ ownerUid: uid });

    if (userChannel) {
      const ownedVideos = await db
        .collection<VideoDocument>("videos")
        .find({ ownerUid: uid }, { projection: { _id: 1, storagePath: 1 } })
        .toArray();
      const ownedVideoIds = ownedVideos.flatMap((v) =>
        v.storagePath ? [v._id.toString(), v.storagePath] : [v._id.toString()]
      );
      return {
        uid,
        email,
        name,
        isModerator: true,
        isGlobalModerator: false,
        ownedVideoIds,
      };
    }
  }

  return null;
}

