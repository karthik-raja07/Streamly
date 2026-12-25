"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";

type Channel = {
  channelId: string;
  channelName: string;
  description: string;
  profileImagePath: string | null;
  bannerImagePath: string | null;
  subscriberCount: number;
  videoCount: number;
};

type UploadedImage = {
  public_id: string;
  version: number;
  signature: string;
};

const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;

export default function CustomizePage() {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [channelName, setChannelName] = useState("");
  const [description, setDescription] = useState("");

  const [profileFile, setProfileFile] = useState<File | null>(null);
  const [profilePreview, setProfilePreview] = useState<string | null>(null);
  const [removeProfile, setRemoveProfile] = useState(false);

  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const [removeBanner, setRemoveBanner] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const profileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    async function loadChannel() {
      try {
        const user = auth.currentUser;
        if (!user) {
          setMessage({ type: "error", text: "Please sign in first." });
          return;
        }

        const token = await user.getIdToken();
        const response = await fetch("/api/channels?mine=true", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        const data = await response.json();

        if (!response.ok || !data.channel) {
          setMessage({
            type: "error",
            text: "Please create your channel before customizing it.",
          });
          return;
        }

        setChannel(data.channel);
        setChannelName(data.channel.channelName);
        setDescription(data.channel.description || "");
      } catch {
        setMessage({ type: "error", text: "Unable to load channel details." });
      } finally {
        setLoading(false);
      }
    }

    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) loadChannel();
      else {
        setChannel(null);
        setMessage({ type: "error", text: "Please sign in first." });
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // Update profile image preview
  useEffect(() => {
    if (!profileFile) {
      setProfilePreview(null);
      return;
    }
    const url = URL.createObjectURL(profileFile);
    setProfilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [profileFile]);

  // Update banner image preview
  useEffect(() => {
    if (!bannerFile) {
      setBannerPreview(null);
      return;
    }
    const url = URL.createObjectURL(bannerFile);
    setBannerPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [bannerFile]);

  async function uploadImage(
    file: File,
    assetType: "profile" | "banner",
    token: string,
    channelId: string
  ): Promise<UploadedImage> {
    if (!file.type.startsWith("image/")) {
      throw new Error("Please select a valid image file.");
    }

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Only JPG, PNG, and WebP images are supported.");
    }

    if (file.size > 10 * 1024 * 1024) {
      throw new Error("Image size must be 10 MB or smaller.");
    }

    const signResponse = await fetch("/api/uploads/sign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ channelId, assetType }),
    });

    const signed = await signResponse.json();

    if (!signResponse.ok) {
      throw new Error(signed.error || "Unable to prepare image upload.");
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("api_key", signed.apiKey);
    formData.append("timestamp", String(signed.timestamp));
    formData.append("folder", signed.folder);
    formData.append("public_id", signed.publicId);
    formData.append("signature", signed.signature);
    formData.append("overwrite", "false");

    const uploaded = await new Promise<UploadedImage>((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.open(
        "POST",
        `https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`
      );

      xhr.onload = () => {
        let result: UploadedImage & { error?: { message?: string } };
        try {
          result = JSON.parse(xhr.responseText);
        } catch {
          reject(new Error("Invalid response from image server."));
          return;
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(result);
        } else {
          reject(new Error(result.error?.message || "Image upload failed."));
        }
      };

      xhr.onerror = () => reject(new Error("Network error during image upload."));
      xhr.send(formData);
    });

    return uploaded;
  }

  async function saveChanges() {
    if (!channel) return;

    if (channelName.trim().length < 3) {
      setMessage({
        type: "error",
        text: "Channel name must contain at least 3 characters.",
      });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");

      const token = await user.getIdToken();

      const updateData: Record<string, unknown> = {
        channelName: channelName.trim(),
        description: description.trim(),
      };

      if (profileFile) {
        const uploaded = await uploadImage(
          profileFile,
          "profile",
          token,
          channel.channelId
        );
        updateData.profileImagePath = uploaded.public_id;
        updateData.profileVersion = uploaded.version;
        updateData.profileSignature = uploaded.signature;
      } else if (removeProfile) {
        updateData.profileImagePath = null;
      }

      if (bannerFile) {
        const uploaded = await uploadImage(
          bannerFile,
          "banner",
          token,
          channel.channelId
        );
        updateData.bannerImagePath = uploaded.public_id;
        updateData.bannerVersion = uploaded.version;
        updateData.bannerSignature = uploaded.signature;
      } else if (removeBanner) {
        updateData.bannerImagePath = null;
      }

      const response = await fetch(`/api/channels/${channel.channelId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updateData),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to save channel changes.");
      }

      setChannel(data.channel);
      setProfileFile(null);
      setBannerFile(null);
      setRemoveProfile(false);
      setRemoveBanner(false);

      setMessage({
        type: "success",
        text: "Channel customization published successfully!",
      });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Something went wrong.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl animate-pulse space-y-6">
        <div className="h-8 w-64 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-48 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-64 rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
      </div>
    );
  }

  const currentProfileUrl =
    !removeProfile && channel?.profileImagePath && cloudName
      ? `https://res.cloudinary.com/${cloudName}/image/upload/${channel.profileImagePath}`
      : null;

  const currentBannerUrl =
    !removeBanner && channel?.bannerImagePath && cloudName
      ? `https://res.cloudinary.com/${cloudName}/image/upload/${channel.bannerImagePath}`
      : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Channel customization</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Customize your channel branding, profile picture, and public description.
          </p>
        </div>

        {channel && (
          <Link
            href={`/channel/${channel.channelId}`}
            className="flex items-center gap-1.5 rounded-xl border border-zinc-300 px-4 py-2 text-sm font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              <polyline points="15 3 21 3 21 9" />
              <line x1="10" y1="14" x2="21" y2="3" />
            </svg>
            <span>View channel</span>
          </Link>
        )}
      </div>

      {channel ? (
        <div className="space-y-6 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
          {/* Channel Banner Section */}
          <div className="space-y-3 border-b border-zinc-100 pb-6 dark:border-zinc-800">
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Banner image
              </h3>
              <p className="text-xs text-zinc-500">
                This image appears across the top of your channel page. We recommend 2048 x 1152 pixels (max 10 MB).
              </p>
            </div>

            <input
              ref={bannerInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setBannerFile(f);
                  setRemoveBanner(false);
                }
              }}
              className="hidden"
            />

            <div className="relative aspect-[3/1] sm:aspect-[4/1] w-full overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800">
              {bannerPreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={bannerPreview}
                  alt="New banner preview"
                  className="h-full w-full object-cover"
                />
              ) : currentBannerUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={currentBannerUrl}
                  alt="Current banner"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-xs text-zinc-400">
                  No banner uploaded
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                disabled={saving}
                className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {currentBannerUrl || bannerPreview ? "Change banner" : "Upload banner"}
              </button>

              {(currentBannerUrl || bannerPreview) && (
                <button
                  type="button"
                  onClick={() => {
                    setBannerFile(null);
                    setRemoveBanner(true);
                  }}
                  disabled={saving}
                  className="rounded-xl border border-red-200 px-4 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {/* Profile Picture Section */}
          <div className="space-y-3 border-b border-zinc-100 pb-6 dark:border-zinc-800">
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Picture
              </h3>
              <p className="text-xs text-zinc-500">
                Your profile picture will appear where your channel is presented on YouTube. Use a picture that is at least 98 x 98 pixels (max 10 MB).
              </p>
            </div>

            <input
              ref={profileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setProfileFile(f);
                  setRemoveProfile(false);
                }
              }}
              className="hidden"
            />

            <div className="flex items-center gap-5">
              <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800">
                {profilePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={profilePreview}
                    alt="New profile preview"
                    className="h-full w-full object-cover"
                  />
                ) : currentProfileUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={currentProfileUrl}
                    alt="Current profile"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-red-600 text-2xl font-bold text-white">
                    {channel.channelName.charAt(0).toUpperCase()}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => profileInputRef.current?.click()}
                  disabled={saving}
                  className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  {currentProfileUrl || profilePreview ? "Change picture" : "Upload picture"}
                </button>

                {(currentProfileUrl || profilePreview) && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileFile(null);
                      setRemoveProfile(true);
                    }}
                    disabled={saving}
                    className="rounded-xl border border-red-200 px-4 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Basic Info: Channel Name & Description */}
          <div className="space-y-4">
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Channel Name
                </label>
                <span className="text-[11px] text-zinc-400">{channelName.length}/50</span>
              </div>
              <input
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                maxLength={50}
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
                <span className="text-[11px] text-zinc-400">{description.length}/1000</span>
              </div>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={1000}
                rows={4}
                disabled={saving}
                placeholder="Tell viewers about your channel..."
                className="w-full rounded-xl border border-zinc-300 bg-transparent px-4 py-2.5 text-sm outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-zinc-700"
              />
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

          {/* Action Button */}
          <div className="flex justify-end pt-2">
            <button
              onClick={saveChanges}
              disabled={saving}
              className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <svg className="h-4 w-4 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Publishing...</span>
                </>
              ) : (
                <span>Publish changes</span>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-sm text-zinc-500">
            Please create a channel first from the Studio Dashboard.
          </p>
          <Link
            href="/studio"
            className="mt-4 inline-block rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white"
          >
            Go to Dashboard
          </Link>
        </div>
      )}
    </div>
  );
}
