"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type Video = {
  videoId: string;
  title: string;
  description: string;
  category: string;
  visibility: "public" | "private";
  videoUrl?: string;
  thumbnailUrl?: string;
  views?: number;
  durationSeconds?: number | null;
  createdAt?: string;
};

export default function EditVideoPage() {
  const params = useParams<{ videoId: string }>();
  const router = useRouter();
  const videoId = params.videoId;

  const [video, setVideo] = useState<Video | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Technology");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    async function loadVideo() {
      try {
        const user = auth.currentUser;
        if (!user) throw new Error("Please sign in first.");

        const token = await user.getIdToken();

        const response = await fetch(`/api/videos/${videoId}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to load video.");
        }

        const loadedVideo = data.video as Video;

        setVideo(loadedVideo);
        setTitle(loadedVideo.title);
        setDescription(loadedVideo.description);
        setCategory(loadedVideo.category);
        setVisibility(loadedVideo.visibility);
      } catch (error) {
        setMessage({
          type: "error",
          text: error instanceof Error ? error.message : "Unable to load video.",
        });
      } finally {
        setLoading(false);
      }
    }

    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) loadVideo();
      else {
        setMessage({
          type: "error",
          text: "Please sign in to edit this video.",
        });
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [videoId]);

  async function saveChanges(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!title.trim()) {
      setMessage({ type: "error", text: "Please enter a video title." });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");

      const token = await user.getIdToken();

      const response = await fetch(`/api/videos/${videoId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          category,
          visibility,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to update video details.");
      }

      setMessage({
        type: "success",
        text: "Video details updated successfully!",
      });

      setVideo((prev) =>
        prev
          ? {
              ...prev,
              title: title.trim(),
              description: description.trim(),
              category,
              visibility,
            }
          : null
      );
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to save changes.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function deleteVideo() {
    try {
      setDeleting(true);
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");

      const token = await user.getIdToken();

      const response = await fetch(`/api/videos/${videoId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to delete video.");
      }

      router.push("/studio/videos");
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to delete video.",
      });
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl animate-pulse space-y-6">
        <div className="h-8 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="h-96 rounded-2xl bg-zinc-200 dark:bg-zinc-800 lg:col-span-2" />
          <div className="h-96 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
        </div>
      </div>
    );
  }

  if (!video) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-sm text-zinc-500">
          {message?.text || "Video not found or access denied."}
        </p>
        <Link
          href="/studio/videos"
          className="mt-4 inline-block rounded-xl bg-zinc-900 px-5 py-2.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-900"
        >
          Return to Content
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/studio/videos"
              className="text-xs font-semibold text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
            >
              ← Channel content
            </Link>
          </div>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">Video details</h1>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={`/watch/${videoId}`}
            className="flex items-center gap-1.5 rounded-xl border border-zinc-300 px-4 py-2 text-xs sm:text-sm font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              <polyline points="15 3 21 3 21 9" />
              <line x1="10" y1="14" x2="21" y2="3" />
            </svg>
            <span>Watch</span>
          </Link>

          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="rounded-xl border border-red-200 px-4 py-2 text-xs sm:text-sm font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
          >
            Delete
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-xl p-4 text-xs sm:text-sm font-medium ${
            message.type === "success"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="text-lg font-bold">Permanently delete this video?</h3>
            <p className="mt-2 text-xs sm:text-sm text-zinc-500">
              Deleting is permanent and can&apos;t be undone. The video will be removed from your channel and storage.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                disabled={deleting}
                className="rounded-xl border border-zinc-300 px-4 py-2 text-xs sm:text-sm font-semibold dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={deleteVideo}
                disabled={deleting}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Delete forever"}
              </button>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={saveChanges} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left Column: Form Fields */}
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 lg:col-span-2">
          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Title (required)
              </label>
              <span className="text-[11px] text-zinc-400">{title.length}/100</span>
            </div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              required
              disabled={saving}
              className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-zinc-700"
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
              onChange={(e) => setDescription(e.target.value)}
              maxLength={5000}
              rows={6}
              disabled={saving}
              placeholder="Tell viewers about your video..."
              className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-zinc-700"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={saving}
                className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
              >
                {[
                  "Programming",
                  "Technology",
                  "Education",
                  "Gaming",
                  "Music",
                  "Entertainment",
                  "Sports",
                  "Science",
                  "Live",
                  "Other",
                ].map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Visibility
              </label>
              <select
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as "public" | "private")
                }
                disabled={saving}
                className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm outline-none transition focus:border-red-600 dark:border-zinc-700 dark:bg-zinc-900"
              >
                <option value="public">Public (Everyone can watch)</option>
                <option value="private">Private (Only you can watch)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-zinc-100 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => router.push("/studio/videos")}
              disabled={saving}
              className="rounded-xl border border-zinc-300 px-5 py-2.5 text-xs sm:text-sm font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </div>

        {/* Right Column: Preview & Summary */}
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
            {video.videoUrl ? (
              <video
                src={video.videoUrl}
                poster={video.thumbnailUrl}
                controls
                className="h-full w-full object-contain"
              />
            ) : video.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={video.thumbnailUrl}
                alt={video.title}
                className="h-full w-full object-cover"
              />
            ) : null}
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800">
              <span className="text-zinc-500">Video link</span>
              <Link
                href={`/watch/${videoId}`}
                className="font-medium text-blue-600 dark:text-blue-400 truncate max-w-[180px] hover:underline"
              >
                /watch/{videoId}
              </Link>
            </div>

            <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800">
              <span className="text-zinc-500">Views</span>
              <span className="font-semibold">{video.views ?? 0}</span>
            </div>

            {video.createdAt && (
              <div className="flex justify-between py-1">
                <span className="text-zinc-500">Upload date</span>
                <span className="font-medium">
                  {new Date(video.createdAt).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
