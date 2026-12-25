"use client";

import React, { useState } from "react";
import { auth } from "@/lib/firebase";
import { formatCallDuration } from "@/lib/calls";
import { formatBytes } from "@/lib/call-files";
import type { NetworkStatsSummary } from "@/lib/call-quality";
import type { CallRecordingItem, MediaDeviceOption } from "@/lib/useVideoCall";

interface DeviceAndRecordingPanelProps {
  audioInputs: MediaDeviceOption[];
  videoInputs: MediaDeviceOption[];
  audioOutputs: MediaDeviceOption[];
  selectedAudioInputId: string;
  selectedVideoInputId: string;
  selectedAudioOutputId: string;
  supportsAudioOutputSelection: boolean;
  deviceError: string | null;
  networkStats: NetworkStatsSummary;
  canRecordMeeting: boolean;
  isMeetingRecording: boolean;
  isLocalRecorderActive: boolean;
  recordingByName: string | null;
  recordingUploadProgress: number | null;
  recordingError: string | null;
  recordings: CallRecordingItem[];
  onSwitchMicrophone: (deviceId: string) => Promise<void>;
  onSwitchCamera: (deviceId: string) => Promise<void>;
  onFlipCamera: () => Promise<void>;
  onSwitchAudioOutput: (deviceId: string) => void;
  onRefreshDevices: () => Promise<void>;
  onStartRecording: () => Promise<void>;
  onStopRecording: () => Promise<void>;
  onClose?: () => void;
}

export default function DeviceAndRecordingPanel({
  audioInputs,
  videoInputs,
  audioOutputs,
  selectedAudioInputId,
  selectedVideoInputId,
  selectedAudioOutputId,
  supportsAudioOutputSelection,
  deviceError,
  networkStats,
  canRecordMeeting,
  isMeetingRecording,
  isLocalRecorderActive,
  recordingByName,
  recordingUploadProgress,
  recordingError,
  recordings,
  onSwitchMicrophone,
  onSwitchCamera,
  onFlipCamera,
  onSwitchAudioOutput,
  onRefreshDevices,
  onStartRecording,
  onStopRecording,
  onClose,
}: DeviceAndRecordingPanelProps) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const qualityStyle =
    networkStats.quality === "good"
      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
      : networkStats.quality === "average"
        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
        : networkStats.quality === "poor"
          ? "bg-red-500/15 text-red-600 dark:text-red-400"
          : "bg-zinc-500/15 text-zinc-500 dark:text-zinc-400";

  const qualityLabel =
    networkStats.quality === "good"
      ? "Good"
      : networkStats.quality === "average"
        ? "Average"
        : networkStats.quality === "poor"
          ? "Poor"
          : "Measuring";

  async function handleDownloadRecording(rec: CallRecordingItem) {
    if (!rec.downloadUrl || downloadingId) return;
    const user = auth.currentUser;
    if (!user) return;
    setDownloadingId(rec.id);
    setDownloadError(null);

    try {
      const token = await user.getIdToken();
      const res = await fetch(rec.downloadUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setDownloadError(errData?.error || "Could not download recording.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      const ext = rec.mimeType === "video/mp4" ? "mp4" : "webm";
      anchor.download = `${rec.title.replace(/[^a-zA-Z0-9._-]+/g, "-")}.${ext}`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      setDownloadError("Network error while downloading recording.");
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <aside
      aria-label="Devices, network quality, and recordings"
      className="flex h-full max-h-[75vh] w-full flex-col rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/80 lg:max-h-[calc(100vh-14rem)]"
    >
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div>
          <h2 className="text-sm font-bold">Devices &amp; Recording</h2>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Audio/video gear, live telemetry, and recordings
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            Close
          </button>
        )}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
        {/* Device Switcher */}
        <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
              Media Devices
            </h3>
            <button
              type="button"
              onClick={() => void onRefreshDevices()}
              className="cursor-pointer text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              Refresh
            </button>
          </div>

          {deviceError && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
              {deviceError}
            </p>
          )}

          <div>
            <label
              htmlFor="call-mic-select"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Microphone (Echo &amp; noise suppression enabled)
            </label>
            <select
              id="call-mic-select"
              value={selectedAudioInputId}
              onChange={(e) => void onSwitchMicrophone(e.target.value)}
              disabled={audioInputs.length === 0}
              className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {audioInputs.length === 0 ? (
                <option value="">No microphones detected</option>
              ) : (
                audioInputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="call-cam-select"
                className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
              >
                Camera
              </label>
              <button
                type="button"
                onClick={() => void onFlipCamera()}
                disabled={videoInputs.length === 0}
                className="cursor-pointer text-[11px] font-semibold text-blue-600 hover:underline disabled:opacity-40 dark:text-blue-400"
              >
                Flip Front / Rear
              </button>
            </div>
            <select
              id="call-cam-select"
              value={selectedVideoInputId}
              onChange={(e) => void onSwitchCamera(e.target.value)}
              disabled={videoInputs.length === 0}
              className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {videoInputs.length === 0 ? (
                <option value="">No cameras detected</option>
              ) : (
                videoInputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="call-speaker-select"
              className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              Speaker / Audio Output
            </label>
            {supportsAudioOutputSelection ? (
              <select
                id="call-speaker-select"
                value={selectedAudioOutputId}
                onChange={(e) => onSwitchAudioOutput(e.target.value)}
                disabled={audioOutputs.length === 0}
                className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-900"
              >
                {audioOutputs.length === 0 ? (
                  <option value="">Default system speaker</option>
                ) : (
                  audioOutputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))
                )}
              </select>
            ) : (
              <p className="rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                Audio output selection is managed by your browser/OS.
              </p>
            )}
          </div>
        </section>

        {/* Live WebRTC Stats & Network Quality */}
        <section className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
              Connection Telemetry
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${qualityStyle}`}
            >
              {qualityLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">RTT</span>
              <p className="font-mono font-semibold">
                {networkStats.rttMs !== null ? `${networkStats.rttMs} ms` : "—"}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">
                Packet Loss
              </span>
              <p className="font-mono font-semibold">
                {networkStats.packetLossPct !== null
                  ? `${networkStats.packetLossPct}%`
                  : "—"}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">Jitter</span>
              <p className="font-mono font-semibold">
                {networkStats.jitterMs !== null
                  ? `${networkStats.jitterMs} ms`
                  : "—"}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">
                Video Tier
              </span>
              <p className="font-semibold capitalize">
                {networkStats.bandwidthTier}
                {networkStats.fps !== null ? ` (${networkStats.fps} fps)` : ""}
              </p>
            </div>
          </div>

          <p className="text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Media uses WebRTC DTLS-SRTP transport encryption and HTTPS signaling
            (not true end-to-end key-managed E2EE).
          </p>
        </section>

        {/* Meeting Recording */}
        <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
              Meeting Recording
            </h3>
            {(isMeetingRecording || isLocalRecorderActive) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-600/15 px-2 py-0.5 text-[10px] font-bold text-red-600 dark:text-red-400">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-600" />
                REC
              </span>
            )}
          </div>

          {canRecordMeeting ? (
            <div className="flex items-center gap-2">
              {isLocalRecorderActive ? (
                <button
                  type="button"
                  onClick={() => void onStopRecording()}
                  className="w-full cursor-pointer rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-700"
                >
                  Stop &amp; Save Recording
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isMeetingRecording || recordingUploadProgress !== null}
                  onClick={() => void onStartRecording()}
                  className="w-full cursor-pointer rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  {isMeetingRecording
                    ? `Recording active (${recordingByName || "Moderator"})`
                    : "Start Recording"}
                </button>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Only the meeting host or an authorized co-host can start recording.
            </p>
          )}

          {recordingUploadProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-600 dark:text-zinc-300">
                <span>Uploading recording...</span>
                <span>{recordingUploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${recordingUploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {(recordingError || downloadError) && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400">
              {recordingError || downloadError}
            </p>
          )}

          <p className="text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Recorded via browser MediaRecorder (canvas grid + mixed WebAudio)
            and stored on Cloudinary. Video frame capture may throttle if the
            recorder&apos;s browser tab is backgrounded.
          </p>

          {recordings.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                Saved Recordings ({recordings.length})
              </p>
              {recordings.map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold">
                      {rec.title}
                    </p>
                    <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                      {rec.ownerName} • {formatCallDuration(rec.durationSeconds)}{" "}
                      • {formatBytes(rec.sizeBytes)}
                    </p>
                  </div>
                  {rec.downloadUrl && (
                    <button
                      type="button"
                      disabled={downloadingId === rec.id}
                      onClick={() => void handleDownloadRecording(rec)}
                      className="shrink-0 cursor-pointer rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {downloadingId === rec.id ? "..." : "Download"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
