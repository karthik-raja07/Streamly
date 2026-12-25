"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type Channel = {
  channelId: string;
  channelName: string;
};

type UploadResponse = {
  public_id: string;
  version: number;
  signature: string;
  bytes: number;
  format: string;
  duration?: number;
};

const MAX_VIDEO_SIZE = 100 * 1024 * 1024; // 100 MB
const ALLOWED_MIME_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
];

export default function UploadPage() {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Technology");
  const [visibility, setVisibility] = useState<"public" | "private">("public");

  const [progress, setProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<
    "idle" | "uploading" | "processing" | "success" | "error"
  >("idle");
  const [registeredVideoId, setRegisteredVideoId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load creator's channel
  useEffect(() => {
    async function loadChannel() {
      const user = auth.currentUser;

      if (!user) {
        setErrorMessage("Please sign in to upload videos.");
        return;
      }

      try {
        const token = await user.getIdToken();
        const response = await fetch("/api/channels?mine=true", {
          headers: { Authorization: `Bearer ${token}` },
        });

        const data = await response.json();

        if (!response.ok || !data.channel) {
          setErrorMessage("Please create your channel in Streamly Studio before uploading videos.");
          return;
        }

        setChannel(data.channel);
      } catch {
        setErrorMessage("Unable to load channel details.");
      }
    }

    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) loadChannel();
      else {
        setChannel(null);
        setErrorMessage("Please sign in first.");
      }
    });

    return () => unsubscribe();
  }, []);

  // Manage video preview object URL
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  function validateAndSetFile(selectedFile: File) {
    setErrorMessage("");

    if (selectedFile.size > MAX_VIDEO_SIZE) {
      setErrorMessage(
        `File is too large (${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is 100 MB.`
      );
      return;
    }

    const isFormatValid =
      ALLOWED_MIME_TYPES.includes(selectedFile.type) ||
      /\.(mp4|webm|mov|m4v)$/i.test(selectedFile.name);

    if (!isFormatValid) {
      setErrorMessage(
        "Unsupported format. Please select an MP4, WebM, MOV, or M4V video."
      );
      return;
    }

    setFile(selectedFile);

    // Measure video duration from HTML5 element
    try {
      const videoObjUrl = URL.createObjectURL(selectedFile);
      const tempVideo = document.createElement("video");
      tempVideo.preload = "metadata";
      tempVideo.onloadedmetadata = () => {
        URL.revokeObjectURL(videoObjUrl);
        if (tempVideo.duration && Number.isFinite(tempVideo.duration)) {
          setFileDuration(Math.round(tempVideo.duration));
        }
      };
      tempVideo.onerror = () => {
        URL.revokeObjectURL(videoObjUrl);
      };
      tempVideo.src = videoObjUrl;
    } catch {
      // Fallback
    }

    // Auto-fill title from filename if title is currently empty
    if (!title.trim()) {
      const cleanName = selectedFile.name.replace(/\.[^/.]+$/, "");
      setTitle(cleanName.slice(0, 100));
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (selected) {
      validateAndSetFile(selected);
    }
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);

    const droppedFile = event.dataTransfer.files?.[0];
    if (droppedFile) {
      validateAndSetFile(droppedFile);
    }
  }

  function removeSelectedFile() {
    setFile(null);
    setFileDuration(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleUpload() {
    if (!file || !channel) {
      setErrorMessage("Please select a video file first.");
      return;
    }

    if (!title.trim()) {
      setErrorMessage("Please provide a title for your video.");
      return;
    }

    setUploadStatus("uploading");
    setProgress(0);
    setErrorMessage("");
    setRegisteredVideoId(null);

    let uploadedPublicId: string | null = null;
    let videoRegistered = false;

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");

      const token = await user.getIdToken();

      // 1. Request secure Cloudinary signature from server
      const signResponse = await fetch("/api/uploads/sign", {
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

      const signed = await signResponse.json();

      if (!signResponse.ok) {
        throw new Error(signed.error || "Could not prepare video upload.");
      }

      // 2. Upload video file directly to Cloudinary using XMLHttpRequest
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", signed.apiKey);
      formData.append("timestamp", String(signed.timestamp));
      formData.append("folder", signed.folder);
      formData.append("public_id", signed.publicId);
      formData.append("signature", signed.signature);
      formData.append("overwrite", "false");

      const cloudinaryResponse = await new Promise<UploadResponse>(
        (resolve, reject) => {
          const xhr = new XMLHttpRequest();

          xhr.open(
            "POST",
            `https://api.cloudinary.com/v1_1/${signed.cloudName}/${signed.resourceType}/upload`
          );

          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              setProgress(Math.round((event.loaded / event.total) * 100));
            }
          };

          xhr.onload = () => {
            let result: UploadResponse & { error?: { message?: string } };

            try {
              result = JSON.parse(xhr.responseText);
            } catch {
              reject(new Error("Invalid response received from storage provider."));
              return;
            }

            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(result);
            } else {
              reject(
                new Error(result.error?.message || "Upload to storage failed.")
              );
            }
          };

          xhr.onerror = () =>
            reject(new Error("Network error during upload. Please check your connection."));

          xhr.send(formData);
        }
      );

      uploadedPublicId = cloudinaryResponse.public_id;

      // 3. Register video metadata in MongoDB
      setUploadStatus("processing");

      const saveResponse = await fetch("/api/videos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelId: channel.channelId,
          title: title.trim(),
          description: description.trim(),
          category,
          visibility,
          publicId: cloudinaryResponse.public_id,
          version: cloudinaryResponse.version,
          signature: cloudinaryResponse.signature,
          bytes: cloudinaryResponse.bytes || file.size,
          format: cloudinaryResponse.format || file.name.split(".").pop()?.toLowerCase() || "mp4",
          duration: cloudinaryResponse.duration ?? fileDuration,
          durationSeconds: cloudinaryResponse.duration ?? fileDuration,
        }),
      });

      const saved = await saveResponse.json();

      if (!saveResponse.ok) {
        throw new Error(saved.error || "Video uploaded but could not be registered.");
      }

      videoRegistered = true;
      setRegisteredVideoId(saved.video?.videoId || null);
      setUploadStatus("success");
      setProgress(100);
    } catch (error) {
      setUploadStatus("error");

      // 4. Clean up the Cloudinary asset if MongoDB registration fails
      if (uploadedPublicId && !videoRegistered && channel) {
        try {
          const user = auth.currentUser;
          if (user) {
            const token = await user.getIdToken();
            await fetch("/api/uploads/cleanup", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                channelId: channel.channelId,
                publicId: uploadedPublicId,
              }),
            });
          }
        } catch (cleanupErr) {
          console.error("Cleanup error after failed registration:", cleanupErr);
        }
      }

      setErrorMessage(
        error instanceof Error ? error.message : "Video upload failed."
      );
    }
  }

  function resetForm() {
    setFile(null);
    setTitle("");
    setDescription("");
    setProgress(0);
    setUploadStatus("idle");
    setRegisteredVideoId(null);
    setErrorMessage("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  const isUploadingOrProcessing =
    uploadStatus === "uploading" || uploadStatus === "processing";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Title & Info */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Upload video</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Publish a video to your channel. It will appear on your channel and in search feeds.
        </p>
      </div>

      {channel && (
        <div className="flex items-center gap-2 rounded-xl bg-zinc-100 px-4 py-2 text-xs sm:text-sm text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
          <span>Publishing as:</span>
          <span className="font-bold text-zinc-900 dark:text-zinc-100">{channel.channelName}</span>
        </div>
      )}

      {/* Success State Screen */}
      {uploadStatus === "success" ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-8 text-center dark:border-emerald-900/40 dark:bg-emerald-950/20">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-900/60 dark:text-emerald-400">
            <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>

          <h2 className="text-2xl font-bold text-emerald-900 dark:text-emerald-200">
            Video published successfully!
          </h2>
          <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">
            &ldquo;{title}&rdquo; is now registered in your channel catalog.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            {registeredVideoId && (
              <Link
                href={`/watch/${registeredVideoId}`}
                className="rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700"
              >
                Watch video
              </Link>
            )}

            <Link
              href="/studio/videos"
              className="rounded-xl border border-zinc-300 px-6 py-2.5 text-sm font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Go to channel content
            </Link>

            <button
              onClick={resetForm}
              className="rounded-xl bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
            >
              Upload another video
            </button>
          </div>
        </div>
      ) : (
        /* Video File Selection & Metadata Form */
        <div className="space-y-6 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          {/* Hidden native file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
            onChange={handleFileChange}
            disabled={isUploadingOrProcessing}
            className="hidden"
          />

          {/* Interactive Drag-and-Drop Area */}
          {!file ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition ${
                isDragging
                  ? "border-red-600 bg-red-50/50 dark:bg-red-950/20"
                  : "border-zinc-300 hover:border-zinc-400 dark:border-zinc-700 dark:hover:border-zinc-600"
              }`}
            >
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition group-hover:scale-105 dark:bg-zinc-800 dark:text-zinc-400">
                <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              </div>

              <h3 className="text-lg font-bold text-zinc-800 dark:text-zinc-200">
                Drag and drop video files to upload
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                Your videos will be private until you publish them.
              </p>

              <button
                type="button"
                className="mt-6 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700"
              >
                Select files
              </button>

              <p className="mt-4 text-[11px] text-zinc-400">
                MP4, WebM, MOV, or M4V • Up to 100 MB
              </p>
            </div>
          ) : (
            /* Selected File Preview Box */
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-800/30">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center justify-between">
                <div className="flex items-center gap-4">
                  {previewUrl && (
                    <video
                      src={previewUrl}
                      className="h-20 w-32 rounded-lg bg-black object-cover shrink-0"
                      controls
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-sm">{file.name}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB • {file.type || "video"}
                    </p>
                    <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      File ready for upload
                    </span>
                  </div>
                </div>

                {!isUploadingOrProcessing && (
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      Change file
                    </button>
                    <button
                      type="button"
                      onClick={removeSelectedFile}
                      className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Video Metadata Form Fields */}
          <div className="space-y-4 pt-2">
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Title (required)
                </label>
                <span className="text-[11px] text-zinc-400">{title.length}/100</span>
              </div>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={100}
                required
                disabled={isUploadingOrProcessing}
                placeholder="Add a title that describes your video"
                className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 disabled:opacity-60 dark:border-zinc-700"
              />
            </div>

            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Description
                </label>
                <span className="text-[11px] text-zinc-400">{description.length}/5000</span>
              </div>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={5000}
                rows={4}
                disabled={isUploadingOrProcessing}
                placeholder="Tell viewers about your video"
                className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 disabled:opacity-60 dark:border-zinc-700"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                  disabled={isUploadingOrProcessing}
                  className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm outline-none transition focus:border-red-600 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <option>Programming</option>
                  <option>Technology</option>
                  <option>Education</option>
                  <option>Gaming</option>
                  <option>Music</option>
                  <option>Entertainment</option>
                  <option>Sports</option>
                  <option>Science</option>
                  <option>Live</option>
                  <option>Other</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Visibility
                </label>
                <select
                  value={visibility}
                  onChange={(event) =>
                    setVisibility(event.target.value as "public" | "private")
                  }
                  disabled={isUploadingOrProcessing}
                  className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm outline-none transition focus:border-red-600 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <option value="public">Public (Everyone can search & watch)</option>
                  <option value="private">Private (Only you can watch)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Upload Progress Bar */}
          {isUploadingOrProcessing && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-red-600 animate-ping" />
                  {uploadStatus === "uploading"
                    ? `Uploading video... ${progress}%`
                    : "Processing video..."}
                </span>
                <span>{progress}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                <div
                  className="h-full rounded-full bg-red-600 transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Validation or Error Message */}
          {errorMessage && (
            <div className="rounded-xl bg-red-50 p-4 text-xs sm:text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {errorMessage}
            </div>
          )}

          {/* Submit Button */}
          <button
            onClick={handleUpload}
            disabled={!file || !title.trim() || isUploadingOrProcessing || !channel}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-red-600 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isUploadingOrProcessing ? (
              <>
                <svg className="h-4 w-4 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                <span>{uploadStatus === "uploading" ? "Uploading..." : "Processing..."}</span>
              </>
            ) : (
              <span>Publish video</span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
