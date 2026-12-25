"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type StudioMode = "screen_recording" | "live_broadcast";
type RecordingState = "idle" | "capturing" | "recording" | "paused" | "stopped";

type Channel = {
  channelId: string;
  channelName: string;
};

interface StreamlyRecordingSession {
  screenStream: MediaStream;
  micStream: MediaStream | null;
  recorder: MediaRecorder;
  chunks: Blob[];
  startTime: number;
  title: string;
  description: string;
  category: string;
  isPaused: boolean;
  broadcastId?: string | null;
}

declare global {
  interface Window {
    __streamlyRecordingSession?: StreamlyRecordingSession | null;
  }
}

export default function StudioLivePage() {
  const [mode, setMode] = useState<StudioMode>("screen_recording");
  const [channel, setChannel] = useState<Channel | null>(null);
  const [loadingChannel, setLoadingChannel] = useState(true);

  // Screen Recording State
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [includeMic, setIncludeMic] = useState(true);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [recordedSizeMb, setRecordedSizeMb] = useState<string>("0");
  const [screenPermissionError, setScreenPermissionError] = useState<string | null>(null);

  // Saving / Uploading Screen Recording
  const [saveTitle, setSaveTitle] = useState("");
  const [saveDescription, setSaveDescription] = useState("");
  const [saveCategory, setSaveCategory] = useState("Technology");
  const [saveVisibility, setSaveVisibility] = useState<"public" | "private">("public");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSuccessId, setUploadSuccessId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Live Broadcast State
  const [streamTitle, setStreamTitle] = useState("");
  const [streamDescription, setStreamDescription] = useState("");
  const [streamCategory, setStreamCategory] = useState("Live");
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastId, setBroadcastId] = useState<string | null>(null);
  const [broadcastSeconds, setBroadcastSeconds] = useState(0);
  const [broadcastStarting, setBroadcastStarting] = useState(false);
  const [broadcastEnding, setBroadcastEnding] = useState(false);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);

  // References
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const recordedVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // 1. Verify channel ownership & check active live stream
  useEffect(() => {
    const unsub = auth.onAuthStateChanged(async (user) => {
      if (!user) {
        setChannel(null);
        setLoadingChannel(false);
        setIsBroadcasting(false);
        setBroadcastId(null);
        return;
      }

      try {
        const token = await user.getIdToken();
        const [channelRes, liveRes] = await Promise.all([
          fetch("/api/channels?mine=true", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }),
          fetch("/api/live/stream", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }),
        ]);

        if (channelRes.ok) {
          const data = await channelRes.json();
          if (data.channel) {
            setChannel(data.channel);
            setStreamTitle(`${data.channel.channelName} Live Session`);
          }
        }

        if (liveRes.ok) {
          const liveData = await liveRes.json();
          if (liveData.activeStream) {
            setIsBroadcasting(true);
            setBroadcastId(liveData.activeStream.streamId);
            if (liveData.activeStream.title) {
              setStreamTitle(liveData.activeStream.title);
            }
            if (liveData.activeStream.description) {
              setStreamDescription(liveData.activeStream.description);
            }
            if (liveData.activeStream.category) {
              setStreamCategory(liveData.activeStream.category);
            }
            if (liveData.activeStream.createdAt) {
              const elapsed = Math.max(
                0,
                Math.floor(
                  (Date.now() - new Date(liveData.activeStream.createdAt).getTime()) / 1000
                )
              );
              setBroadcastSeconds(elapsed);
            }
            setMode("live_broadcast");
          }
        }

        // Restore active in-browser screen recording session across page navigation
        if (
          typeof window !== "undefined" &&
          window.__streamlyRecordingSession &&
          window.__streamlyRecordingSession.recorder.state !== "inactive"
        ) {
          const session = window.__streamlyRecordingSession;
          screenStreamRef.current = session.screenStream;
          micStreamRef.current = session.micStream;
          mediaRecorderRef.current = session.recorder;
          recordedChunksRef.current = session.chunks;

          // Re-bind recorder callbacks to the newly mounted component
          session.recorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
              session.chunks.push(event.data);
              recordedChunksRef.current.push(event.data);
            }
          };

          session.recorder.onstop = () => {
            const chunks =
              session.chunks.length > 0 ? session.chunks : recordedChunksRef.current;
            const finalBlob = new Blob(chunks, { type: "video/webm" });
            setRecordedBlob(finalBlob);
            const url = URL.createObjectURL(finalBlob);
            setRecordedVideoUrl(url);
            setRecordedSizeMb((finalBlob.size / (1024 * 1024)).toFixed(2));
            setRecordingState("stopped");
            stopAllTracks();
            if (typeof window !== "undefined") {
              window.__streamlyRecordingSession = null;
            }
            if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
          };

          const elapsed = Math.max(0, Math.floor((Date.now() - session.startTime) / 1000));
          setRecordingSeconds(elapsed);
          setRecordingState(session.isPaused ? "paused" : "recording");
          setMode("screen_recording");
          if (session.broadcastId) {
            setBroadcastId(session.broadcastId);
            setIsBroadcasting(true);
          }

          if (!session.isPaused) {
            if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
            timerIntervalRef.current = setInterval(() => {
              setRecordingSeconds((prev) => prev + 1);
            }, 1000);
          }
        }
      } catch (err) {
        console.error("Check channel error:", err);
      } finally {
        setLoadingChannel(false);
      }
    });

    return () => unsub();
  }, []);

  // Format seconds to mm:ss or hh:mm:ss
  function formatSeconds(totalSecs: number) {
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    }
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  // Cleanup helper for screen/mic tracks
  function stopAllTracks() {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => track.stop());
      screenStreamRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    if (typeof window !== "undefined" && window.__streamlyRecordingSession) {
      window.__streamlyRecordingSession.screenStream?.getTracks().forEach((t) => t.stop());
      window.__streamlyRecordingSession.micStream?.getTracks().forEach((t) => t.stop());
    }
  }

  // Keep preview video stream attached whenever state/mode changes or on re-mount
  useEffect(() => {
    if (previewVideoRef.current && screenStreamRef.current) {
      previewVideoRef.current.srcObject = screenStreamRef.current;
    }
  }, [recordingState, mode]);

  // Clean up media tracks on component unmount ONLY IF NOT actively recording
  useEffect(() => {
    return () => {
      const isActivelyRecording =
        typeof window !== "undefined" &&
        window.__streamlyRecordingSession &&
        window.__streamlyRecordingSession.recorder.state !== "inactive";

      if (!isActivelyRecording) {
        stopAllTracks();
      }
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, []);

  // -------------------------------------------------------------
  // SCREEN RECORDING LOGIC
  // -------------------------------------------------------------
  async function startScreenShare() {
    setScreenPermissionError(null);

    try {
      stopAllTracks();

      // Request browser display media (Screen, Window, or Tab)
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: "monitor",
          frameRate: { ideal: 30, max: 60 },
        },
        audio: true, // System audio if user enables sharing
      });

      // Optionally capture microphone audio to combine with screen audio
      let combinedTracks = [...displayStream.getTracks()];
      if (includeMic) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          });
          micStreamRef.current = micStream;
          combinedTracks = [...combinedTracks, ...micStream.getAudioTracks()];
        } catch (micErr) {
          console.warn("Microphone not available, continuing with screen audio:", micErr);
        }
      }

      const unifiedStream = new MediaStream(combinedTracks);
      screenStreamRef.current = unifiedStream;

      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = unifiedStream;
      }

      setRecordingState("capturing");

      // Handle user clicking "Stop sharing" on the browser native banner
      displayStream.getVideoTracks()[0].onended = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
          stopRecording();
        } else {
          stopAllTracks();
          setRecordingState("idle");
        }
      };
    } catch (err: unknown) {
      const errorObj = err as { name?: string; message?: string };
      if (errorObj?.name === "NotAllowedError") {
        setScreenPermissionError("Screen sharing permission was canceled or denied.");
      } else {
        setScreenPermissionError(
          errorObj?.message || "Could not access screen sharing. Check browser permissions."
        );
      }
      setRecordingState("idle");
    }
  }

  function startRecording() {
    if (!screenStreamRef.current) return;

    recordedChunksRef.current = [];
    setRecordedBlob(null);
    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
    setRecordedVideoUrl(null);
    setUploadSuccessId(null);
    setUploadError(null);

    try {
      // Pick supported format
      let mimeType = "video/webm;codecs=vp9,opus";
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = "video/webm;codecs=vp8,opus";
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          mimeType = "video/webm";
        }
      }

      const recorder = new MediaRecorder(screenStreamRef.current, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const finalBlob = new Blob(recordedChunksRef.current, { type: "video/webm" });
        setRecordedBlob(finalBlob);
        const url = URL.createObjectURL(finalBlob);
        setRecordedVideoUrl(url);
        setRecordedSizeMb((finalBlob.size / (1024 * 1024)).toFixed(2));
        setRecordingState("stopped");
        stopAllTracks();
        if (typeof window !== "undefined") {
          window.__streamlyRecordingSession = null;
        }
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      };

      recorder.start(1000); // 1-second chunks
      setRecordingSeconds(0);
      setRecordingState("recording");

      // Save to window session for page-navigation persistence
      const today = new Date().toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

      if (typeof window !== "undefined") {
        window.__streamlyRecordingSession = {
          screenStream: screenStreamRef.current,
          micStream: micStreamRef.current,
          recorder,
          chunks: recordedChunksRef.current,
          startTime: Date.now(),
          title: `Screen Tutorial - ${today}`,
          description: "Educational screen recording created with Streamly Studio.",
          category: "Technology",
          isPaused: false,
          broadcastId: broadcastId || null,
        };
      }

      // Start timer
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);

      // Set default title for the recording
      setSaveTitle(`Screen Tutorial - ${today}`);
      setSaveDescription("Educational screen recording created with Streamly Studio.");

      // Auto-start live stream in MongoDB so the whole platform knows creator is live
      const user = auth.currentUser;
      if (user && !broadcastId) {
        user.getIdToken().then(async (token) => {
          try {
            const res = await fetch("/api/live/stream", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                title: `Live Screen Stream - ${today}`,
                description: "Live screen recording in progress on Streamly",
                category: "Technology",
              }),
            });
            if (res.ok) {
              const data = await res.json();
              if (data?.streamId) {
                setBroadcastId(data.streamId);
                setIsBroadcasting(true);
                if (typeof window !== "undefined" && window.__streamlyRecordingSession) {
                  window.__streamlyRecordingSession.broadcastId = data.streamId;
                }
                window.dispatchEvent(new CustomEvent("streamly:live-status-changed"));
              }
            }
          } catch (err) {
            console.warn("Could not start live stream for screen recording:", err);
          }
        });
      }
    } catch (err) {
      console.error("Failed to start MediaRecorder:", err);
      setScreenPermissionError("Failed to initialize screen recording engine.");
    }
  }

  function pauseRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.pause();
      setRecordingState("paused");
      if (typeof window !== "undefined" && window.__streamlyRecordingSession) {
        window.__streamlyRecordingSession.isPaused = true;
      }
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }
  }

  function resumeRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "paused") {
      mediaRecorderRef.current.resume();
      setRecordingState("recording");
      if (typeof window !== "undefined" && window.__streamlyRecordingSession) {
        window.__streamlyRecordingSession.isPaused = false;
      }
      timerIntervalRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    }
  }

  async function stopRecording() {
    const activeRecorder =
      mediaRecorderRef.current ||
      (typeof window !== "undefined" ? window.__streamlyRecordingSession?.recorder : null);

    const activeSession =
      typeof window !== "undefined" ? window.__streamlyRecordingSession : null;

    if (activeRecorder && activeRecorder.state !== "inactive") {
      activeRecorder.onstop = () => {
        const chunks =
          activeSession && activeSession.chunks.length > 0
            ? activeSession.chunks
            : recordedChunksRef.current;

        const finalBlob = new Blob(chunks, { type: "video/webm" });
        setRecordedBlob(finalBlob);
        const url = URL.createObjectURL(finalBlob);
        setRecordedVideoUrl(url);
        setRecordedSizeMb((finalBlob.size / (1024 * 1024)).toFixed(2));
        setRecordingState("stopped");
        stopAllTracks();
        if (typeof window !== "undefined") {
          window.__streamlyRecordingSession = null;
        }
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      };

      activeRecorder.stop();
    } else {
      const chunks =
        activeSession && activeSession.chunks.length > 0
          ? activeSession.chunks
          : recordedChunksRef.current;

      if (chunks.length > 0) {
        const finalBlob = new Blob(chunks, { type: "video/webm" });
        setRecordedBlob(finalBlob);
        const url = URL.createObjectURL(finalBlob);
        setRecordedVideoUrl(url);
        setRecordedSizeMb((finalBlob.size / (1024 * 1024)).toFixed(2));
      }
      setRecordingState("stopped");
      stopAllTracks();
      if (typeof window !== "undefined") {
        window.__streamlyRecordingSession = null;
      }
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }

    // If an active broadcast was linked to this recording session, end it in MongoDB
    const activeStreamId =
      broadcastId ||
      (typeof window !== "undefined" ? window.__streamlyRecordingSession?.broadcastId : null);

    if (activeStreamId || isBroadcasting) {
      try {
        const user = auth.currentUser;
        if (user) {
          const token = await user.getIdToken();
          await fetch("/api/live/stream", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ streamId: activeStreamId || undefined }),
          });
          setIsBroadcasting(false);
          setBroadcastId(null);
          window.dispatchEvent(new CustomEvent("streamly:live-status-changed"));
        }
      } catch (err) {
        console.error("End stream on stop recording error:", err);
      }
    }
  }

  function downloadRecording() {
    if (!recordedVideoUrl) return;
    const a = document.createElement("a");
    a.href = recordedVideoUrl;
    a.download = `streamly-recording-${Date.now()}.webm`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function uploadRecordingToStreamly() {
    if (!recordedBlob) return;
    if (!channel) {
      setUploadError("Please set up your channel before publishing.");
      return;
    }
    if (!saveTitle.trim()) {
      setUploadError("Please enter a title for this video.");
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setUploadError("Please sign in to publish this video.");
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);
    setUploadError(null);

    try {
      const token = await user.getIdToken();

      // Step 1: Request signature
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelId: channel.channelId,
          assetType: "video",
        }),
      });

      const signData = await signRes.json();
      if (!signRes.ok) {
        throw new Error(signData.error || "Failed to obtain upload authorization.");
      }

      // Step 2: Upload blob directly to Cloudinary
      const formData = new FormData();
      formData.append("file", recordedBlob, "screen-recording.webm");
      formData.append("api_key", signData.apiKey);
      formData.append("timestamp", String(signData.timestamp));
      formData.append("signature", signData.signature);
      formData.append("folder", signData.folder);

      const cloudUploadUrl = `https://api.cloudinary.com/v1_1/${signData.cloudName}/video/upload`;

      const uploadResult = await new Promise<{
        public_id: string;
        version: number;
        signature: string;
        bytes: number;
        duration?: number;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", cloudUploadUrl);

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const percent = Math.round((evt.loaded / evt.total) * 100);
            setUploadProgress(percent);
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              resolve(JSON.parse(xhr.responseText));
            } catch {
              reject(new Error("Malformed upload response from Cloudinary."));
            }
          } else {
            reject(new Error(`Cloud upload rejected with status ${xhr.status}`));
          }
        };

        xhr.onerror = () => reject(new Error("Network connection error during upload."));
        xhr.send(formData);
      });

      // Step 3: Register video in MongoDB
      const registerRes = await fetch("/api/videos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelId: channel.channelId,
          title: saveTitle.trim(),
          description: saveDescription.trim(),
          category: saveCategory,
          visibility: saveVisibility,
          publicId: uploadResult.public_id,
          storagePath: uploadResult.public_id,
          fileSize: uploadResult.bytes,
          bytes: uploadResult.bytes,
          format: "webm",
          mimeType: "video/webm",
          duration: Math.round(uploadResult.duration || recordingSeconds),
          durationSeconds: Math.round(uploadResult.duration || recordingSeconds),
          signature: uploadResult.signature,
          uploadSignature: uploadResult.signature,
          version: uploadResult.version,
        }),
      });

      const regData = await registerRes.json();
      if (!registerRes.ok) {
        // Rollback Cloudinary asset if MongoDB registration fails
        await fetch("/api/uploads/cleanup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ publicId: uploadResult.public_id, resourceType: "video" }),
        }).catch(() => {});

        throw new Error(regData.error || "Failed to register video in database.");
      }

      setUploadSuccessId(regData.videoId);
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : "Publishing failed.");
    } finally {
      setIsUploading(false);
    }
  }

  function resetRecordingSession() {
    stopAllTracks();
    setRecordingState("idle");
    setRecordingSeconds(0);
    setRecordedBlob(null);
    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
    setRecordedVideoUrl(null);
    setUploadSuccessId(null);
    setUploadError(null);
  }

  // -------------------------------------------------------------
  // LIVE BROADCAST LOGIC
  // -------------------------------------------------------------
  async function handleStartBroadcast() {
    if (!streamTitle.trim()) {
      setBroadcastError("Please enter a title for your broadcast.");
      return;
    }

    setBroadcastStarting(true);
    setBroadcastError(null);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in first.");

      const token = await user.getIdToken();
      const res = await fetch("/api/live/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: streamTitle.trim(),
          description: streamDescription.trim(),
          category: streamCategory,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to start broadcast.");
      }

      setBroadcastId(data.streamId);
      setIsBroadcasting(true);
      setBroadcastSeconds(0);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("streamly:live-status-changed"));
      }
    } catch (err: unknown) {
      setBroadcastError(err instanceof Error ? err.message : "Failed to start live stream.");
    } finally {
      setBroadcastStarting(false);
    }
  }

  async function handleEndBroadcast() {
    if (!confirm("Are you sure you want to end this live broadcast?")) return;

    setBroadcastEnding(true);

    try {
      const user = auth.currentUser;
      if (!user) return;

      const token = await user.getIdToken();
      await fetch("/api/live/stream", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ streamId: broadcastId || undefined }),
      });

      setIsBroadcasting(false);
      setBroadcastId(null);
      setBroadcastSeconds(0);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("streamly:live-status-changed"));
      }
    } catch (err) {
      console.error("End broadcast error:", err);
    } finally {
      setBroadcastEnding(false);
    }
  }

  // Timer while broadcasting
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isBroadcasting) {
      interval = setInterval(() => {
        setBroadcastSeconds((s) => s + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isBroadcasting]);

  if (loadingChannel) {
    return (
      <div className="mx-auto max-w-6xl animate-pulse space-y-6">
        <div className="h-8 w-64 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="aspect-video w-full rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-400">
          <svg className="h-7 w-7" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
          </svg>
        </div>
        <h2 className="text-xl font-bold">Channel Required</h2>
        <p className="mt-2 text-sm text-zinc-500">
          Set up your Streamly channel before recording or broadcasting sessions.
        </p>
        <Link
          href="/studio"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700"
        >
          Create Channel in Streamly Studio
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Studio Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-3 w-3 items-center justify-center">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  recordingState === "recording" || isBroadcasting
                    ? "animate-ping bg-red-600"
                    : "bg-zinc-400"
                }`}
              />
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight">
              STREAMLY CREATOR CONTROL ROOM
            </h1>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500">
            Channel: <strong className="text-zinc-800 dark:text-zinc-200">{channel.channelName}</strong> • WATCH. CREATE. SHARE.
          </p>
        </div>

        {/* Mode Selector Tabs */}
        <div className="flex rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
          <button
            onClick={() => setMode("screen_recording")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              mode === "screen_recording"
                ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-white"
                : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <svg className="h-4 w-4 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            <span>Screen Recording Studio</span>
          </button>

          <button
            onClick={() => setMode("live_broadcast")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              mode === "live_broadcast"
                ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-white"
                : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <svg className="h-4 w-4 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="2" fill="currentColor" />
              <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
              <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
            </svg>
            <span>Live Broadcast</span>
          </button>
        </div>
      </div>

      {/* Global Active Live Banner in Studio */}
      {isBroadcasting && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 shadow-xs">
          <div className="flex items-center gap-3">
            <span className="relative flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-red-600" />
            </span>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                You are currently LIVE on Streamly • {formatSeconds(broadcastSeconds)}
              </p>
              <p className="text-xs text-zinc-700 dark:text-zinc-300 font-semibold">{streamTitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {broadcastId && (
              <Link
                href={`/watch/${broadcastId}`}
                target="_blank"
                className="rounded-xl border border-zinc-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              >
                Watch Page
              </Link>
            )}
            <button
              onClick={handleEndBroadcast}
              disabled={broadcastEnding}
              className="rounded-xl bg-red-600 px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
            >
              {broadcastEnding ? "Stopping..." : "⏹ Stop Live"}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODE 1: SCREEN RECORDING STUDIO (PRIMARY FEATURE) */}
      {/* ------------------------------------------------------------- */}
      {mode === "screen_recording" && (
        <div className="space-y-6">
          {screenPermissionError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
              {screenPermissionError}
            </div>
          )}

          {/* Main Stage Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Viewport & Controls (Left 2 cols) */}
            <div className="space-y-4 lg:col-span-2">
              <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-zinc-950 shadow-lg border border-zinc-800">
                {/* Live Screen Preview */}
                {recordingState !== "stopped" ? (
                  <video
                    ref={previewVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`h-full w-full object-contain ${
                      recordingState === "idle" ? "hidden" : "block"
                    }`}
                  />
                ) : recordedVideoUrl ? (
                  /* Post-Recording Playback Player */
                  <video
                    ref={recordedVideoRef}
                    src={recordedVideoUrl}
                    controls
                    autoPlay
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center p-6 text-center text-zinc-400">
                    <span className="text-xs font-semibold">Preparing recording playback...</span>
                  </div>
                )}

                {/* Idle Screen Placeholder */}
                {recordingState === "idle" && (
                  <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-zinc-400">
                    <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-zinc-900 text-zinc-300 shadow-inner">
                      <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                        <line x1="8" y1="21" x2="16" y2="21" />
                        <line x1="12" y1="17" x2="12" y2="21" />
                      </svg>
                    </div>
                    <h3 className="text-base font-bold text-zinc-200">
                      Laptop Screen & Tutorial Recording
                    </h3>
                    <p className="mt-1 max-w-sm text-xs text-zinc-500">
                      Record entire screens, application windows, or browser tabs with microphone audio for coding demos and presentations.
                    </p>
                    <button
                      onClick={startScreenShare}
                      className="mt-5 flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                        <polyline points="16 6 12 2 8 6" />
                        <line x1="12" y1="2" x2="12" y2="15" />
                      </svg>
                      <span>Share Screen to Begin</span>
                    </button>
                  </div>
                )}

                {/* Status Indicator Badges Overlay */}
                <div className="absolute top-4 left-4 flex items-center gap-2">
                  {recordingState === "recording" && (
                    <div className="flex items-center gap-2 rounded-full bg-red-600 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                      <span>REC {formatSeconds(recordingSeconds)}</span>
                    </div>
                  )}

                  {recordingState === "paused" && (
                    <div className="flex items-center gap-2 rounded-full bg-amber-500 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span>PAUSED ({formatSeconds(recordingSeconds)})</span>
                    </div>
                  )}

                  {recordingState === "capturing" && (
                    <div className="flex items-center gap-2 rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span>SCREEN ACTIVE • READY TO RECORD</span>
                    </div>
                  )}

                  {recordingState === "stopped" && (
                    <div className="flex items-center gap-2 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                      <span>RECORDING FINISHED • PREVIEW READY</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Action Controls Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Share Screen button */}
                  {recordingState === "idle" && (
                    <button
                      onClick={startScreenShare}
                      className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                        <line x1="8" y1="21" x2="16" y2="21" />
                        <line x1="12" y1="17" x2="12" y2="21" />
                      </svg>
                      <span>Share Screen</span>
                    </button>
                  )}

                  {/* Start Recording */}
                  {recordingState === "capturing" && (
                    <button
                      onClick={startRecording}
                      className="flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                    >
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
                      <span>Start Recording</span>
                    </button>
                  )}

                  {/* Pause / Resume */}
                  {recordingState === "recording" && (
                    <button
                      onClick={pauseRecording}
                      className="flex items-center gap-2 rounded-xl border border-zinc-300 bg-zinc-100 px-4 py-2.5 text-xs font-bold text-zinc-800 transition hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="4" width="4" height="16" />
                        <rect x="14" y="4" width="4" height="16" />
                      </svg>
                      <span>Pause</span>
                    </button>
                  )}

                  {recordingState === "paused" && (
                    <button
                      onClick={resumeRecording}
                      className="flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-amber-600"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                      <span>Resume</span>
                    </button>
                  )}

                  {/* Stop Recording */}
                  {(recordingState === "recording" || recordingState === "paused") && (
                    <button
                      onClick={stopRecording}
                      className="flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-black dark:bg-white dark:text-zinc-900"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="6" width="12" height="12" rx="1" />
                      </svg>
                      <span>Stop Recording</span>
                    </button>
                  )}

                  {/* Post-Recording Actions */}
                  {recordingState === "stopped" && (
                    <>
                      {recordedVideoUrl && (
                        <a
                          href={recordedVideoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700"
                        >
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                            <polygon points="5 3 19 12 5 21 5 3" />
                          </svg>
                          <span>Watch Fullscreen</span>
                        </a>
                      )}

                      <button
                        onClick={downloadRecording}
                        className="flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                      >
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        <span>Download ({recordedSizeMb} MB)</span>
                      </button>

                      <button
                        onClick={resetRecordingSession}
                        className="rounded-xl border border-zinc-300 px-3.5 py-2.5 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                      >
                        New Recording
                      </button>
                    </>
                  )}
                </div>

                {/* Microphone Toggle Control */}
                {recordingState === "idle" && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-zinc-600 dark:text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeMic}
                      onChange={(e) => setIncludeMic(e.target.checked)}
                      className="rounded accent-red-600"
                    />
                    <span>Capture microphone audio</span>
                  </label>
                )}
              </div>
            </div>

            {/* Publishing & Details Panel (Right 1 col) */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-500">
                {recordingState === "stopped" ? "Publish Recording" : "Recording Specifications"}
              </h2>

              {recordingState !== "stopped" ? (
                <div className="mt-4 space-y-4 text-xs text-zinc-600 dark:text-zinc-400">
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/50">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">Educational & Code Demos</span>
                    <p className="mt-1">
                      Streamly Screen Studio allows recording high-resolution presentations, IDE screens, and terminal sessions directly within your browser.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between border-b border-zinc-100 py-2 dark:border-zinc-800">
                      <span>Capture Target</span>
                      <strong className="text-zinc-800 dark:text-zinc-200">Screen / Window / Tab</strong>
                    </div>
                    <div className="flex justify-between border-b border-zinc-100 py-2 dark:border-zinc-800">
                      <span>Audio Input</span>
                      <strong className="text-zinc-800 dark:text-zinc-200">
                        {includeMic ? "System + Microphone" : "System Audio Only"}
                      </strong>
                    </div>
                    <div className="flex justify-between border-b border-zinc-100 py-2 dark:border-zinc-800">
                      <span>Format</span>
                      <strong className="text-zinc-800 dark:text-zinc-200">WebM / VP9 HD</strong>
                    </div>
                    <div className="flex justify-between py-2">
                      <span>Storage</span>
                      <strong className="text-zinc-800 dark:text-zinc-200">Local + Streamly Cloud</strong>
                    </div>
                  </div>
                </div>
              ) : (
                /* Publish Form when recording is done */
                <div className="mt-4 space-y-4">
                  {uploadSuccessId ? (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center">
                      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        🎉 Recording published to Streamly!
                      </p>
                      <div className="mt-3 flex flex-col gap-2">
                        <Link
                          href={`/watch/${uploadSuccessId}`}
                          className="rounded-lg bg-zinc-900 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                        >
                          View Watch Page
                        </Link>
                        <Link
                          href="/studio/videos"
                          className="rounded-lg border border-zinc-300 py-2 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                        >
                          Manage in Your Videos
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <>
                      {uploadError && (
                        <div className="rounded-xl bg-red-50 p-3 text-xs text-red-600 dark:bg-red-950/40">
                          {uploadError}
                        </div>
                      )}

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">Title</label>
                        <input
                          value={saveTitle}
                          onChange={(e) => setSaveTitle(e.target.value)}
                          maxLength={100}
                          className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">Category</label>
                        <select
                          value={saveCategory}
                          onChange={(e) => setSaveCategory(e.target.value)}
                          className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
                        >
                          <option value="Technology">Technology</option>
                          <option value="Programming">Programming</option>
                          <option value="Education">Education</option>
                          <option value="Gaming">Gaming</option>
                          <option value="Entertainment">Entertainment</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">Visibility</label>
                        <select
                          value={saveVisibility}
                          onChange={(e) => setSaveVisibility(e.target.value as "public" | "private")}
                          className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
                        >
                          <option value="public">Public (Visible to everyone)</option>
                          <option value="private">Private (Only you can see)</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">Description</label>
                        <textarea
                          value={saveDescription}
                          onChange={(e) => setSaveDescription(e.target.value)}
                          rows={2}
                          className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700"
                        />
                      </div>

                      {isUploading && (
                        <div className="space-y-1">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                            <div
                              className="h-full bg-red-600 transition-all duration-200"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-zinc-500">Uploading {uploadProgress}%</span>
                        </div>
                      )}

                      <button
                        onClick={uploadRecordingToStreamly}
                        disabled={isUploading}
                        className="w-full rounded-xl bg-red-600 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                      >
                        {isUploading ? "Uploading Recording..." : "Save to Streamly Videos"}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODE 2: LIVE BROADCAST CONTROL ROOM */}
      {/* ------------------------------------------------------------- */}
      {mode === "live_broadcast" && (
        <div className="space-y-6">
          {broadcastError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
              {broadcastError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Broadcast Details & Info (2 cols) */}
            <div className="space-y-4 lg:col-span-2">
              <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-zinc-950 p-6 text-white shadow-lg border border-zinc-800 flex flex-col items-center justify-center text-center">
                <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-red-600 text-3xl font-extrabold text-white shadow-lg ring-4 ring-red-600/30">
                  {channel.channelName.slice(0, 2).toUpperCase()}
                </div>

                <div className="flex items-center gap-2 rounded-full bg-red-600/90 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-md">
                  <span className={`h-2 w-2 rounded-full bg-white ${isBroadcasting ? "animate-ping" : ""}`} />
                  <span>{isBroadcasting ? `LIVE • ${formatSeconds(broadcastSeconds)}` : "BROADCAST STANDBY"}</span>
                </div>

                <h3 className="mt-3 text-lg font-bold text-zinc-100 max-w-md">
                  {streamTitle || "Streamly Broadcast Channel"}
                </h3>

                <p className="mt-1 text-xs text-zinc-400 max-w-md">
                  {isBroadcasting
                    ? "Your live session is officially registered and accessible to viewers across Streamly."
                    : "Fill in the stream details below and click 'Go Live' to begin."}
                </p>
              </div>

              {/* Broadcast Form or Active Banner */}
              {!isBroadcasting ? (
                <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-500">Broadcast Configuration</h3>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">Stream Title</label>
                    <input
                      value={streamTitle}
                      onChange={(e) => setStreamTitle(e.target.value)}
                      placeholder="e.g. Building Next.js Apps with Streamly"
                      maxLength={100}
                      className="w-full rounded-xl border border-zinc-300 bg-transparent px-3.5 py-2.5 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-500">Category</label>
                      <select
                        value={streamCategory}
                        onChange={(e) => setStreamCategory(e.target.value)}
                        className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
                      >
                        <option value="Live">Live Broadcast</option>
                        <option value="Technology">Technology</option>
                        <option value="Programming">Programming</option>
                        <option value="Education">Education</option>
                        <option value="Gaming">Gaming</option>
                        <option value="Entertainment">Entertainment</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-500">Visibility</label>
                      <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        <span>Public on Streamly Feed</span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">Description</label>
                    <textarea
                      value={streamDescription}
                      onChange={(e) => setStreamDescription(e.target.value)}
                      rows={2}
                      placeholder="Tell your viewers what you will be sharing..."
                      className="w-full rounded-xl border border-zinc-300 bg-transparent px-3.5 py-2 text-xs outline-none transition focus:border-red-600 dark:border-zinc-700"
                    />
                  </div>

                  <button
                    onClick={handleStartBroadcast}
                    disabled={broadcastStarting}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 py-3 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                  >
                    <span className="h-2 w-2 rounded-full bg-white" />
                    <span>{broadcastStarting ? "Starting Broadcast..." : "Go Live Now"}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5">
                  <div>
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">● LIVE BROADCAST ACTIVE</span>
                    <h4 className="mt-1 text-base font-bold text-zinc-900 dark:text-zinc-100">{streamTitle}</h4>
                    <p className="text-xs text-zinc-500">Session ID: {broadcastId}</p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {broadcastId && (
                      <Link
                        href={`/watch/${broadcastId}`}
                        target="_blank"
                        className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-semibold transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                      >
                        Open Watch Page
                      </Link>
                    )}

                    <button
                      onClick={handleEndBroadcast}
                      disabled={broadcastEnding}
                      className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                    >
                      {broadcastEnding ? "Ending..." : "⏹ Stop Live / End Broadcast"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Architecture / Control Room Info (1 col) */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-4 text-xs text-zinc-600 dark:text-zinc-400">
              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-500">Broadcast Architecture</h3>
              <div className="rounded-xl border border-zinc-100 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">Live Session Status</span>
                <p className="mt-1">
                  Active live sessions are broadcast directly to viewers across Streamly under the &quot;Live&quot; category.
                </p>
              </div>

              <div className="space-y-2">
                <p>
                  <strong className="text-zinc-900 dark:text-zinc-100">Local Screen Recording:</strong> Saves recordings directly to your computer or publishes them as permanent Streamly videos.
                </p>
                <p>
                  <strong className="text-zinc-900 dark:text-zinc-100">Real-time WebRTC Relay:</strong> Multi-peer real-time streaming to thousands of passive viewers requires an external WebRTC SFU gateway (e.g. LiveKit or AWS IVS) when scaling to mass concurrent viewers.
                </p>
              </div>

              <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <Link
                  href="/studio/videos"
                  className="inline-flex items-center gap-1.5 font-semibold text-red-600 hover:underline dark:text-red-400"
                >
                  <span>View all published videos</span>
                  <span>→</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
