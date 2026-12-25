"use client";

import React, { useState, useEffect } from "react";
import { resolveProfileImageUrl } from "./utils";

interface CommentAvatarProps {
  src?: string | null;
  name?: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

export default function CommentAvatar({
  src,
  name = "User",
  size = "md",
  className = "",
}: CommentAvatarProps) {
  const [hasError, setHasError] = useState(false);
  const resolvedUrl = resolveProfileImageUrl(src);

  // Reset error state if the source URL changes
  useEffect(() => {
    setHasError(false);
  }, [src]);

  const sizeClasses = {
    xs: "h-6 w-6 text-[10px]",
    sm: "h-7 w-7 text-[11px]",
    md: "h-9 w-9 text-xs",
    lg: "h-10 w-10 text-sm",
  }[size];

  const initial = (name.trim() || "U").slice(0, 1).toUpperCase();

  // If no image source or image loading failed, display the clean circular avatar with user's initial
  if (!resolvedUrl || hasError) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center rounded-full bg-red-600 font-bold text-white shadow-xs select-none ${sizeClasses} ${className}`}
        aria-label={`${name}'s avatar`}
      >
        <span>{initial}</span>
      </div>
    );
  }

  return (
    <div className={`relative shrink-0 overflow-hidden rounded-full ${sizeClasses} ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedUrl}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="h-full w-full rounded-full object-cover ring-1 ring-zinc-200 dark:ring-zinc-800"
        loading="lazy"
      />
    </div>
  );
}

