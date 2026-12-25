import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import { isValidMeetingId } from "@/lib/calls";
import {
  pruneStaleParticipants,
  serializeChatMessage,
  serializeMeetingState,
} from "@/lib/call-server";
import type {
  CallChatMessageDocument,
  CallSignalDocument,
  CallSignalType,
  VideoMeetingDocument,
} from "@/lib/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CLIENT_SIGNAL_TYPES: CallSignalType[] = [
  "join",
  "offer",
  "answer",
  "ice-candidate",
  "media-state",
  "leave",
];

function computeMeetingSnapshotKey(
  meeting: VideoMeetingDocument,
  participants: VideoMeetingDocument["participants"]
): string {
  const pKey = participants
    .map(
      (p) =>
        `${p.uid}:${p.role || "participant"}:${p.micEnabled !== false ? 1 : 0}:${
          p.cameraEnabled !== false ? 1 : 0
        }:${p.isScreenSharing ? 1 : 0}:${p.handRaised ? 1 : 0}:${
          p.handRaisedAt ? new Date(p.handRaisedAt).getTime() : 0
        }`
    )
    .sort()
    .join(",");
  const coHosts = (meeting.coHostUids || []).slice().sort().join(",");
  const permsKey = JSON.stringify(meeting.coHostPermissions || {});
  const removed = (meeting.removedUids || []).slice().sort().join(",");
  return `${meeting.status}|${meeting.isLocked ? 1 : 0}|${
    meeting.allowParticipantScreenShare !== false ? 1 : 0
  }|${meeting.allowParticipantChat !== false ? 1 : 0}|${
    meeting.screenSharingUid || ""
  }|${meeting.isRecording ? 1 : 0}|${meeting.recordingByUid || ""}|${
    meeting.activeRecordingId || ""
  }|${meeting.maxParticipants || ""}|${coHosts}|${permsKey}|${removed}|${pKey}`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { meetingId: rawId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Invalid meeting ID." }, { status: 400 });
  }

  await ensureDatabaseIndexes();
  const db = await getDatabase();
  const meeting = await db
    .collection<VideoMeetingDocument>("videoMeetings")
    .findOne({ meetingId });

  if (!meeting || meeting.status !== "active") {
    return NextResponse.json(
      { error: "Meeting not found or ended." },
      { status: 404 }
    );
  }

  if (
    user.uid !== meeting.hostUid &&
    Array.isArray(meeting.removedUids) &&
    meeting.removedUids.includes(user.uid)
  ) {
    return NextResponse.json(
      { error: "You were removed from this meeting.", code: "REMOVED_FROM_MEETING" },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const sinceParam = searchParams.get("since");
  const lastSignalIdParam = searchParams.get("lastSignalId");
  const lastChatIdParam = searchParams.get("lastChatId");

  let lastCreatedAt = sinceParam ? new Date(sinceParam) : new Date(Date.now() - 5000);
  if (Number.isNaN(lastCreatedAt.getTime())) {
    lastCreatedAt = new Date(Date.now() - 5000);
  }
  let lastId: ObjectId | null =
    lastSignalIdParam && ObjectId.isValid(lastSignalIdParam)
      ? new ObjectId(lastSignalIdParam)
      : null;
  let lastChatId: ObjectId | null =
    lastChatIdParam && ObjectId.isValid(lastChatIdParam)
      ? new ObjectId(lastChatIdParam)
      : null;
  let chatCutoff = new Date();

  if (!lastChatId) {
    const latestExistingChat = await db
      .collection<CallChatMessageDocument>("callMessages")
      .find({ meetingId })
      .sort({ _id: -1 })
      .limit(1)
      .toArray();
    if (latestExistingChat[0]?._id) {
      lastChatId = latestExistingChat[0]._id;
    }
  }

  const encoder = new TextEncoder();
  let cancelled = false;
  request.signal.addEventListener(
    "abort",
    () => {
      cancelled = true;
    },
    { once: true }
  );

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (eventName: string, data: unknown) => {
        if (cancelled) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          cancelled = true;
        }
      };

      sendEvent("ready", { connectedAt: new Date().toISOString() });

      let lastHeartbeat = Date.now();
      let lastSnapshotKey = "";
      let lastPruneAt = 0;
      let idleStreak = 0;
      let isPolling = false;
      const ACTIVE_POLL_MS = 500;
      const IDLE_POLL_MS = 1000;
      const PRUNE_INTERVAL_MS = 5000;
      const signalsCol = db.collection<CallSignalDocument>("callSignals");
      const meetingsCol = db.collection<VideoMeetingDocument>("videoMeetings");
      const chatCol = db.collection<CallChatMessageDocument>("callMessages");

      while (!cancelled && !request.signal.aborted) {
        if (isPolling) {
          await new Promise((resolve) => setTimeout(resolve, ACTIVE_POLL_MS));
          continue;
        }
        isPolling = true;
        let hadActivity = false;

        try {
          const currentMeeting = await meetingsCol.findOne({ meetingId });
          if (!currentMeeting || currentMeeting.status !== "active") {
            sendEvent("meeting-ended", { meetingId });
            break;
          }

          if (
            user.uid !== currentMeeting.hostUid &&
            Array.isArray(currentMeeting.removedUids) &&
            currentMeeting.removedUids.includes(user.uid)
          ) {
            sendEvent("removed", {
              meetingId,
              reason: "You were removed from this meeting by the host.",
            });
            break;
          }

          const nowMs = Date.now();
          let activeParticipants = currentMeeting.participants || [];
          if (nowMs - lastPruneAt >= PRUNE_INTERVAL_MS) {
            activeParticipants = await pruneStaleParticipants(
              db,
              currentMeeting
            );
            lastPruneAt = nowMs;
          }

          const snapshotKey = computeMeetingSnapshotKey(
            currentMeeting,
            activeParticipants
          );
          if (snapshotKey !== lastSnapshotKey) {
            lastSnapshotKey = snapshotKey;
            hadActivity = true;
            sendEvent("meeting-state", {
              meeting: serializeMeetingState(
                currentMeeting,
                user.uid,
                activeParticipants
              ),
            });
          }

          const query: Record<string, unknown> = {
            meetingId,
            fromUid: { $ne: user.uid },
            $or: [{ toUid: null }, { toUid: { $exists: false } }, { toUid: user.uid }],
          };

          if (lastId) {
            query._id = { $gt: lastId };
          } else {
            query.createdAt = { $gte: lastCreatedAt };
          }

          const newSignals = await signalsCol
            .find(query)
            .sort({ _id: 1 })
            .limit(50)
            .toArray();

          if (newSignals.length > 0) {
            hadActivity = true;
          }

          for (const sig of newSignals) {
            if (sig._id) lastId = sig._id;
            lastCreatedAt = sig.createdAt;
            sendEvent("signal", {
              id: sig._id ? String(sig._id) : undefined,
              fromUid: sig.fromUid,
              fromName: sig.fromName,
              toUid: sig.toUid || null,
              type: sig.type,
              payload: sig.payload,
              createdAt: sig.createdAt.toISOString(),
            });
          }

          // Stream new in-call chat & file messages
          const chatQuery: Record<string, unknown> = { meetingId };
          if (lastChatId) {
            chatQuery._id = { $gt: lastChatId };
          } else {
            chatQuery.createdAt = { $gt: chatCutoff };
          }

          const newMessages = await chatCol
            .find(chatQuery)
            .sort({ _id: 1 })
            .limit(30)
            .toArray();

          if (newMessages.length > 0) {
            hadActivity = true;
          }

          for (const msg of newMessages) {
            if (msg._id) lastChatId = msg._id;
            chatCutoff = msg.createdAt;
            sendEvent("chat-message", {
              message: serializeChatMessage(msg),
            });
          }

          if (Date.now() - lastHeartbeat >= 15000) {
            lastHeartbeat = Date.now();
            sendEvent("ping", { ts: lastHeartbeat });
          }
        } catch (err) {
          console.error("SSE signal poll error:", err);
        } finally {
          isPolling = false;
        }

        if (cancelled || request.signal.aborted) break;
        idleStreak = hadActivity ? 0 : idleStreak + 1;
        const pollDelayMs = idleStreak >= 5 ? IDLE_POLL_MS : ACTIVE_POLL_MS;
        await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
      }

      try {
        controller.close();
      } catch {
        // Already closed
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const user = await verifyAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { meetingId: rawId } = await context.params;
  const meetingId = (rawId || "").trim().toLowerCase();
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Invalid meeting ID." }, { status: 400 });
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body." }, { status: 400 });
    }

    const type = body.type as CallSignalType;
    if (!CLIENT_SIGNAL_TYPES.includes(type)) {
      return NextResponse.json(
        { error: "Invalid or unauthorized signal type." },
        { status: 400 }
      );
    }

    const toUid =
      typeof body.toUid === "string" && body.toUid.trim()
        ? body.toUid.trim()
        : null;
    const payload =
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : {};

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const meeting = await db
      .collection<VideoMeetingDocument>("videoMeetings")
      .findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
    }
    if (meeting.status !== "active") {
      return NextResponse.json({ error: "Meeting has ended." }, { status: 410 });
    }

    if (
      user.uid !== meeting.hostUid &&
      Array.isArray(meeting.removedUids) &&
      meeting.removedUids.includes(user.uid)
    ) {
      return NextResponse.json(
        { error: "You were removed from this meeting.", code: "REMOVED_FROM_MEETING" },
        { status: 403 }
      );
    }

    const isMember =
      Array.isArray(meeting.participants) &&
      meeting.participants.some((p) => p.uid === user.uid);
    if (!isMember && type !== "leave") {
      return NextResponse.json(
        { error: "You must join the meeting before sending signals." },
        { status: 403 }
      );
    }

    const fromName =
      user.name?.trim() ||
      (user.email ? user.email.split("@")[0] : "Participant");
    const now = new Date();

    const doc: CallSignalDocument = {
      meetingId,
      fromUid: user.uid,
      fromName,
      toUid,
      type,
      payload,
      createdAt: now,
    };

    await db.collection<CallSignalDocument>("callSignals").insertOne(doc);

    if (type === "media-state") {
      const micEnabled = Boolean(payload.micEnabled);
      const cameraEnabled = Boolean(payload.cameraEnabled);
      await db.collection<VideoMeetingDocument>("videoMeetings").updateOne(
        { meetingId, "participants.uid": user.uid },
        {
          $set: {
            "participants.$.micEnabled": micEnabled,
            "participants.$.cameraEnabled": cameraEnabled,
            "participants.$.mutedByHost": false,
            "participants.$.lastSeenAt": now,
            updatedAt: now,
          },
        }
      );
    } else if (type !== "leave") {
      await db.collection<VideoMeetingDocument>("videoMeetings").updateOne(
        { meetingId, "participants.uid": user.uid },
        {
          $set: {
            "participants.$.lastSeenAt": now,
          },
        }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to send signal:", error);
    return NextResponse.json(
      { error: "Failed to send call signal." },
      { status: 500 }
    );
  }
}
