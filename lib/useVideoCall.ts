"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { auth } from "@/lib/firebase";
import {
  HEARTBEAT_INTERVAL_MS,
  type CoHostPermissions,
  type MeetingRole,
  type ModerationAction,
} from "@/lib/call-permissions";
import {
  buildSupportedAudioConstraints,
  buildVideoTrackConstraints,
  clearCallRecoveryContext,
  computeNextBandwidthTier,
  evaluateNetworkQuality,
  loadCallRecoveryContext,
  pickSupportedRecordingMimeType,
  saveCallRecoveryContext,
  VIDEO_ENCODING_PROFILES,
  type BandwidthTier,
  type NetworkStatsSummary,
  type VideoEncodingProfile,
} from "@/lib/call-quality";
import { getOrInitDeviceId, getOrInitSessionId } from "@/lib/session-client";

export type CallConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unstable"
  | "failed"
  | "disconnected"
  | "removed"
  | "ended";

export interface MeetingParticipantState {
  uid: string;
  name: string;
  photoURL: string | null;
  role: MeetingRole;
  micEnabled: boolean;
  cameraEnabled: boolean;
  isScreenSharing: boolean;
  handRaised: boolean;
  handRaisedAt: string | null;
  joinedAt: string;
  lastSeenAt: string;
}

export interface LiveMeetingState {
  meetingId: string;
  title: string;
  hostUid: string;
  hostName: string;
  status: "active" | "ended";
  isLocked: boolean;
  allowParticipantScreenShare: boolean;
  allowParticipantChat: boolean;
  screenSharingUid: string | null;
  screenSharingName: string | null;
  maxParticipants: number;
  coHostUids: string[];
  coHostPermissions: Record<string, CoHostPermissions>;
  removedUids: string[];
  isRecording?: boolean;
  recordingStartedAt?: string | null;
  recordingByUid?: string | null;
  recordingByName?: string | null;
  activeRecordingId?: string | null;
  participants: MeetingParticipantState[];
  createdAt: string;
  updatedAt: string;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: MediaDeviceKind;
}

export interface CallRecordingItem {
  id: string;
  meetingId: string;
  ownerUid: string;
  ownerName: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  status: "recording" | "completed" | "failed";
  downloadUrl: string | null;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
}

export interface RemoteParticipantState {
  uid: string;
  name: string;
  photoURL: string | null;
  role: MeetingRole;
  stream: MediaStream | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  isScreenSharing: boolean;
  handRaised: boolean;
  handRaisedAt: string | null;
  connectionState: RTCPeerConnectionState;
}

export interface CallChatMessage {
  id: string;
  meetingId: string;
  senderUid: string;
  senderName: string;
  senderPhoto: string | null;
  type: "text" | "file";
  text: string;
  file: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    downloadUrl: string;
  } | null;
  createdAt: string;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

const SPEAKING_THRESHOLD = 18;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  );
}

export function useVideoCall(meetingId: string) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micEnabled, setMicEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [permissionLoading, setPermissionLoading] = useState(false);

  const [connectionStatus, setConnectionStatus] =
    useState<CallConnectionStatus>("idle");
  const [remotePeers, setRemotePeers] = useState<RemoteParticipantState[]>([]);
  const [meetingState, setMeetingState] = useState<LiveMeetingState | null>(null);
  const [speakingUids, setSpeakingUids] = useState<Record<string, boolean>>({});
  const [callDurationSeconds, setCallDurationSeconds] = useState(0);
  const [callError, setCallError] = useState<string | null>(null);
  const [moderationNotice, setModerationNotice] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<CallChatMessage[]>([]);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  // Part 4 states: reliability, device management, network quality, and recording
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const [audioInputs, setAudioInputs] = useState<MediaDeviceOption[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceOption[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceOption[]>([]);
  const [selectedAudioInputId, setSelectedAudioInputId] = useState("");
  const [selectedVideoInputId, setSelectedVideoInputId] = useState("");
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState("");
  const [cameraFacingMode, setCameraFacingMode] = useState<
    "user" | "environment"
  >("user");
  const [supportsAudioOutputSelection] = useState(() =>
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype
  );
  const [deviceError, setDeviceError] = useState<string | null>(null);

  const [networkStats, setNetworkStats] = useState<NetworkStatsSummary>({
    quality: "unknown",
    rttMs: null,
    packetLossPct: null,
    jitterMs: null,
    availableBitrateKbps: null,
    fps: null,
    bandwidthTier: "high",
    updatedAt: 0,
  });

  const [recordings, setRecordings] = useState<CallRecordingItem[]>([]);
  const [isLocalRecorderActive, setIsLocalRecorderActive] = useState(false);
  const [recordingUploadProgress, setRecordingUploadProgress] = useState<
    number | null
  >(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [acceptedRecordingId, setAcceptedRecordingId] = useState<string | null>(
    null
  );

  const localStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackBackupRef = useRef<MediaStreamTrack | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const micEnabledRef = useRef(true);
  const cameraEnabledRef = useRef(true);
  const isScreenSharingRef = useRef(false);
  const isChatOpenRef = useRef(false);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const peerNoncesRef = useRef<Map<string, string>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const peerReconnectAttemptsRef = useRef<Map<string, number>>(new Map());
  const peerIceTimersRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const sseAbortRef = useRef<AbortController | null>(null);
  const idTokenRef = useRef<string | null>(null);
  const hasJoinedRef = useRef(false);
  const mountedRef = useRef(true);
  const joinSeqRef = useRef(0);
  const sessionNonceRef = useRef<string>("");
  const lastSignalSinceRef = useRef<string>(
    new Date(Date.now() - 2000).toISOString()
  );
  const lastSignalIdRef = useRef<string | null>(null);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const lastChatIdRef = useRef<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meetingStateRef = useRef<LiveMeetingState | null>(null);
  const reconnectInFlightRef = useRef(false);

  const selectedAudioInputRef = useRef("");
  const selectedVideoInputRef = useRef("");
  const prevStatsRef = useRef<
    Map<
      string,
      {
        timestamp: number;
        bytesSent: number;
        packetsLost: number;
        packetsReceived: number;
      }
    >
  >(new Map());
  const bandwidthTierRef = useRef<BandwidthTier>("high");
  const tierCountersRef = useRef({ poor: 0, average: 0, good: 0 });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingAudioCtxRef = useRef<AudioContext | null>(null);
  const recordingCanvasTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingStartedAtRef = useRef<string | null>(null);
  const recordingMimeRef = useRef<string>("video/webm");
  const recordingStopPromiseRef = useRef<Promise<void> | null>(null);

  const showModerationNotice = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setModerationNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setModerationNotice(null);
    }, 4500);
  }, []);

  const stopLocalMedia = useCallback(() => {
    const screenStream = screenStreamRef.current;
    if (screenStream) {
      screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    if (cameraTrackBackupRef.current) {
      cameraTrackBackupRef.current.stop();
      cameraTrackBackupRef.current = null;
    }
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    isScreenSharingRef.current = false;
    setIsScreenSharing(false);
    setLocalStream(null);
  }, []);

  const cleanupRecordingResources = useCallback(() => {
    if (recordingCanvasTimerRef.current) {
      clearInterval(recordingCanvasTimerRef.current);
      recordingCanvasTimerRef.current = null;
    }
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach((t) => t.stop());
      recordingStreamRef.current = null;
    }
    if (recordingAudioCtxRef.current) {
      void recordingAudioCtxRef.current.close().catch(() => {});
      recordingAudioCtxRef.current = null;
    }
  }, []);

  const cleanupMediaAndPeers = useCallback(() => {
    peerIceTimersRef.current.forEach((timer) => clearTimeout(timer));
    peerIceTimersRef.current.clear();
    peerReconnectAttemptsRef.current.clear();
    prevStatsRef.current.clear();
    pcsRef.current.forEach((pc) => {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
    });
    pcsRef.current.clear();
    remoteStreamsRef.current.clear();
    peerNoncesRef.current.clear();
    pendingIceRef.current.clear();
    lastSignalIdRef.current = null;
    processedSignalIdsRef.current.clear();
    lastChatIdRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore recorder stop error during teardown
      }
    }
    cleanupRecordingResources();
    setIsLocalRecorderActive(false);
    setRemotePeers([]);
    setSpeakingUids({});
    setHandRaised(false);
    stopLocalMedia();
  }, [cleanupRecordingResources, stopLocalMedia]);

  const sendSignal = useCallback(
    async (
      type:
        | "join"
        | "offer"
        | "answer"
        | "ice-candidate"
        | "media-state"
        | "leave",
      payload: Record<string, unknown>,
      toUid?: string | null,
      keepalive = false
    ) => {
      const user = auth.currentUser;
      const token =
        keepalive && idTokenRef.current
          ? idTokenRef.current
          : user
            ? await user.getIdToken().catch(() => idTokenRef.current)
            : idTokenRef.current;
      if (!token) return;
      idTokenRef.current = token;

      await fetch(`/api/calls/${encodeURIComponent(meetingId)}/signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ type, payload, toUid: toUid || null }),
        keepalive,
      }).catch(() => {});
    },
    [meetingId]
  );

  // Temporary one-time remote mute: disables audio track without locking user out of unmuting
  const applyTemporaryHostMute = useCallback(
    (byName: string) => {
      const stream = localStreamRef.current;
      if (stream) {
        stream.getAudioTracks().forEach((track) => {
          track.enabled = false;
        });
      }
      micEnabledRef.current = false;
      setMicEnabled(false);
      showModerationNotice(`${byName} muted your microphone.`);
      if (hasJoinedRef.current) {
        void sendSignal("media-state", {
          micEnabled: false,
          cameraEnabled: cameraEnabledRef.current,
          isScreenSharing: isScreenSharingRef.current,
        });
      }
    },
    [sendSignal, showModerationNotice]
  );

  const refreshMediaDevices = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.enumerateDevices
    ) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) return;

      const mics: MediaDeviceOption[] = [];
      const cams: MediaDeviceOption[] = [];
      const speakers: MediaDeviceOption[] = [];

      devices.forEach((d) => {
        if (!d.deviceId) return;
        if (d.kind === "audioinput") {
          mics.push({
            deviceId: d.deviceId,
            label: d.label || `Microphone ${mics.length + 1}`,
            kind: d.kind,
          });
        } else if (d.kind === "videoinput") {
          cams.push({
            deviceId: d.deviceId,
            label: d.label || `Camera ${cams.length + 1}`,
            kind: d.kind,
          });
        } else if (d.kind === "audiooutput") {
          speakers.push({
            deviceId: d.deviceId,
            label: d.label || `Speaker ${speakers.length + 1}`,
            kind: d.kind,
          });
        }
      });

      setAudioInputs(mics);
      setVideoInputs(cams);
      setAudioOutputs(speakers);

      if (
        selectedAudioInputRef.current &&
        mics.length > 0 &&
        !mics.some((m) => m.deviceId === selectedAudioInputRef.current)
      ) {
        setDeviceError(
          "Your selected microphone was disconnected. Select another input or click Retry."
        );
      }
      if (
        selectedVideoInputRef.current &&
        cams.length > 0 &&
        !cams.some((c) => c.deviceId === selectedVideoInputRef.current)
      ) {
        setDeviceError(
          "Your selected camera was disconnected. Select another camera."
        );
      }

      if (!selectedAudioInputRef.current && mics[0]) {
        selectedAudioInputRef.current = mics[0].deviceId;
        setSelectedAudioInputId(mics[0].deviceId);
      }
      if (!selectedVideoInputRef.current && cams[0]) {
        selectedVideoInputRef.current = cams[0].deviceId;
        setSelectedVideoInputId(cams[0].deviceId);
      }
      if (!selectedAudioOutputId && speakers[0]) {
        setSelectedAudioOutputId(speakers[0].deviceId);
      }
    } catch {
      // Ignore enumerateDevices failure before permission grant
    }
  }, [selectedAudioOutputId]);

  const requestLocalMedia = useCallback(
    async (preferredOptions?: {
      micEnabled?: boolean;
      cameraEnabled?: boolean;
    }) => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setMediaError(
          "Your browser does not support camera and microphone access."
        );
        return null;
      }

      const requestSeq = joinSeqRef.current;
      setPermissionLoading(true);
      setMediaError(null);
      stopLocalMedia();

      try {
        let stream: MediaStream;
        let hasVideo = true;

        const audioConstraints = buildSupportedAudioConstraints(
          selectedAudioInputRef.current || undefined
        );
        const videoConstraints = buildVideoTrackConstraints({
          deviceId: selectedVideoInputRef.current || undefined,
          facingMode: cameraFacingMode,
        });

        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: audioConstraints,
          });
        } catch (primaryErr: unknown) {
          const errName = (primaryErr as { name?: string })?.name;
          if (
            errName === "NotFoundError" ||
            errName === "DevicesNotFoundError" ||
            errName === "OverconstrainedError"
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: false,
              audio: audioConstraints,
            });
            hasVideo = false;
          } else {
            throw primaryErr;
          }
        }

        if (!mountedRef.current || joinSeqRef.current !== requestSeq) {
          stream.getTracks().forEach((t) => t.stop());
          return null;
        }

        const wantMic = preferredOptions?.micEnabled ?? true;
        const wantCam = (preferredOptions?.cameraEnabled ?? true) && hasVideo;

        stream.getAudioTracks().forEach((track) => {
          track.enabled = wantMic;
          const devId = track.getSettings?.().deviceId;
          if (devId) {
            selectedAudioInputRef.current = devId;
            setSelectedAudioInputId(devId);
          }
        });
        stream.getVideoTracks().forEach((track) => {
          track.enabled = wantCam;
          const devId = track.getSettings?.().deviceId;
          if (devId) {
            selectedVideoInputRef.current = devId;
            setSelectedVideoInputId(devId);
          }
        });

        localStreamRef.current = stream;
        setLocalStream(stream);
        micEnabledRef.current = wantMic;
        cameraEnabledRef.current = wantCam;
        setMicEnabled(wantMic);
        setCameraEnabled(wantCam);
        void refreshMediaDevices();
        return stream;
      } catch (err: unknown) {
        if (!mountedRef.current) return null;
        const domErr = err as { name?: string; message?: string };
        if (
          domErr?.name === "NotAllowedError" ||
          domErr?.name === "PermissionDeniedError"
        ) {
          setMediaError(
            "Camera and microphone access was denied. Please allow permissions in your browser settings and click Retry."
          );
        } else if (
          domErr?.name === "NotFoundError" ||
          domErr?.name === "DevicesNotFoundError"
        ) {
          setMediaError(
            "No camera or microphone was found on this device. Connect a media device and click Retry."
          );
        } else if (
          domErr?.name === "NotReadableError" ||
          domErr?.name === "TrackStartError"
        ) {
          setMediaError(
            "Your camera or microphone is currently in use by another application."
          );
        } else {
          setMediaError(
            domErr?.message || "Unable to access camera and microphone."
          );
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setPermissionLoading(false);
        }
      }
    },
    [cameraFacingMode, refreshMediaDevices, stopLocalMedia]
  );

  const upsertRemotePeer = useCallback(
    (
      uid: string,
      patch: Partial<RemoteParticipantState> & { name?: string }
    ) => {
      const serverParticipant = meetingStateRef.current?.participants.find(
        (p) => p.uid === uid
      );
      setRemotePeers((prev) => {
        const idx = prev.findIndex((p) => p.uid === uid);
        if (idx === -1) {
          return [
            ...prev,
            {
              uid,
              name: patch.name || serverParticipant?.name || "Participant",
              photoURL: patch.photoURL ?? serverParticipant?.photoURL ?? null,
              role: patch.role ?? serverParticipant?.role ?? "participant",
              stream: patch.stream ?? null,
              micEnabled:
                patch.micEnabled ?? serverParticipant?.micEnabled ?? true,
              cameraEnabled:
                patch.cameraEnabled ?? serverParticipant?.cameraEnabled ?? true,
              isScreenSharing:
                patch.isScreenSharing ??
                serverParticipant?.isScreenSharing ??
                false,
              handRaised:
                patch.handRaised ?? serverParticipant?.handRaised ?? false,
              handRaisedAt:
                patch.handRaisedAt ?? serverParticipant?.handRaisedAt ?? null,
              connectionState: patch.connectionState ?? "connecting",
            },
          ];
        }
        const next = [...prev];
        next[idx] = { ...next[idx], ...patch };
        return next;
      });
    },
    []
  );

  const removeRemotePeer = useCallback((uid: string) => {
    const timer = peerIceTimersRef.current.get(uid);
    if (timer) {
      clearTimeout(timer);
      peerIceTimersRef.current.delete(uid);
    }
    peerReconnectAttemptsRef.current.delete(uid);
    prevStatsRef.current.delete(uid);

    const pc = pcsRef.current.get(uid);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
      pcsRef.current.delete(uid);
    }
    remoteStreamsRef.current.delete(uid);
    peerNoncesRef.current.delete(uid);
    pendingIceRef.current.delete(uid);
    setRemotePeers((prev) => prev.filter((p) => p.uid !== uid));
    setSpeakingUids((prev) => {
      if (!prev[uid]) return prev;
      const copy = { ...prev };
      delete copy[uid];
      return copy;
    });
    if (pcsRef.current.size === 0 && hasJoinedRef.current) {
      setConnectionStatus((prev) =>
        prev === "reconnecting" ||
        prev === "failed" ||
        prev === "removed" ||
        prev === "ended"
          ? prev
          : "connecting"
      );
    }
  }, []);

  const syncMeetingState = useCallback(
    (nextMeeting: LiveMeetingState) => {
      meetingStateRef.current = nextMeeting;
      setMeetingState(nextMeeting);

      const myUid = auth.currentUser?.uid;
      if (myUid) {
        const selfParticipant = nextMeeting.participants.find(
          (p) => p.uid === myUid
        );
        if (selfParticipant) {
          setHandRaised(Boolean(selfParticipant.handRaised));
        }
      }

      const activeSet = new Set(nextMeeting.participants.map((p) => p.uid));

      for (const peerUid of Array.from(pcsRef.current.keys())) {
        if (!activeSet.has(peerUid)) {
          removeRemotePeer(peerUid);
        }
      }

      setRemotePeers((prev) => {
        const filtered = prev.filter((p) => activeSet.has(p.uid));
        return filtered.map((peer) => {
          const sp = nextMeeting.participants.find((p) => p.uid === peer.uid);
          if (!sp) return peer;
          return {
            ...peer,
            name: sp.name,
            photoURL: sp.photoURL,
            role: sp.role,
            micEnabled: sp.micEnabled,
            cameraEnabled: sp.cameraEnabled,
            isScreenSharing: sp.isScreenSharing,
            handRaised: sp.handRaised,
            handRaisedAt: sp.handRaisedAt,
          };
        });
      });
    },
    [removeRemotePeer]
  );

  const applyVideoEncodingProfileToPc = useCallback(
    async (pc: RTCPeerConnection, profile: VideoEncodingProfile) => {
      const sender = pc
        .getSenders()
        .find((s) => s.track?.kind === "video");
      if (!sender) return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = profile.maxBitrate;
        params.encodings[0].maxFramerate = profile.maxFramerate;
        params.encodings[0].scaleResolutionDownBy =
          isScreenSharingRef.current ? 1 : profile.scaleResolutionDownBy;
        await sender.setParameters(params);
      } catch {
        // Ignore if browser disallows updating specific sender encoding parameters
      }
    },
    []
  );

  const replaceTrackAcrossPeers = useCallback(
    async (
      kind: "audio" | "video",
      newTrack: MediaStreamTrack | null,
      targetStream: MediaStream
    ) => {
      for (const [remoteUid, pc] of pcsRef.current.entries()) {
        const sender = pc
          .getSenders()
          .find(
            (s) =>
              s.track?.kind === kind ||
              (!s.track &&
                pc
                  .getTransceivers()
                  .some(
                    (t) => t.sender === s && t.receiver.track?.kind === kind
                  ))
          );
        if (sender) {
          await sender.replaceTrack(newTrack).catch(() => {});
          if (kind === "video" && newTrack) {
            await applyVideoEncodingProfileToPc(
              pc,
              VIDEO_ENCODING_PROFILES[bandwidthTierRef.current]
            );
          }
        } else if (newTrack) {
          pc.addTrack(newTrack, targetStream);
          if (pc.signalingState === "stable") {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await sendSignal(
              "offer",
              {
                sdp: offer,
                micEnabled: micEnabledRef.current,
                cameraEnabled: cameraEnabledRef.current,
                isScreenSharing: isScreenSharingRef.current,
              },
              remoteUid
            );
          }
        }
      }
    },
    [applyVideoEncodingProfileToPc, sendSignal]
  );

  const stopScreenShare = useCallback(
    async (notifyServer = true) => {
      const screenStream = screenStreamRef.current;
      if (!isScreenSharingRef.current && !screenStream) return;

      if (screenStream) {
        screenStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        screenStreamRef.current = null;
      }

      isScreenSharingRef.current = false;
      setIsScreenSharing(false);

      const currentStream = localStreamRef.current;
      const liveAudioTracks = currentStream
        ? currentStream.getAudioTracks().filter((t) => t.readyState === "live")
        : [];

      let restoredCameraTrack: MediaStreamTrack | null =
        cameraTrackBackupRef.current &&
        cameraTrackBackupRef.current.readyState === "live"
          ? cameraTrackBackupRef.current
          : null;
      cameraTrackBackupRef.current = null;

      if (!restoredCameraTrack && cameraEnabledRef.current) {
        try {
          const camStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          });
          restoredCameraTrack = camStream.getVideoTracks()[0] || null;
        } catch {
          cameraEnabledRef.current = false;
          setCameraEnabled(false);
        }
      }

      if (restoredCameraTrack) {
        restoredCameraTrack.enabled = cameraEnabledRef.current;
      }

      const nextStream = new MediaStream(
        restoredCameraTrack
          ? [...liveAudioTracks, restoredCameraTrack]
          : liveAudioTracks
      );
      localStreamRef.current = nextStream;
      setLocalStream(nextStream);

      await replaceTrackAcrossPeers("video", restoredCameraTrack, nextStream);

      if (hasJoinedRef.current) {
        void sendSignal("media-state", {
          micEnabled: micEnabledRef.current,
          cameraEnabled: cameraEnabledRef.current,
          isScreenSharing: false,
        });

        if (notifyServer) {
          const user = auth.currentUser;
          if (user) {
            const token = await user.getIdToken().catch(() => idTokenRef.current);
            if (token) {
              const res = await fetch(
                `/api/calls/${encodeURIComponent(meetingId)}`,
                {
                  method: "PATCH",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({ action: "stop-screen-share" }),
                }
              ).catch(() => null);
              const data = await res?.json().catch(() => null);
              if (data?.meeting) syncMeetingState(data.meeting);
            }
          }
        }
      }
    },
    [meetingId, replaceTrackAcrossPeers, sendSignal, syncMeetingState]
  );

  const startScreenShare = useCallback(async () => {
    if (isScreenSharingRef.current) return;
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      setMediaError(
        "Screen sharing is not supported in this browser or device."
      );
      return;
    }

    const user = auth.currentUser;
    if (!user || !hasJoinedRef.current) {
      setMediaError("Join the meeting before starting screen sharing.");
      return;
    }

    try {
      setMediaError(null);
      const token = await user.getIdToken();
      idTokenRef.current = token;

      // Validate permissions & single-sharer lock on the backend first
      const lockRes = await fetch(
        `/api/calls/${encodeURIComponent(meetingId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: "start-screen-share" }),
        }
      );

      const lockData = await lockRes.json().catch(() => null);
      if (!lockRes.ok) {
        const msg = lockData?.error || "Unable to start screen sharing.";
        setMediaError(msg);
        showModerationNotice(msg);
        return;
      }

      let displayStream: MediaStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } catch (err: unknown) {
        // Release server screen-share lock if user cancelled picker or denied permission
        await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: "stop-screen-share" }),
        }).catch(() => {});

        const domErr = err as { name?: string; message?: string };
        if (
          domErr?.name === "NotAllowedError" ||
          domErr?.name === "PermissionDeniedError"
        ) {
          setMediaError("Screen sharing permission was cancelled or denied.");
        } else {
          setMediaError(domErr?.message || "Could not start screen sharing.");
        }
        return;
      }

      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: "stop-screen-share" }),
        }).catch(() => {});
        setMediaError("No video track returned for screen share.");
        return;
      }

      const currentStream = localStreamRef.current;
      const liveAudioTracks = currentStream
        ? currentStream.getAudioTracks().filter((t) => t.readyState === "live")
        : [];
      const existingCameraTrack = currentStream
        ? currentStream.getVideoTracks().find((t) => t.readyState === "live") ||
          null
        : null;

      cameraTrackBackupRef.current = existingCameraTrack;
      screenStreamRef.current = displayStream;
      isScreenSharingRef.current = true;
      setIsScreenSharing(true);

      // Handle browser native "Stop sharing" button
      screenTrack.onended = () => {
        void stopScreenShare(true);
      };

      const nextStream = new MediaStream([...liveAudioTracks, screenTrack]);
      localStreamRef.current = nextStream;
      setLocalStream(nextStream);

      await replaceTrackAcrossPeers("video", screenTrack, nextStream);

      if (lockData?.meeting) {
        syncMeetingState(lockData.meeting);
      }

      void sendSignal("media-state", {
        micEnabled: micEnabledRef.current,
        cameraEnabled: cameraEnabledRef.current,
        isScreenSharing: true,
      });
    } catch {
      setMediaError("Unexpected error while starting screen share.");
    }
  }, [
    meetingId,
    replaceTrackAcrossPeers,
    sendSignal,
    showModerationNotice,
    stopScreenShare,
    syncMeetingState,
  ]);

  const MAX_PEER_RECONNECT_ATTEMPTS = 5;

  const attemptPeerReconnectRef = useRef<
    ((remoteUid: string, remoteName: string, forceNew?: boolean) => void) | null
  >(null);

  const getOrCreatePeerConnection = useCallback(
    (remoteUid: string, remoteName: string, forceNew = false) => {
      const existing = pcsRef.current.get(remoteUid);
      if (
        existing &&
        !forceNew &&
        existing.connectionState !== "closed" &&
        existing.connectionState !== "failed" &&
        existing.signalingState !== "closed"
      ) {
        return existing;
      }
      if (existing) {
        existing.onicecandidate = null;
        existing.ontrack = null;
        existing.onconnectionstatechange = null;
        existing.oniceconnectionstatechange = null;
        existing.close();
        pcsRef.current.delete(remoteUid);
        remoteStreamsRef.current.delete(remoteUid);
        pendingIceRef.current.delete(remoteUid);
      }

      const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });
      pcsRef.current.set(remoteUid, pc);

      const stream = localStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendSignal(
            "ice-candidate",
            { candidate: event.candidate.toJSON() },
            remoteUid
          );
        }
      };

      pc.ontrack = (event) => {
        let remoteStream = event.streams?.[0] ?? null;
        if (!remoteStream) {
          remoteStream =
            remoteStreamsRef.current.get(remoteUid) ?? new MediaStream();
          remoteStream.addTrack(event.track);
        }
        remoteStreamsRef.current.set(remoteUid, remoteStream);
        upsertRemotePeer(remoteUid, {
          name: remoteName,
          stream: remoteStream,
        });
      };

      const schedulePeerRecovery = (reason: "disconnected" | "failed") => {
        if (!hasJoinedRef.current || !mountedRef.current) return;
        const stillActive = meetingStateRef.current?.participants.some(
          (p) => p.uid === remoteUid
        );
        if (meetingStateRef.current && !stillActive) {
          removeRemotePeer(remoteUid);
          return;
        }

        if (peerIceTimersRef.current.has(remoteUid)) return;

        const attempt =
          (peerReconnectAttemptsRef.current.get(remoteUid) ?? 0) + 1;
        if (attempt > MAX_PEER_RECONNECT_ATTEMPTS) {
          removeRemotePeer(remoteUid);
          setReconnectError(
            "Peer connection failed after multiple recovery attempts. Check your network and click Retry."
          );
          setConnectionStatus("failed");
          return;
        }

        peerReconnectAttemptsRef.current.set(remoteUid, attempt);
        setReconnectAttempt(attempt);
        setConnectionStatus(reason === "disconnected" ? "unstable" : "reconnecting");

        const delayMs =
          reason === "disconnected"
            ? 2500
            : Math.min(1000 * 2 ** (attempt - 1), 10_000);

        const timer = setTimeout(() => {
          peerIceTimersRef.current.delete(remoteUid);
          if (!hasJoinedRef.current || !mountedRef.current) return;
          const activePc = pcsRef.current.get(remoteUid);
          if (
            activePc &&
            (activePc.connectionState === "connected" ||
              activePc.iceConnectionState === "connected" ||
              activePc.iceConnectionState === "completed")
          ) {
            return;
          }
          attemptPeerReconnectRef.current?.(
            remoteUid,
            remoteName,
            reason === "failed" || !activePc
          );
        }, delayMs);

        peerIceTimersRef.current.set(remoteUid, timer);
      };

      pc.oniceconnectionstatechange = () => {
        if (pcsRef.current.get(remoteUid) !== pc) return;
        const iceState = pc.iceConnectionState;
        if (iceState === "disconnected") {
          schedulePeerRecovery("disconnected");
        } else if (iceState === "failed") {
          schedulePeerRecovery("failed");
        }
      };

      pc.onconnectionstatechange = () => {
        if (pcsRef.current.get(remoteUid) !== pc) return;
        const state = pc.connectionState;
        if (state === "closed") {
          removeRemotePeer(remoteUid);
          return;
        }
        upsertRemotePeer(remoteUid, {
          name: remoteName,
          connectionState: state,
        });
        if (state === "connected") {
          const timer = peerIceTimersRef.current.get(remoteUid);
          if (timer) {
            clearTimeout(timer);
            peerIceTimersRef.current.delete(remoteUid);
          }
          peerReconnectAttemptsRef.current.delete(remoteUid);
          setReconnectAttempt(0);
          setReconnectError(null);
          setConnectionStatus("connected");
          void applyVideoEncodingProfileToPc(
            pc,
            VIDEO_ENCODING_PROFILES[bandwidthTierRef.current]
          );
        } else if (state === "disconnected") {
          schedulePeerRecovery("disconnected");
        } else if (state === "failed") {
          schedulePeerRecovery("failed");
        }
      };

      return pc;
    },
    [
      applyVideoEncodingProfileToPc,
      removeRemotePeer,
      sendSignal,
      upsertRemotePeer,
    ]
  );

  useEffect(() => {
    attemptPeerReconnectRef.current = (
      remoteUid: string,
      remoteName: string,
      forceNew = false
    ) => {
      if (!hasJoinedRef.current || !mountedRef.current) return;
      void (async () => {
        try {
          setConnectionStatus("reconnecting");
          const pc = getOrCreatePeerConnection(remoteUid, remoteName, forceNew);
          if (typeof pc.restartIce === "function") {
            pc.restartIce();
          }
          if (pc.signalingState === "stable") {
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            await sendSignal(
              "offer",
              {
                sdp: offer,
                micEnabled: micEnabledRef.current,
                cameraEnabled: cameraEnabledRef.current,
                isScreenSharing: isScreenSharingRef.current,
                iceRestart: true,
              },
              remoteUid
            );
          }
        } catch {
          // Next retry / SSE restore will handle if still offline
        }
      })();
    };
  }, [getOrCreatePeerConnection, sendSignal]);

  const flushPendingIce = useCallback(
    async (remoteUid: string, pc: RTCPeerConnection) => {
      const queued = pendingIceRef.current.get(remoteUid);
      if (!queued || queued.length === 0) return;
      pendingIceRef.current.delete(remoteUid);
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore stale candidate
        }
      }
    },
    []
  );

  const handleModerationSignal = useCallback(
    (payload: Record<string, unknown>) => {
      const myUid = auth.currentUser?.uid;
      const action = typeof payload.action === "string" ? payload.action : "";
      const targetUid =
        typeof payload.targetUid === "string" ? payload.targetUid : null;
      const byName =
        typeof payload.byName === "string" ? payload.byName : "Host";

      if (action === "mute" && targetUid && targetUid === myUid) {
        applyTemporaryHostMute(byName);
      } else if (action === "lower-hand" && targetUid && targetUid === myUid) {
        setHandRaised(false);
        showModerationNotice(`${byName} lowered your hand.`);
      } else if (
        action === "stop-screen-share" &&
        targetUid &&
        targetUid === myUid
      ) {
        void stopScreenShare(false);
        showModerationNotice(
          `${byName} disabled screen sharing for your role.`
        );
      } else if (action === "toggle-screen-share") {
        const enabled = Boolean(payload.enabled);
        showModerationNotice(
          enabled
            ? `${byName} enabled screen sharing for participants.`
            : `${byName} disabled screen sharing for participants.`
        );
      } else if (action === "toggle-chat") {
        const enabled = Boolean(payload.enabled);
        showModerationNotice(
          enabled
            ? `${byName} enabled meeting chat.`
            : `${byName} disabled meeting chat for participants.`
        );
      } else if (action === "remove" && targetUid && targetUid === myUid) {
        hasJoinedRef.current = false;
        clearCallRecoveryContext();
        sseAbortRef.current?.abort();
        cleanupMediaAndPeers();
        setCallError(`You were removed from this meeting by ${byName}.`);
        setConnectionStatus("removed");
      } else if (action === "lock") {
        showModerationNotice(`Meeting locked by ${byName}.`);
      } else if (action === "unlock") {
        showModerationNotice(`Meeting unlocked by ${byName}.`);
      } else if (action === "assign-cohost" && targetUid === myUid) {
        showModerationNotice(`${byName} assigned you as Co-host.`);
      } else if (action === "revoke-cohost" && targetUid === myUid) {
        showModerationNotice(`${byName} removed your Co-host privileges.`);
      } else if (action === "start-recording") {
        if (payload.byUid !== myUid) {
          setAcceptedRecordingId(null);
        }
        showModerationNotice(`${byName} started meeting recording.`);
      } else if (action === "stop-recording") {
        showModerationNotice(`${byName} stopped meeting recording.`);
      }
    },
    [
      applyTemporaryHostMute,
      cleanupMediaAndPeers,
      showModerationNotice,
      stopScreenShare,
    ]
  );

  const handleIncomingSignal = useCallback(
    async (sig: {
      id?: string;
      fromUid: string;
      fromName: string;
      type: string;
      payload: Record<string, unknown>;
      createdAt?: string;
    }) => {
      if (sig.id) {
        if (processedSignalIdsRef.current.has(sig.id)) {
          return;
        }
        processedSignalIdsRef.current.add(sig.id);
        if (processedSignalIdsRef.current.size > 500) {
          const oldestId = processedSignalIdsRef.current.values().next().value;
          if (oldestId) {
            processedSignalIdsRef.current.delete(oldestId);
          }
        }
        lastSignalIdRef.current = sig.id;
      }

      if (sig.createdAt) {
        lastSignalSinceRef.current = sig.createdAt;
      }

      if (sig.type === "moderation") {
        handleModerationSignal(sig.payload);
        return;
      }

      const myUid = auth.currentUser?.uid;
      if (!myUid || sig.fromUid === myUid) return;

      if (sig.type === "leave") {
        removeRemotePeer(sig.fromUid);
        return;
      }

      if (sig.type === "media-state") {
        upsertRemotePeer(sig.fromUid, {
          name: sig.fromName,
          micEnabled: Boolean(sig.payload.micEnabled),
          cameraEnabled: Boolean(sig.payload.cameraEnabled),
          ...(typeof sig.payload.isScreenSharing === "boolean"
            ? { isScreenSharing: sig.payload.isScreenSharing }
            : {}),
        });
        return;
      }

      try {
        if (sig.type === "join") {
          const incomingNonce =
            typeof sig.payload.sessionNonce === "string"
              ? sig.payload.sessionNonce
              : "";
          const prevNonce = peerNoncesRef.current.get(sig.fromUid);
          const isNewPeerSession =
            !prevNonce || (Boolean(incomingNonce) && prevNonce !== incomingNonce);
          if (incomingNonce) {
            peerNoncesRef.current.set(sig.fromUid, incomingNonce);
          }

          upsertRemotePeer(sig.fromUid, {
            name: sig.fromName,
            micEnabled: sig.payload.micEnabled !== false,
            cameraEnabled: sig.payload.cameraEnabled !== false,
            isScreenSharing: Boolean(sig.payload.isScreenSharing),
            connectionState: "connecting",
          });

          const pc = getOrCreatePeerConnection(
            sig.fromUid,
            sig.fromName,
            isNewPeerSession
          );
          if (pc.signalingState === "stable") {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await sendSignal(
              "offer",
              {
                sdp: offer,
                micEnabled: micEnabledRef.current,
                cameraEnabled: cameraEnabledRef.current,
                isScreenSharing: isScreenSharingRef.current,
              },
              sig.fromUid
            );
          }
          return;
        }

        if (sig.type === "offer") {
          upsertRemotePeer(sig.fromUid, {
            name: sig.fromName,
            micEnabled: sig.payload.micEnabled !== false,
            cameraEnabled: sig.payload.cameraEnabled !== false,
            ...(typeof sig.payload.isScreenSharing === "boolean"
              ? { isScreenSharing: sig.payload.isScreenSharing }
              : {}),
          });

          const pc = getOrCreatePeerConnection(sig.fromUid, sig.fromName);
          const sdp = sig.payload.sdp as RTCSessionDescriptionInit | undefined;
          if (!sdp) return;

          if (pc.signalingState !== "stable") {
            if (myUid < sig.fromUid) {
              await pc.setLocalDescription({ type: "rollback" });
            } else {
              return;
            }
          }

          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingIce(sig.fromUid, pc);

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendSignal(
            "answer",
            {
              sdp: answer,
              micEnabled: micEnabledRef.current,
              cameraEnabled: cameraEnabledRef.current,
              isScreenSharing: isScreenSharingRef.current,
            },
            sig.fromUid
          );
          return;
        }

        if (sig.type === "answer") {
          const pc = pcsRef.current.get(sig.fromUid);
          const sdp = sig.payload.sdp as RTCSessionDescriptionInit | undefined;
          if (!pc || !sdp) return;
          if (pc.signalingState === "have-local-offer") {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            await flushPendingIce(sig.fromUid, pc);
            upsertRemotePeer(sig.fromUid, {
              name: sig.fromName,
              micEnabled: sig.payload.micEnabled !== false,
              cameraEnabled: sig.payload.cameraEnabled !== false,
              ...(typeof sig.payload.isScreenSharing === "boolean"
                ? { isScreenSharing: sig.payload.isScreenSharing }
                : {}),
            });
          }
          return;
        }

        if (sig.type === "ice-candidate") {
          const candidate = sig.payload.candidate as
            | RTCIceCandidateInit
            | undefined;
          if (!candidate) return;
          const pc = getOrCreatePeerConnection(sig.fromUid, sig.fromName);
          if (pc.remoteDescription) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            } catch {
              // Ignore stale candidate
            }
          } else {
            const list = pendingIceRef.current.get(sig.fromUid) || [];
            list.push(candidate);
            pendingIceRef.current.set(sig.fromUid, list);
          }
        }
      } catch (err) {
        console.warn("WebRTC signaling handling error:", err);
      }
    },
    [
      flushPendingIce,
      getOrCreatePeerConnection,
      handleModerationSignal,
      removeRemotePeer,
      sendSignal,
      upsertRemotePeer,
    ]
  );

  const appendChatMessage = useCallback((msg: CallChatMessage) => {
    if (/^[0-9a-fA-F]{24}$/.test(msg.id)) {
      if (!lastChatIdRef.current || msg.id > lastChatIdRef.current) {
        lastChatIdRef.current = msg.id;
      }
    }
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
    const myUid = auth.currentUser?.uid;
    if (!isChatOpenRef.current && msg.senderUid !== myUid) {
      setUnreadChatCount((prev) => prev + 1);
    }
  }, []);

  const loadChatHistory = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const res = await fetch(
        `/api/calls/${encodeURIComponent(meetingId)}/chat`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (Array.isArray(data?.messages)) {
          const messages = data.messages as CallChatMessage[];
          for (const msg of messages) {
            if (/^[0-9a-fA-F]{24}$/.test(msg.id)) {
              if (!lastChatIdRef.current || msg.id > lastChatIdRef.current) {
                lastChatIdRef.current = msg.id;
              }
            }
          }
          setChatMessages(messages);
        }
      }
    } catch {
      // Ignore transient chat load error
    }
  }, [meetingId]);

  const startSseSignaling = useCallback(async () => {
    sseAbortRef.current?.abort();
    const controller = new AbortController();
    sseAbortRef.current = controller;
    let sseFailureCount = 0;

    while (
      !controller.signal.aborted &&
      hasJoinedRef.current &&
      mountedRef.current
    ) {
      const user = auth.currentUser;
      if (!user) return;

      try {
        const token = await user.getIdToken();
        idTokenRef.current = token;
        const params = new URLSearchParams({
          since: lastSignalSinceRef.current,
        });
        if (lastSignalIdRef.current) {
          params.set("lastSignalId", lastSignalIdRef.current);
        }
        if (lastChatIdRef.current) {
          params.set("lastChatId", lastChatIdRef.current);
        }

        const response = await fetch(
          `/api/calls/${encodeURIComponent(meetingId)}/signal?${params.toString()}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
            cache: "no-store",
          }
        );

        if (response.status === 403) {
          const errData = await response.json().catch(() => null);
          hasJoinedRef.current = false;
          clearCallRecoveryContext();
          cleanupMediaAndPeers();
          setCallError(
            errData?.error || "You were removed from this meeting by the host."
          );
          setConnectionStatus("removed");
          return;
        }

        if (response.status === 404 || response.status === 410) {
          hasJoinedRef.current = false;
          clearCallRecoveryContext();
          cleanupMediaAndPeers();
          setConnectionStatus("ended");
          return;
        }

        if (!response.ok || !response.body) {
          sseFailureCount += 1;
          setReconnectAttempt(sseFailureCount);
          setConnectionStatus("reconnecting");
          setCallError("Unable to connect to call signaling. Reconnecting...");
          if (sseFailureCount > 5) {
            setConnectionStatus("failed");
            setReconnectError(
              "Signaling connection could not be restored. Click Retry to reconnect."
            );
            return;
          }
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(1500 * 2 ** (sseFailureCount - 1), 10_000))
          );
          continue;
        }

        sseFailureCount = 0;
        setReconnectAttempt(0);
        setReconnectError(null);
        setCallError(null);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!controller.signal.aborted && hasJoinedRef.current) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const lines = frame.split("\n");
            let eventName = "message";
            let dataStr = "";
            for (const line of lines) {
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataStr += line.slice(5).trim();
              }
            }
            if (!dataStr) continue;

            if (eventName === "ready") {
              setConnectionStatus((prev) =>
                prev === "reconnecting" || prev === "unstable"
                  ? pcsRef.current.size > 0
                    ? "connected"
                    : "connecting"
                  : prev
              );
              continue;
            }

            if (eventName === "meeting-ended") {
              hasJoinedRef.current = false;
              clearCallRecoveryContext();
              cleanupMediaAndPeers();
              setConnectionStatus("ended");
              return;
            }

            if (eventName === "removed") {
              const parsed = JSON.parse(dataStr) as { reason?: string };
              hasJoinedRef.current = false;
              clearCallRecoveryContext();
              cleanupMediaAndPeers();
              setCallError(
                parsed?.reason ||
                  "You were removed from this meeting by the host."
              );
              setConnectionStatus("removed");
              return;
            }

            if (eventName === "meeting-state") {
              try {
                const parsed = JSON.parse(dataStr) as {
                  meeting?: LiveMeetingState;
                };
                if (parsed?.meeting) {
                  syncMeetingState(parsed.meeting);
                }
              } catch {
                // Ignore malformed state frame
              }
              continue;
            }

            if (eventName === "chat-message") {
              try {
                const parsed = JSON.parse(dataStr) as {
                  message?: CallChatMessage;
                };
                if (parsed?.message) {
                  appendChatMessage(parsed.message);
                }
              } catch {
                // Ignore malformed chat frame
              }
              continue;
            }

            if (eventName === "signal") {
              try {
                const parsed = JSON.parse(dataStr);
                await handleIncomingSignal(parsed);
              } catch {
                // Ignore malformed frame
              }
            }
          }
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === "AbortError") {
          return;
        }
        sseFailureCount += 1;
        setReconnectAttempt(sseFailureCount);
        setConnectionStatus("reconnecting");
        setCallError("Signaling connection interrupted. Reconnecting...");
        if (sseFailureCount > 5) {
          setConnectionStatus("failed");
          setReconnectError(
            "Network interruption persisted after 5 retries. Click Retry to reconnect."
          );
          return;
        }
      }

      if (
        !controller.signal.aborted &&
        hasJoinedRef.current &&
        mountedRef.current
      ) {
        const delayMs = Math.min(1500 * 2 ** Math.max(0, sseFailureCount - 1), 10_000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }, [
    appendChatMessage,
    cleanupMediaAndPeers,
    handleIncomingSignal,
    meetingId,
    syncMeetingState,
  ]);

  const loadRecordings = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const res = await fetch(
        `/api/calls/${encodeURIComponent(meetingId)}/recordings`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (Array.isArray(data?.recordings) && mountedRef.current) {
          setRecordings(data.recordings);
        }
      }
    } catch {
      // Ignore transient recordings fetch error
    }
  }, [meetingId]);

  const stopRecording = useCallback(async (): Promise<void> => {
    if (recordingStopPromiseRef.current) {
      return recordingStopPromiseRef.current;
    }
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      cleanupRecordingResources();
      setIsLocalRecorderActive(false);
      return;
    }

    const promise = new Promise<void>((resolve) => {
      const prevOnStop = recorder.onstop;
      recorder.onstop = async (ev) => {
        if (typeof prevOnStop === "function") {
          await Promise.resolve(prevOnStop.call(recorder, ev));
        }
        resolve();
      };
      try {
        recorder.stop();
      } catch {
        cleanupRecordingResources();
        setIsLocalRecorderActive(false);
        resolve();
      }
    }).finally(() => {
      recordingStopPromiseRef.current = null;
    });

    recordingStopPromiseRef.current = promise;
    return promise;
  }, [cleanupRecordingResources]);

  const joinCall = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      setCallError("Please sign in to join this meeting.");
      return;
    }

    const seq = ++joinSeqRef.current;
    sessionNonceRef.current = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setCallError(null);
    setReconnectError(null);
    setReconnectAttempt(0);
    setConnectionStatus("connecting");
    lastSignalSinceRef.current = new Date(Date.now() - 2000).toISOString();
    lastSignalIdRef.current = null;
    processedSignalIdsRef.current.clear();
    lastChatIdRef.current = null;

    const recovery = loadCallRecoveryContext(meetingId);
    const stream =
      localStreamRef.current ||
      (await requestLocalMedia(
        recovery
          ? {
              micEnabled: recovery.preferredMicEnabled,
              cameraEnabled: recovery.preferredCameraEnabled,
            }
          : undefined
      ));
    if (!stream || !mountedRef.current || joinSeqRef.current !== seq) {
      if (!stream && mountedRef.current && joinSeqRef.current === seq) {
        setConnectionStatus("disconnected");
      }
      return;
    }

    try {
      const token = await user.getIdToken();
      if (!mountedRef.current || joinSeqRef.current !== seq) return;
      idTokenRef.current = token;

      const res = await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "join",
          micEnabled: micEnabledRef.current,
          cameraEnabled: cameraEnabledRef.current,
        }),
      });

      if (!mountedRef.current || joinSeqRef.current !== seq) return;

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        cleanupMediaAndPeers();
        setCallError(data?.error || "Could not join meeting.");
        if (data?.code === "REMOVED_FROM_MEETING" || res.status === 403) {
          clearCallRecoveryContext();
          setConnectionStatus("removed");
        } else if (res.status === 410 || res.status === 404) {
          clearCallRecoveryContext();
          setConnectionStatus("ended");
        } else {
          setConnectionStatus("disconnected");
        }
        return;
      }

      if (data?.meeting) {
        syncMeetingState(data.meeting);
      }

      saveCallRecoveryContext({
        meetingId,
        preferredMicEnabled: micEnabledRef.current,
        preferredCameraEnabled: cameraEnabledRef.current,
        savedAt: Date.now(),
      });

      hasJoinedRef.current = true;
      void startSseSignaling();
      void loadChatHistory();
      void loadRecordings();

      await sendSignal("join", {
        sessionNonce: sessionNonceRef.current,
        micEnabled: micEnabledRef.current,
        cameraEnabled: cameraEnabledRef.current,
        isScreenSharing: isScreenSharingRef.current,
      });
    } catch {
      if (mountedRef.current && joinSeqRef.current === seq) {
        setCallError("Network error while joining the meeting.");
        setConnectionStatus("disconnected");
      }
    }
  }, [
    cleanupMediaAndPeers,
    loadChatHistory,
    loadRecordings,
    meetingId,
    requestLocalMedia,
    sendSignal,
    startSseSignaling,
    syncMeetingState,
  ]);

  const retryConnection = useCallback(async () => {
    if (reconnectInFlightRef.current) return;
    reconnectInFlightRef.current = true;
    try {
      setReconnectError(null);
      setReconnectAttempt(0);
      setCallError(null);
      peerReconnectAttemptsRef.current.clear();

      if (!hasJoinedRef.current) {
        await joinCall();
        return;
      }

      setConnectionStatus("reconnecting");
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      idTokenRef.current = token;

      const res = await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "join",
          micEnabled: micEnabledRef.current,
          cameraEnabled: cameraEnabledRef.current,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        hasJoinedRef.current = false;
        cleanupMediaAndPeers();
        setCallError(data?.error || "Could not reconnect to meeting.");
        if (res.status === 403 || data?.code === "REMOVED_FROM_MEETING") {
          clearCallRecoveryContext();
          setConnectionStatus("removed");
        } else if (res.status === 404 || res.status === 410) {
          clearCallRecoveryContext();
          setConnectionStatus("ended");
        } else {
          setConnectionStatus("failed");
          setReconnectError(data?.error || "Reconnection failed. Try again.");
        }
        return;
      }

      if (data?.meeting) {
        syncMeetingState(data.meeting);
      }

      sessionNonceRef.current = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      void startSseSignaling();

      await sendSignal("join", {
        sessionNonce: sessionNonceRef.current,
        micEnabled: micEnabledRef.current,
        cameraEnabled: cameraEnabledRef.current,
        isScreenSharing: isScreenSharingRef.current,
      });

      const participants = meetingStateRef.current?.participants || [];
      const myUid = user.uid;
      for (const p of participants) {
        if (p.uid !== myUid) {
          attemptPeerReconnectRef.current?.(p.uid, p.name, true);
        }
      }
      if (participants.length <= 1 && mountedRef.current) {
        setConnectionStatus("connecting");
      }
    } catch {
      if (mountedRef.current) {
        setConnectionStatus("failed");
        setReconnectError("Unable to reconnect right now. Click Retry.");
      }
    } finally {
      reconnectInFlightRef.current = false;
    }
  }, [
    cleanupMediaAndPeers,
    joinCall,
    meetingId,
    sendSignal,
    startSseSignaling,
    syncMeetingState,
  ]);

  const leaveCall = useCallback(
    async (endForAll = false, preserveRecoveryHint = false) => {
      if (
        endForAll &&
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        await stopRecording().catch(() => {});
      }

      if (!preserveRecoveryHint || endForAll) {
        clearCallRecoveryContext();
      }

      joinSeqRef.current += 1;
      sseAbortRef.current?.abort();
      sseAbortRef.current = null;

      if (hasJoinedRef.current) {
        hasJoinedRef.current = false;
        const token = idTokenRef.current;
        const signalPromise = sendSignal("leave", {}, null, true);
        const patchPromise = token
          ? fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ action: endForAll ? "end" : "leave" }),
              keepalive: true,
            }).catch(() => {})
          : Promise.resolve();

        await Promise.all([signalPromise, patchPromise]);
      }

      cleanupMediaAndPeers();
      if (mountedRef.current) {
        setConnectionStatus(endForAll ? "ended" : "disconnected");
      }
    },
    [cleanupMediaAndPeers, meetingId, sendSignal, stopRecording]
  );

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micEnabledRef.current;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    micEnabledRef.current = next;
    setMicEnabled(next);
    if (hasJoinedRef.current) {
      saveCallRecoveryContext({
        meetingId,
        preferredMicEnabled: next,
        preferredCameraEnabled: cameraEnabledRef.current,
        savedAt: Date.now(),
      });
      void sendSignal("media-state", {
        micEnabled: next,
        cameraEnabled: cameraEnabledRef.current,
        isScreenSharing: isScreenSharingRef.current,
      });
    }
  }, [meetingId, sendSignal]);

  const toggleCamera = useCallback(async () => {
    const next = !cameraEnabledRef.current;

    // While screen sharing, only update camera preference & backup track without overriding screen share feed
    if (isScreenSharingRef.current) {
      cameraEnabledRef.current = next;
      setCameraEnabled(next);
      if (cameraTrackBackupRef.current) {
        cameraTrackBackupRef.current.enabled = next;
      }
      if (hasJoinedRef.current) {
        void sendSignal("media-state", {
          micEnabled: micEnabledRef.current,
          cameraEnabled: next,
          isScreenSharing: true,
        });
      }
      return;
    }

    const stream = localStreamRef.current;

    if (!next) {
      if (stream) {
        stream.getVideoTracks().forEach((track) => {
          track.enabled = false;
        });
      }
      cameraEnabledRef.current = false;
      setCameraEnabled(false);
      if (hasJoinedRef.current) {
        saveCallRecoveryContext({
          meetingId,
          preferredMicEnabled: micEnabledRef.current,
          preferredCameraEnabled: false,
          savedAt: Date.now(),
        });
        void sendSignal("media-state", {
          micEnabled: micEnabledRef.current,
          cameraEnabled: false,
          isScreenSharing: false,
        });
      }
      return;
    }

    const liveVideoTracks = stream
      ? stream.getVideoTracks().filter((t) => t.readyState === "live")
      : [];

    if (liveVideoTracks.length > 0) {
      liveVideoTracks.forEach((track) => {
        track.enabled = true;
      });
      setMediaError(null);
      cameraEnabledRef.current = true;
      setCameraEnabled(true);
      if (hasJoinedRef.current) {
        saveCallRecoveryContext({
          meetingId,
          preferredMicEnabled: micEnabledRef.current,
          preferredCameraEnabled: true,
          savedAt: Date.now(),
        });
        void sendSignal("media-state", {
          micEnabled: micEnabledRef.current,
          cameraEnabled: true,
          isScreenSharing: false,
        });
      }
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMediaError("Your browser does not support camera access.");
      return;
    }

    try {
      setMediaError(null);
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newVideoTrack = videoStream.getVideoTracks()[0];
      if (!newVideoTrack) {
        setMediaError("No camera video track available.");
        return;
      }

      const existingAudioTracks = stream
        ? stream.getAudioTracks().filter((t) => t.readyState === "live")
        : [];
      if (stream) {
        stream.getVideoTracks().forEach((oldTrack) => {
          oldTrack.stop();
        });
      }

      const nextStream = new MediaStream([
        ...existingAudioTracks,
        newVideoTrack,
      ]);
      localStreamRef.current = nextStream;
      setLocalStream(nextStream);

      await replaceTrackAcrossPeers("video", newVideoTrack, nextStream);

      cameraEnabledRef.current = true;
      setCameraEnabled(true);
      if (hasJoinedRef.current) {
        saveCallRecoveryContext({
          meetingId,
          preferredMicEnabled: micEnabledRef.current,
          preferredCameraEnabled: true,
          savedAt: Date.now(),
        });
        void sendSignal("media-state", {
          micEnabled: micEnabledRef.current,
          cameraEnabled: true,
          isScreenSharing: false,
        });
      }
    } catch (err: unknown) {
      const domErr = err as { name?: string; message?: string };
      if (
        domErr?.name === "NotAllowedError" ||
        domErr?.name === "PermissionDeniedError"
      ) {
        setMediaError(
          "Camera permission was denied. Please allow camera access and try again."
        );
      } else if (
        domErr?.name === "NotFoundError" ||
        domErr?.name === "DevicesNotFoundError"
      ) {
        setMediaError("No camera device was found.");
      } else if (
        domErr?.name === "NotReadableError" ||
        domErr?.name === "TrackStartError"
      ) {
        setMediaError("Your camera is currently in use by another application.");
      } else {
        setMediaError(domErr?.message || "Could not re-enable camera.");
      }
    }
  }, [meetingId, replaceTrackAcrossPeers, sendSignal]);

  const switchMicrophone = useCallback(
    async (deviceId: string) => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setDeviceError("Audio device switching is not supported in this browser.");
        return;
      }
      try {
        setDeviceError(null);
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: buildSupportedAudioConstraints(deviceId),
          video: false,
        });
        const newAudioTrack = audioStream.getAudioTracks()[0];
        if (!newAudioTrack) {
          setDeviceError("Selected microphone could not produce an audio stream.");
          return;
        }
        newAudioTrack.enabled = micEnabledRef.current;

        const currentStream = localStreamRef.current;
        const videoTracks = currentStream
          ? currentStream.getVideoTracks().filter((t) => t.readyState === "live")
          : [];
        if (currentStream) {
          currentStream.getAudioTracks().forEach((oldTrack) => oldTrack.stop());
        }

        const nextStream = new MediaStream([newAudioTrack, ...videoTracks]);
        localStreamRef.current = nextStream;
        setLocalStream(nextStream);
        selectedAudioInputRef.current = deviceId;
        setSelectedAudioInputId(deviceId);

        await replaceTrackAcrossPeers("audio", newAudioTrack, nextStream);
        showModerationNotice("Switched microphone.");
      } catch (err: unknown) {
        const domErr = err as { name?: string; message?: string };
        setDeviceError(
          domErr?.name === "NotAllowedError"
            ? "Microphone permission denied for the selected device."
            : domErr?.message || "Unable to switch microphone device."
        );
      }
    },
    [replaceTrackAcrossPeers, showModerationNotice]
  );

  const switchCamera = useCallback(
    async (deviceId?: string, nextFacingMode?: "user" | "environment") => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setDeviceError("Camera switching is not supported in this browser.");
        return;
      }
      try {
        setDeviceError(null);
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: buildVideoTrackConstraints({
            deviceId: deviceId || undefined,
            facingMode: deviceId ? undefined : nextFacingMode || cameraFacingMode,
          }),
          audio: false,
        });
        const newVideoTrack = videoStream.getVideoTracks()[0];
        if (!newVideoTrack) {
          setDeviceError("Selected camera could not produce a video stream.");
          return;
        }
        newVideoTrack.enabled = cameraEnabledRef.current;

        const resolvedId = newVideoTrack.getSettings?.().deviceId || deviceId || "";
        if (resolvedId) {
          selectedVideoInputRef.current = resolvedId;
          setSelectedVideoInputId(resolvedId);
        }
        if (nextFacingMode) {
          setCameraFacingMode(nextFacingMode);
        }

        if (isScreenSharingRef.current) {
          if (cameraTrackBackupRef.current) {
            cameraTrackBackupRef.current.stop();
          }
          cameraTrackBackupRef.current = newVideoTrack;
          showModerationNotice("Camera updated (will apply when screen sharing ends).");
          return;
        }

        const currentStream = localStreamRef.current;
        const audioTracks = currentStream
          ? currentStream.getAudioTracks().filter((t) => t.readyState === "live")
          : [];
        if (currentStream) {
          currentStream.getVideoTracks().forEach((oldTrack) => oldTrack.stop());
        }

        const nextStream = new MediaStream([...audioTracks, newVideoTrack]);
        localStreamRef.current = nextStream;
        setLocalStream(nextStream);

        await replaceTrackAcrossPeers("video", newVideoTrack, nextStream);
        showModerationNotice("Switched camera.");
      } catch (err: unknown) {
        const domErr = err as { name?: string; message?: string };
        setDeviceError(
          domErr?.name === "NotAllowedError"
            ? "Camera permission denied for the selected device."
            : domErr?.message || "Unable to switch camera device."
        );
      }
    },
    [cameraFacingMode, replaceTrackAcrossPeers, showModerationNotice]
  );

  const flipCamera = useCallback(async () => {
    const nextMode: "user" | "environment" =
      cameraFacingMode === "user" ? "environment" : "user";
    await switchCamera(undefined, nextMode);
  }, [cameraFacingMode, switchCamera]);

  const switchAudioOutput = useCallback((deviceId: string) => {
    setDeviceError(null);
    setSelectedAudioOutputId(deviceId);
  }, []);

  const toggleRaiseHand = useCallback(async () => {
    const user = auth.currentUser;
    if (!user || !hasJoinedRef.current) return;
    const nextRaised = !handRaised;
    setHandRaised(nextRaised);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: nextRaised ? "raise-hand" : "lower-hand",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setHandRaised(!nextRaised);
        showModerationNotice(data?.error || "Could not update raised hand.");
        return;
      }
      if (data?.meeting) {
        syncMeetingState(data.meeting);
      }
    } catch {
      setHandRaised(!nextRaised);
    }
  }, [handRaised, meetingId, showModerationNotice, syncMeetingState]);

  const performModeration = useCallback(
    async (
      action: ModerationAction,
      targetUid?: string | null,
      permissions?: Partial<CoHostPermissions>,
      enabled?: boolean
    ): Promise<{ ok: boolean; error?: string }> => {
      const user = auth.currentUser;
      if (!user) return { ok: false, error: "Authentication required." };

      try {
        const token = await user.getIdToken();
        idTokenRef.current = token;
        const res = await fetch(
          `/api/calls/${encodeURIComponent(meetingId)}/moderate`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              action,
              targetUid: targetUid || undefined,
              permissions,
              enabled,
            }),
          }
        );

        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const msg = data?.error || "Moderation request failed.";
          showModerationNotice(msg);
          return { ok: false, error: msg };
        }

        if (data?.meeting) {
          syncMeetingState(data.meeting);
        }
        return { ok: true };
      } catch {
        const msg = "Network error while performing moderation action.";
        showModerationNotice(msg);
        return { ok: false, error: msg };
      }
    },
    [meetingId, showModerationNotice, syncMeetingState]
  );

  const sendChatMessage = useCallback(
    async (text: string): Promise<{ ok: boolean; error?: string }> => {
      const user = auth.currentUser;
      if (!user) return { ok: false, error: "Please sign in to chat." };

      try {
        const token = await user.getIdToken();
        const res = await fetch(
          `/api/calls/${encodeURIComponent(meetingId)}/chat`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ text }),
          }
        );
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: data?.error || "Failed to send message." };
        }
        if (data?.message) {
          appendChatMessage(data.message);
        }
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error while sending message." };
      }
    },
    [appendChatMessage, meetingId]
  );

  const uploadChatFile = useCallback(
    async (
      file: File,
      caption?: string,
      onProgress?: (pct: number) => void
    ): Promise<{ ok: boolean; error?: string }> => {
      const user = auth.currentUser;
      if (!user) return { ok: false, error: "Please sign in to share files." };

      const token = await user.getIdToken();
      return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open(
          "POST",
          `/api/calls/${encodeURIComponent(meetingId)}/chat/upload`
        );
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.setRequestHeader("x-session-id", getOrInitSessionId());
        xhr.setRequestHeader("x-device-id", getOrInitDeviceId());

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && onProgress) {
            onProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };

        xhr.onload = () => {
          let parsed: { message?: CallChatMessage; error?: string } | null =
            null;
          try {
            parsed = JSON.parse(xhr.responseText);
          } catch {
            // ignore
          }
          if (xhr.status >= 200 && xhr.status < 300 && parsed?.message) {
            appendChatMessage(parsed.message);
            resolve({ ok: true });
          } else {
            resolve({
              ok: false,
              error: parsed?.error || "File upload failed.",
            });
          }
        };

        xhr.onerror = () => {
          resolve({ ok: false, error: "Network error during file upload." });
        };

        const formData = new FormData();
        formData.append("file", file);
        if (caption?.trim()) {
          formData.append("caption", caption.trim());
        }
        xhr.send(formData);
      });
    },
    [appendChatMessage, meetingId]
  );

  const setChatPanelOpenState = useCallback((open: boolean) => {
    isChatOpenRef.current = open;
    if (open) {
      setUnreadChatCount(0);
    }
  }, []);

  // Real-time speaking detection across local & remote audio streams
  useEffect(() => {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return;

    const monitors: Array<{
      uid: string;
      analyser: AnalyserNode;
      data: Uint8Array<ArrayBuffer>;
      source: MediaStreamAudioSourceNode;
    }> = [];

    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    const myUid = auth.currentUser?.uid;
    if (
      myUid &&
      localStream &&
      micEnabled &&
      localStream
        .getAudioTracks()
        .some((t) => t.readyState === "live" && t.enabled)
    ) {
      try {
        const source = ctx.createMediaStreamSource(localStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        monitors.push({
          uid: myUid,
          analyser,
          data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
          source,
        });
      } catch {
        // Ignore unsupported audio track
      }
    }

    for (const peer of remotePeers) {
      if (
        peer.stream &&
        peer.micEnabled &&
        peer.stream.getAudioTracks().some((t) => t.readyState === "live")
      ) {
        try {
          const source = ctx.createMediaStreamSource(peer.stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          monitors.push({
            uid: peer.uid,
            analyser,
            data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
            source,
          });
        } catch {
          // Ignore unsupported stream
        }
      }
    }

    if (monitors.length === 0) {
      setSpeakingUids({});
      void ctx.close().catch(() => {});
      return;
    }

    const interval = setInterval(() => {
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const next: Record<string, boolean> = {};
      for (const m of monitors) {
        m.analyser.getByteFrequencyData(m.data);
        let sum = 0;
        for (let i = 0; i < m.data.length; i++) {
          sum += m.data[i];
        }
        const avg = sum / m.data.length;
        if (avg >= SPEAKING_THRESHOLD) {
          next[m.uid] = true;
        }
      }

      setSpeakingUids((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev[k])
        ) {
          return prev;
        }
        return next;
      });
    }, 160);

    return () => {
      clearInterval(interval);
      for (const m of monitors) {
        try {
          m.source.disconnect();
        } catch {
          // Ignore
        }
      }
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, [localStream, micEnabled, remotePeers]);

  // Periodic heartbeat to keep participant record fresh & detect removal promptly
  useEffect(() => {
    if (
      connectionStatus !== "connecting" &&
      connectionStatus !== "connected" &&
      connectionStatus !== "reconnecting" &&
      connectionStatus !== "unstable"
    ) {
      return;
    }

    const interval = setInterval(async () => {
      if (!hasJoinedRef.current) return;
      const user = auth.currentUser;
      if (!user) return;
      try {
        const token = await user.getIdToken();
        idTokenRef.current = token;
        const res = await fetch(`/api/calls/${encodeURIComponent(meetingId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: "heartbeat" }),
        });
        if (res.status === 403 && hasJoinedRef.current) {
          const data = await res.json().catch(() => null);
          hasJoinedRef.current = false;
          clearCallRecoveryContext();
          sseAbortRef.current?.abort();
          cleanupMediaAndPeers();
          setCallError(data?.error || "You are no longer in this meeting.");
          setConnectionStatus("removed");
        } else if (res.status === 410 || res.status === 404) {
          hasJoinedRef.current = false;
          clearCallRecoveryContext();
          sseAbortRef.current?.abort();
          cleanupMediaAndPeers();
          setConnectionStatus("ended");
        }
      } catch {
        // Ignore transient network error
      }
    }, HEARTBEAT_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [cleanupMediaAndPeers, connectionStatus, meetingId]);

  // Real-time network statistics & adaptive video quality via RTCPeerConnection.getStats()
  useEffect(() => {
    if (pcsRef.current.size === 0 && remotePeers.length === 0) {
      setNetworkStats({
        quality: "unknown",
        rttMs: null,
        packetLossPct: null,
        jitterMs: null,
        availableBitrateKbps: null,
        fps: null,
        bandwidthTier: bandwidthTierRef.current,
        updatedAt: Date.now(),
      });
      return;
    }

    const interval = setInterval(async () => {
      if (pcsRef.current.size === 0) return;

      const rtts: number[] = [];
      const losses: number[] = [];
      const jitters: number[] = [];
      const bitrates: number[] = [];
      const fpsList: number[] = [];

      for (const [peerUid, pc] of pcsRef.current.entries()) {
        if (pc.connectionState !== "connected" && pc.iceConnectionState !== "connected") {
          continue;
        }
        try {
          const stats = await pc.getStats();
          const prev = prevStatsRef.current.get(peerUid);
          let nextBytesSent = prev?.bytesSent ?? 0;
          let nextPacketsLost = prev?.packetsLost ?? 0;
          let nextPacketsReceived = prev?.packetsReceived ?? 0;
          let maxTimestamp = prev?.timestamp ?? 0;

          stats.forEach((report) => {
            if (
              report.type === "candidate-pair" &&
              (report as RTCIceCandidatePairStats).state === "succeeded"
            ) {
              const pair = report as RTCIceCandidatePairStats & {
                currentRoundTripTime?: number;
                availableOutgoingBitrate?: number;
              };
              if (typeof pair.currentRoundTripTime === "number") {
                rtts.push(Math.round(pair.currentRoundTripTime * 1000));
              }
              if (typeof pair.availableOutgoingBitrate === "number") {
                bitrates.push(Math.round(pair.availableOutgoingBitrate / 1000));
              }
            } else if (
              report.type === "outbound-rtp" &&
              (report as RTCOutboundRtpStreamStats).kind === "video"
            ) {
              const out = report as RTCOutboundRtpStreamStats;
              if (typeof out.framesPerSecond === "number") {
                fpsList.push(Math.round(out.framesPerSecond));
              }
              if (typeof out.bytesSent === "number") {
                nextBytesSent = out.bytesSent;
                maxTimestamp = Math.max(maxTimestamp, out.timestamp);
                if (prev && out.timestamp > prev.timestamp && out.bytesSent >= prev.bytesSent) {
                  const kbps = Math.round(
                    ((out.bytesSent - prev.bytesSent) * 8) /
                      (out.timestamp - prev.timestamp)
                  );
                  if (kbps > 0) bitrates.push(kbps);
                }
              }
            } else if (report.type === "inbound-rtp") {
              const inp = report as RTCInboundRtpStreamStats;
              if (typeof inp.jitter === "number") {
                jitters.push(Math.round(inp.jitter * 1000));
              }
              if (
                typeof inp.packetsLost === "number" &&
                typeof inp.packetsReceived === "number"
              ) {
                nextPacketsLost = inp.packetsLost;
                nextPacketsReceived = inp.packetsReceived;
                if (prev) {
                  const dLost = Math.max(0, inp.packetsLost - prev.packetsLost);
                  const dRecv = Math.max(0, inp.packetsReceived - prev.packetsReceived);
                  const total = dLost + dRecv;
                  if (total > 0) {
                    losses.push(Number(((dLost / total) * 100).toFixed(1)));
                  }
                }
              }
            }
          });

          prevStatsRef.current.set(peerUid, {
            timestamp: maxTimestamp || Date.now(),
            bytesSent: nextBytesSent,
            packetsLost: nextPacketsLost,
            packetsReceived: nextPacketsReceived,
          });
        } catch {
          // Ignore transient stats error
        }
      }

      const avg = (arr: number[]) =>
        arr.length > 0
          ? Number(
              (arr.reduce((sum, n) => sum + n, 0) / arr.length).toFixed(1)
            )
          : null;

      const rttMs = avg(rtts);
      const packetLossPct = avg(losses);
      const jitterMs = avg(jitters);
      const availableBitrateKbps = avg(bitrates);
      const fps = avg(fpsList);

      const quality = evaluateNetworkQuality({
        rttMs,
        packetLossPct,
        jitterMs,
        availableBitrateKbps,
      });

      const step = computeNextBandwidthTier({
        currentTier: bandwidthTierRef.current,
        quality,
        consecutivePoor: tierCountersRef.current.poor,
        consecutiveAverage: tierCountersRef.current.average,
        consecutiveGood: tierCountersRef.current.good,
      });
      tierCountersRef.current = {
        poor: step.consecutivePoor,
        average: step.consecutiveAverage,
        good: step.consecutiveGood,
      };

      if (step.nextTier !== bandwidthTierRef.current) {
        bandwidthTierRef.current = step.nextTier;
        const profile = VIDEO_ENCODING_PROFILES[step.nextTier];
        pcsRef.current.forEach((pc) => {
          void applyVideoEncodingProfileToPc(pc, profile);
        });
      }

      if (mountedRef.current) {
        setNetworkStats({
          quality,
          rttMs,
          packetLossPct,
          jitterMs,
          availableBitrateKbps,
          fps,
          bandwidthTier: bandwidthTierRef.current,
          updatedAt: Date.now(),
        });
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [applyVideoEncodingProfileToPc, remotePeers.length]);

  // Network online/offline listeners + media devicechange listener
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!window.navigator.onLine);

    const handleOffline = () => {
      setIsOffline(true);
      if (hasJoinedRef.current) {
        setConnectionStatus("reconnecting");
        setCallError("Network connection lost. Waiting to reconnect...");
      }
    };

    const handleOnline = () => {
      setIsOffline(false);
      if (hasJoinedRef.current) {
        setCallError("Network restored. Reconnecting media and signaling...");
        void retryConnection();
      }
    };

    const handleDeviceChange = () => {
      void refreshMediaDevices();
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    navigator.mediaDevices?.addEventListener?.(
      "devicechange",
      handleDeviceChange
    );

    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      navigator.mediaDevices?.removeEventListener?.(
        "devicechange",
        handleDeviceChange
      );
    };
  }, [refreshMediaDevices, retryConnection]);

  // Client-side composite recording (canvas grid + WebAudio mix -> MediaRecorder -> Cloudinary)
  const uploadRecordingBlob = useCallback(
    async (
      blob: Blob,
      startedAtIso: string,
      durationSeconds: number
    ): Promise<boolean> => {
      const user = auth.currentUser;
      if (!user) return false;
      const token = await user.getIdToken();

      return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open(
          "POST",
          `/api/calls/${encodeURIComponent(meetingId)}/recordings`
        );
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.setRequestHeader("x-session-id", getOrInitSessionId());
        xhr.setRequestHeader("x-device-id", getOrInitDeviceId());

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && mountedRef.current) {
            setRecordingUploadProgress(
              Math.round((ev.loaded / ev.total) * 100)
            );
          }
        };

        xhr.onload = () => {
          if (mountedRef.current) {
            setRecordingUploadProgress(null);
          }
          let parsed: { recording?: CallRecordingItem; error?: string } | null =
            null;
          try {
            parsed = JSON.parse(xhr.responseText);
          } catch {
            // ignore
          }
          if (xhr.status >= 200 && xhr.status < 300 && parsed?.recording) {
            if (mountedRef.current) {
              const rec = parsed.recording;
              setRecordings((prev) => [rec, ...prev]);
              showModerationNotice("Meeting recording saved.");
            }
            resolve(true);
          } else {
            if (mountedRef.current) {
              setRecordingError(
                parsed?.error || "Failed to save meeting recording."
              );
            }
            resolve(false);
          }
        };

        xhr.onerror = () => {
          if (mountedRef.current) {
            setRecordingUploadProgress(null);
            setRecordingError("Network error while uploading recording.");
          }
          resolve(false);
        };

        const formData = new FormData();
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        formData.append(
          "recording",
          new File([blob], `meeting-${meetingId}.${ext}`, {
            type: blob.type || "video/webm",
          })
        );
        formData.append("startedAt", startedAtIso);
        formData.append("durationSeconds", String(Math.max(1, durationSeconds)));
        formData.append(
          "title",
          meetingStateRef.current?.title || `Streamly Meeting (${meetingId})`
        );
        xhr.send(formData);
      });
    },
    [meetingId, showModerationNotice]
  );

  const startRecording = useCallback(async () => {
    if (isLocalRecorderActive || mediaRecorderRef.current?.state === "recording") {
      return;
    }
    const mimeType = pickSupportedRecordingMimeType();
    if (typeof MediaRecorder === "undefined" || !mimeType) {
      setRecordingError(
        "This browser does not support WebM/MP4 MediaRecorder capture."
      );
      return;
    }

    setRecordingError(null);
    const modRes = await performModeration("start-recording");
    if (!modRes.ok) {
      setRecordingError(modRes.error || "Not authorized to record this meeting.");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) {
      setRecordingError("Unable to initialize recording canvas.");
      await performModeration("stop-recording");
      return;
    }

    const videoElements = new Map<
      string,
      { video: HTMLVideoElement; streamId: string }
    >();
    const AudioCtx = getAudioContextConstructor();
    const audioCtx = AudioCtx ? new AudioCtx() : null;
    const audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;
    const connectedAudioIds = new Set<string>();
    if (audioCtx) {
      recordingAudioCtxRef.current = audioCtx;
    }

    const syncSources = () => {
      const desired = new Map<
        string,
        { stream: MediaStream; label: string; isLocal: boolean }
      >();
      if (localStreamRef.current) {
        desired.set("local", {
          stream: localStreamRef.current,
          label: "You",
          isLocal: true,
        });
      }
      remoteStreamsRef.current.forEach((stream, uid) => {
        const peerName =
          meetingStateRef.current?.participants.find((p) => p.uid === uid)?.name ||
          "Participant";
        desired.set(uid, { stream, label: peerName, isLocal: false });
      });

      for (const [key, entry] of videoElements.entries()) {
        if (!desired.has(key)) {
          entry.video.srcObject = null;
          videoElements.delete(key);
        }
      }

      for (const [key, info] of desired.entries()) {
        const existing = videoElements.get(key);
        if (!existing || existing.streamId !== info.stream.id) {
          const videoEl = existing?.video || document.createElement("video");
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.autoplay = true;
          videoEl.srcObject = info.stream;
          void videoEl.play().catch(() => {});
          videoElements.set(key, { video: videoEl, streamId: info.stream.id });
        }

        if (audioCtx && audioDest) {
          for (const track of info.stream.getAudioTracks()) {
            const trackKey = `${key}:${track.id}`;
            if (track.readyState === "live" && !connectedAudioIds.has(trackKey)) {
              try {
                const src = audioCtx.createMediaStreamSource(
                  new MediaStream([track])
                );
                src.connect(audioDest);
                connectedAudioIds.add(trackKey);
              } catch {
                // Ignore unsupported audio track
              }
            }
          }
        }
      }
      return desired;
    };

    recordingCanvasTimerRef.current = setInterval(() => {
      const desired = syncSources();
      ctx2d.fillStyle = "#09090b";
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);

      const entries = Array.from(desired.entries());
      const count = entries.length;
      if (count > 0) {
        const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
        const rows = Math.ceil(count / cols);
        const cellW = Math.floor(canvas.width / cols);
        const cellH = Math.floor(canvas.height / rows);

        entries.forEach(([key, info], idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = col * cellW;
          const y = row * cellH;
          const vEntry = videoElements.get(key);

          ctx2d.fillStyle = "#18181b";
          ctx2d.fillRect(x + 4, y + 4, cellW - 8, cellH - 8);

          if (vEntry && vEntry.video.readyState >= 2 && vEntry.video.videoWidth > 0) {
            ctx2d.drawImage(vEntry.video, x + 4, y + 4, cellW - 8, cellH - 8);
          }

          ctx2d.fillStyle = "rgba(0,0,0,0.65)";
          ctx2d.fillRect(x + 12, y + cellH - 36, Math.min(220, cellW - 24), 24);
          ctx2d.fillStyle = "#ffffff";
          ctx2d.font = "600 13px sans-serif";
          ctx2d.fillText(info.label.slice(0, 24), x + 20, y + cellH - 19);
        });
      }

      // Subtle REC watermark
      ctx2d.fillStyle = "rgba(220,38,38,0.9)";
      ctx2d.fillRect(canvas.width - 96, 16, 80, 28);
      ctx2d.fillStyle = "#ffffff";
      ctx2d.font = "bold 13px sans-serif";
      ctx2d.fillText("REC", canvas.width - 66, 35);
    }, 50);

    syncSources();
    const canvasStream = canvas.captureStream(20);
    const combinedTracks: MediaStreamTrack[] = [
      ...canvasStream.getVideoTracks(),
      ...(audioDest ? audioDest.stream.getAudioTracks() : []),
    ];
    const combinedStream = new MediaStream(combinedTracks);
    recordingStreamRef.current = combinedStream;
    recordingChunksRef.current = [];
    recordingMimeRef.current = mimeType;
    recordingStartedAtRef.current = new Date().toISOString();

    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 1_500_000,
    });
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordingChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      videoElements.forEach((entry) => {
        entry.video.srcObject = null;
      });
      videoElements.clear();
      cleanupRecordingResources();
      if (mountedRef.current) {
        setIsLocalRecorderActive(false);
      }

      const chunks = recordingChunksRef.current;
      recordingChunksRef.current = [];
      const startedIso =
        recordingStartedAtRef.current || new Date().toISOString();
      const durationSec = Math.max(
        1,
        Math.round((Date.now() - Date.parse(startedIso)) / 1000)
      );

      await performModeration("stop-recording").catch(() => {});

      if (chunks.length > 0) {
        const blob = new Blob(chunks, {
          type: recordingMimeRef.current.split(";")[0] || "video/webm",
        });
        await uploadRecordingBlob(blob, startedIso, durationSec);
      }
    };

    recorder.onerror = () => {
      setRecordingError("Recording encountered a browser media error.");
    };

    recorder.start(1000);
    setIsLocalRecorderActive(true);
  }, [
    cleanupRecordingResources,
    isLocalRecorderActive,
    performModeration,
    uploadRecordingBlob,
  ]);

  const acceptRecordingConsent = useCallback(() => {
    setAcceptedRecordingId(
      meetingStateRef.current?.activeRecordingId || "active"
    );
  }, []);

  const recordingConsentAccepted =
    !meetingState?.isRecording ||
    meetingState.recordingByUid === auth.currentUser?.uid ||
    acceptedRecordingId === (meetingState.activeRecordingId || "active");

  // Call duration timer while connected
  useEffect(() => {
    if (
      connectionStatus !== "connected" &&
      connectionStatus !== "reconnecting" &&
      connectionStatus !== "unstable"
    ) {
      return;
    }
    const interval = setInterval(() => {
      setCallDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [connectionStatus]);

  // Cleanup on pagehide / unmount (preserve refresh recovery hint!)
  useEffect(() => {
    mountedRef.current = true;
    const handlePageHide = () => {
      void leaveCall(false, true);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      mountedRef.current = false;
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      window.removeEventListener("pagehide", handlePageHide);
      void leaveCall(false, true);
    };
  }, [leaveCall]);

  return {
    localStream,
    micEnabled,
    cameraEnabled,
    isScreenSharing,
    handRaised,
    mediaError,
    permissionLoading,
    connectionStatus,
    reconnectAttempt,
    reconnectError,
    isOffline,
    remotePeers,
    meetingState,
    speakingUids,
    callDurationSeconds,
    callError,
    moderationNotice,
    chatMessages,
    unreadChatCount,
    audioInputs,
    videoInputs,
    audioOutputs,
    selectedAudioInputId,
    selectedVideoInputId,
    selectedAudioOutputId,
    cameraFacingMode,
    supportsAudioOutputSelection,
    deviceError,
    networkStats,
    recordings,
    isLocalRecorderActive,
    recordingUploadProgress,
    recordingError,
    recordingConsentAccepted,
    requestLocalMedia,
    joinCall,
    leaveCall,
    retryConnection,
    toggleMic,
    toggleCamera,
    switchMicrophone,
    switchCamera,
    flipCamera,
    switchAudioOutput,
    refreshMediaDevices,
    startScreenShare,
    stopScreenShare,
    toggleRaiseHand,
    performModeration,
    sendChatMessage,
    uploadChatFile,
    setChatPanelOpenState,
    startRecording,
    stopRecording,
    loadRecordings,
    acceptRecordingConsent,
  };
}
