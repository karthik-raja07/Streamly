export type NetworkQualityLevel = "good" | "average" | "poor" | "unknown";
export type BandwidthTier = "high" | "medium" | "low";

export interface NetworkStatsMetrics {
  rttMs: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  availableBitrateKbps: number | null;
  fps: number | null;
}

export interface NetworkStatsSummary extends NetworkStatsMetrics {
  quality: NetworkQualityLevel;
  bandwidthTier: BandwidthTier;
  updatedAt: number;
}

export interface VideoEncodingProfile {
  tier: BandwidthTier;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
}

export const VIDEO_ENCODING_PROFILES: Record<BandwidthTier, VideoEncodingProfile> = {
  high: {
    tier: "high",
    maxBitrate: 1_200_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
  },
  medium: {
    tier: "medium",
    maxBitrate: 450_000,
    maxFramerate: 20,
    scaleResolutionDownBy: 1.5,
  },
  low: {
    tier: "low",
    maxBitrate: 160_000,
    maxFramerate: 12,
    scaleResolutionDownBy: 2.5,
  },
};

/**
 * Computes real connection quality from WebRTC `getStats()` metrics.
 * Returns `"unknown"` when no peer telemetry is available yet.
 */
export function evaluateNetworkQuality(
  metrics: Partial<NetworkStatsMetrics>
): NetworkQualityLevel {
  const { rttMs, packetLossPct, jitterMs, availableBitrateKbps } = metrics;
  const hasAnySignal =
    rttMs !== null && rttMs !== undefined ||
    packetLossPct !== null && packetLossPct !== undefined ||
    jitterMs !== null && jitterMs !== undefined ||
    availableBitrateKbps !== null && availableBitrateKbps !== undefined;

  if (!hasAnySignal) return "unknown";

  if (
    (typeof rttMs === "number" && rttMs >= 320) ||
    (typeof packetLossPct === "number" && packetLossPct >= 5) ||
    (typeof jitterMs === "number" && jitterMs >= 50) ||
    (typeof availableBitrateKbps === "number" &&
      availableBitrateKbps > 0 &&
      availableBitrateKbps < 220)
  ) {
    return "poor";
  }

  if (
    (typeof rttMs === "number" && rttMs >= 160) ||
    (typeof packetLossPct === "number" && packetLossPct >= 1.8) ||
    (typeof jitterMs === "number" && jitterMs >= 25) ||
    (typeof availableBitrateKbps === "number" &&
      availableBitrateKbps > 0 &&
      availableBitrateKbps < 650)
  ) {
    return "average";
  }

  return "good";
}

/**
 * Hysteresis controller to prevent rapid quality oscillation during brief spikes.
 * Requires sustained degraded or recovered samples before shifting sender encoding tier.
 */
export function computeNextBandwidthTier(params: {
  currentTier: BandwidthTier;
  quality: NetworkQualityLevel;
  consecutivePoor: number;
  consecutiveAverage: number;
  consecutiveGood: number;
}): {
  nextTier: BandwidthTier;
  consecutivePoor: number;
  consecutiveAverage: number;
  consecutiveGood: number;
} {
  let { consecutivePoor, consecutiveAverage, consecutiveGood } = params;

  if (params.quality === "poor") {
    consecutivePoor += 1;
    consecutiveAverage = 0;
    consecutiveGood = 0;
  } else if (params.quality === "average") {
    consecutiveAverage += 1;
    consecutivePoor = 0;
    consecutiveGood = 0;
  } else if (params.quality === "good") {
    consecutiveGood += 1;
    consecutivePoor = 0;
    consecutiveAverage = 0;
  }

  let nextTier = params.currentTier;

  if (params.quality === "poor" && consecutivePoor >= 2) {
    nextTier = "low";
  } else if (params.quality === "average" && consecutiveAverage >= 2) {
    if (params.currentTier === "high") {
      nextTier = "medium";
    }
  } else if (params.quality === "good" && consecutiveGood >= 3) {
    if (params.currentTier === "low") {
      nextTier = "medium";
      consecutiveGood = 0;
    } else if (params.currentTier === "medium") {
      nextTier = "high";
    }
  }

  return {
    nextTier,
    consecutivePoor,
    consecutiveAverage,
    consecutiveGood,
  };
}

/**
 * Builds browser-supported audio capture constraints without forcing unsupported flags.
 */
export function buildSupportedAudioConstraints(
  deviceId?: string | null
): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {};
  const supported =
    typeof navigator !== "undefined" &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getSupportedConstraints === "function"
      ? navigator.mediaDevices.getSupportedConstraints()
      : null;

  if (!supported || supported.echoCancellation !== false) {
    constraints.echoCancellation = true;
  }
  if (!supported || supported.noiseSuppression !== false) {
    constraints.noiseSuppression = true;
  }
  if (!supported || supported.autoGainControl !== false) {
    constraints.autoGainControl = true;
  }

  if (deviceId) {
    constraints.deviceId = { exact: deviceId };
  }

  return constraints;
}

export function buildVideoTrackConstraints(options?: {
  deviceId?: string | null;
  facingMode?: "user" | "environment";
}): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
  if (options?.deviceId) {
    constraints.deviceId = { exact: options.deviceId };
  } else if (options?.facingMode) {
    constraints.facingMode = { ideal: options.facingMode };
  }
  return constraints;
}

export const SUPPORTED_RECORDING_MIME_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
] as const;

export function pickSupportedRecordingMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const mime of SUPPORTED_RECORDING_MIME_TYPES) {
    if (
      typeof MediaRecorder.isTypeSupported !== "function" ||
      MediaRecorder.isTypeSupported(mime)
    ) {
      return mime;
    }
  }
  return null;
}

export const CALL_RECOVERY_STORAGE_KEY = "streamly_active_call_recovery";
const RECOVERY_TTL_MS = 4 * 60 * 60 * 1000;

export interface CallRecoveryContext {
  meetingId: string;
  preferredMicEnabled: boolean;
  preferredCameraEnabled: boolean;
  savedAt: number;
}

export function saveCallRecoveryContext(ctx: CallRecoveryContext): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CALL_RECOVERY_STORAGE_KEY, JSON.stringify(ctx));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadCallRecoveryContext(
  meetingId: string
): CallRecoveryContext | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(CALL_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CallRecoveryContext>;
    if (
      !parsed ||
      typeof parsed.meetingId !== "string" ||
      parsed.meetingId.toLowerCase() !== meetingId.toLowerCase() ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > RECOVERY_TTL_MS
    ) {
      return null;
    }
    return {
      meetingId: parsed.meetingId.toLowerCase(),
      preferredMicEnabled: parsed.preferredMicEnabled !== false,
      preferredCameraEnabled: parsed.preferredCameraEnabled !== false,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function clearCallRecoveryContext(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(CALL_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup failures
  }
}
