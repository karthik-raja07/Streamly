"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { User } from "firebase/auth";
import CommentInput from "./CommentInput";
import CommentAvatar from "./CommentAvatar";
import EditHistoryModal from "./EditHistoryModal";
import ReportModal from "./ReportModal";
import { formatRelativeTime, renderFormattedCommentText, getLanguageName } from "./utils";
import type { PublicComment, CommentReactionType, MentionedUser } from "./types";

interface CommentItemProps {
  comment: PublicComment;
  currentUser: User | null;
  currentUserProfileImage?: string | null;
  videoId: string;
  isReply?: boolean;
  preferredLanguage?: string;
  allCommenters?: MentionedUser[];
  onCommentDeleted: (commentId: string, parentCommentId: string | null) => void;
  onReplyAdded: (reply: PublicComment) => void;
  onCommentUpdated?: (updated: PublicComment) => void;
  onReactionChange?: (
    commentId: string,
    reaction: CommentReactionType | null,
    likes: number,
    dislikes: number
  ) => void;
}

export default function CommentItem({
  comment,
  currentUser,
  currentUserProfileImage,
  videoId,
  isReply = false,
  preferredLanguage = "en",
  allCommenters = [],
  onCommentDeleted,
  onReplyAdded,
  onCommentUpdated,
  onReactionChange,
}: CommentItemProps) {
  // Reaction State with Optimistic Updates
  const [likeCount, setLikeCount] = useState(comment.likeCount);
  const [dislikeCount, setDislikeCount] = useState(comment.dislikeCount);
  const [userReaction, setUserReaction] = useState<CommentReactionType | null>(
    comment.userReaction
  );
  const [isReacting, setIsReacting] = useState(false);

  // Synchronize reaction & count state if props update
  useEffect(() => {
    setLikeCount(comment.likeCount);
    setDislikeCount(comment.dislikeCount);
    setUserReaction(comment.userReaction);
  }, [comment.likeCount, comment.dislikeCount, comment.userReaction]);

  // Reply Composer State
  const [isReplying, setIsReplying] = useState(false);

  // Replies Expansion State (for top-level comments)
  const [showReplies, setShowReplies] = useState(false);
  const [replies, setReplies] = useState<PublicComment[]>([]);
  const [isLoadingReplies, setIsLoadingReplies] = useState(false);
  const [repliesLoaded, setRepliesLoaded] = useState(false);
  const [replyCount, setReplyCount] = useState(comment.replyCount);

  useEffect(() => {
    setReplyCount(comment.replyCount);
  }, [comment.replyCount]);

  // More Options Menu State
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Translation State
  const [isTranslated, setIsTranslated] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [sourceLanguageName, setSourceLanguageName] = useState<string | null>(null);
  const [targetLanguageName, setTargetLanguageName] = useState<string | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);

  // Reset translation if preferred language changes
  useEffect(() => {
    setIsTranslated(false);
    setTranslatedText(null);
    setTranslationError(null);
  }, [preferredLanguage]);

  // Editing State
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(comment.text);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);

  useEffect(() => {
    if (!isEditing) {
      setEditText(comment.text);
    }
  }, [comment.text, isEditing]);

  // Close menu on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }
    if (isMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isMenuOpen]);

  // Handle Like / Dislike reaction with optimistic rollback
  async function handleReaction(target: CommentReactionType) {
    if (!currentUser) {
      alert("Please sign in to react to comments.");
      return;
    }

    if (isReacting || comment.isDeleted) return;

    // Save previous state for rollback
    const prevLikes = likeCount;
    const prevDislikes = dislikeCount;
    const prevReaction = userReaction;

    // Calculate optimistic state
    let nextReaction: CommentReactionType | null = target;
    let nextLikes = prevLikes;
    let nextDislikes = prevDislikes;

    if (prevReaction === target) {
      // Toggle off
      nextReaction = null;
      if (target === "like") nextLikes = Math.max(0, prevLikes - 1);
      if (target === "dislike") nextDislikes = Math.max(0, prevDislikes - 1);
    } else {
      // Switching or new
      if (target === "like") {
        nextLikes = prevLikes + 1;
        if (prevReaction === "dislike") {
          nextDislikes = Math.max(0, prevDislikes - 1);
        }
      } else {
        nextDislikes = prevDislikes + 1;
        if (prevReaction === "like") {
          nextLikes = Math.max(0, prevLikes - 1);
        }
      }
    }

    // Apply optimistic update immediately
    setLikeCount(nextLikes);
    setDislikeCount(nextDislikes);
    setUserReaction(nextReaction);
    setIsReacting(true);
    onReactionChange?.(comment.id, nextReaction, nextLikes, nextDislikes);

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/comments/${comment.id}/reactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reaction: target }),
      });

      if (!res.ok) {
        throw new Error("Reaction failed");
      }

      const data = await res.json();
      setLikeCount(data.likeCount);
      setDislikeCount(data.dislikeCount);
      setUserReaction(data.userReaction);
      onReactionChange?.(comment.id, data.userReaction, data.likeCount, data.dislikeCount);
    } catch (err) {
      console.error("Reaction error:", err);
      // Rollback on failure
      setLikeCount(prevLikes);
      setDislikeCount(prevDislikes);
      setUserReaction(prevReaction);
      onReactionChange?.(comment.id, prevReaction, prevLikes, prevDislikes);
    } finally {
      setIsReacting(false);
    }
  }

  // Load replies for parent comment
  async function handleToggleReplies() {
    if (showReplies) {
      setShowReplies(false);
      return;
    }

    setShowReplies(true);

    if (!repliesLoaded) {
      setIsLoadingReplies(true);
      try {
        const headers: HeadersInit = {};
        if (currentUser) {
          const token = await currentUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }

        const res = await fetch(
          `/api/comments?videoId=${encodeURIComponent(videoId)}&parentCommentId=${comment.id}`,
          { headers, cache: "no-store" }
        );

        if (res.ok) {
          const data = await res.json();
          setReplies(data.replies || []);
          setRepliesLoaded(true);
        }
      } catch (err) {
        console.error("Failed to load replies:", err);
      } finally {
        setIsLoadingReplies(false);
      }
    }
  }

  // Handle posting a reply
  async function handlePostReply({
    text,
    mentionedUsers,
    captchaToken,
    captchaSolution,
  }: {
    text: string;
    mentionedUsers: MentionedUser[];
    captchaToken?: string;
    captchaSolution?: string;
  }) {
    if (!currentUser) return;

    const token = await currentUser.getIdToken();
    const parentId = isReply && comment.parentCommentId ? comment.parentCommentId : comment.id;

    const res = await fetch("/api/comments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        videoId,
        text,
        parentCommentId: parentId,
        mentionedUsers,
        captchaToken,
        captchaSolution,
      }),
    });

    if (!res.ok) {
      const data = await res.json();
      const err = new Error(data.error || "Failed to post reply.") as Error & { requiresCaptcha?: boolean };
      err.requiresCaptcha = data.requiresCaptcha;
      throw err;
    }

    const data = await res.json();
    const newReply = data.comment as PublicComment;

    setIsReplying(false);
    setShowReplies(true);
    setReplies((prev) => [...prev, newReply]);
    setReplyCount((prev) => prev + 1);
    onReplyAdded(newReply);
  }

  // Handle deleting this comment
  async function handleDelete() {
    if (!currentUser || comment.isDeleted) return;

    if (!confirm("Are you sure you want to delete this comment?")) return;

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/comments/${comment.id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Could not delete comment.");
      }

      setIsMenuOpen(false);
      onCommentDeleted(comment.id, comment.parentCommentId);
    } catch (err) {
      console.error("Delete error:", err);
      alert(err instanceof Error ? err.message : "Failed to delete comment.");
    }
  }

  // Handle translating comment text
  async function handleToggleTranslate() {
    if (isTranslated) {
      setIsTranslated(false);
      return;
    }

    const targetLang = preferredLanguage || "en";

    // If already translated for this target language, reuse
    if (translatedText && targetLanguageName === getLanguageName(targetLang)) {
      setIsTranslated(true);
      return;
    }

    setIsTranslating(true);
    setTranslationError(null);

    try {
      const res = await fetch(`/api/comments/${comment.id}/translate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          targetLanguage: targetLang,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to translate comment.");
      }

      const data = await res.json();
      setTranslatedText(data.translatedText);
      setSourceLanguageName(
        data.sourceLanguageName || getLanguageName(data.sourceLanguage || "")
      );
      setTargetLanguageName(
        data.targetLanguageName || getLanguageName(data.targetLanguage || targetLang)
      );
      setIsTranslated(true);
    } catch (err) {
      console.error("Translation error:", err);
      setTranslationError(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setIsTranslating(false);
    }
  }

  // Handle saving an edited comment
  async function handleSaveEdit() {
    if (!currentUser) return;
    const trimmed = editText.trim();
    if (!trimmed) {
      setEditError("Comment cannot be empty.");
      return;
    }
    if (trimmed === comment.text) {
      setIsEditing(false);
      return;
    }

    // Client-side 15-minute window check
    const createdAtMs = new Date(comment.createdAt).getTime();
    if (Date.now() - createdAtMs > 15 * 60 * 1000) {
      setEditError("Comments can only be edited within 15 minutes of posting.");
      return;
    }

    setIsSavingEdit(true);
    setEditError(null);

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/comments/${comment.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: trimmed,
          version: comment.version,
        }),
      });

      if (res.status === 409) {
        setEditError(
          "This comment was updated in another session. Please refresh the page to view the latest version."
        );
        return;
      }

      if (res.status === 403) {
        setEditError("Comments can only be edited within 15 minutes of posting.");
        return;
      }

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to edit comment.");
      }

      const data = await res.json();
      const updated = data.comment as PublicComment;

      setIsEditing(false);
      setIsTranslated(false);
      setTranslatedText(null);
      onCommentUpdated?.(updated);
    } catch (err) {
      console.error("Edit comment error:", err);
      setEditError(err instanceof Error ? err.message : "Failed to save edit.");
    } finally {
      setIsSavingEdit(false);
    }
  }

  const isAuthor = currentUser?.uid === comment.userId;
  const createdAtMs = new Date(comment.createdAt).getTime();
  const isWithin15Minutes = Date.now() - createdAtMs <= 15 * 60 * 1000;
  const canEdit = isAuthor && !comment.isDeleted && isWithin15Minutes;
  const hasHistory = Boolean(comment.isEdited || (comment.editHistory && comment.editHistory.length > 0));

  return (
    <div className={`group flex gap-3 sm:gap-4 ${isReply ? "mt-3" : "mt-5"}`}>
      {/* Left Column: Avatar */}
      <div className="shrink-0 pt-0.5">
        {comment.isDeleted ? (
          <div
            className={`flex ${
              isReply ? "h-7 w-7 text-xs" : "h-9 w-9 text-xs"
            } items-center justify-center rounded-full bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500 select-none`}
            aria-label="Deleted comment"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </div>
        ) : comment.channelId ? (
          <Link
            href={`/channel/${comment.channelId}`}
            className="block cursor-pointer rounded-full transition-opacity hover:opacity-80 active:opacity-70 focus:outline-none"
            title={`View @${comment.username}'s channel`}
          >
            <CommentAvatar
              src={comment.profilePicture}
              name={comment.username}
              size={isReply ? "sm" : "md"}
            />
          </Link>
        ) : (
          <CommentAvatar
            src={comment.profilePicture}
            name={comment.username}
            size={isReply ? "sm" : "md"}
          />
        )}
      </div>

      {/* Right Column: Username, timestamp, text, reactions, replies */}
      <div className="min-w-0 flex-1">
        {/* Header: Author + Timestamp + Edited label */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            {comment.isDeleted ? (
              <span className="text-xs font-semibold italic text-zinc-400 dark:text-zinc-500">
                Deleted comment
              </span>
            ) : comment.channelId ? (
              <Link
                href={`/channel/${comment.channelId}`}
                className="cursor-pointer text-xs font-semibold text-zinc-900 transition-colors hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400 focus:outline-none"
                title={`View @${comment.username}'s channel`}
              >
                @{comment.username}
              </Link>
            ) : (
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                @{comment.username}
              </span>
            )}

            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {formatRelativeTime(comment.createdAt)}
            </span>

            {comment.moderationStatus === "pending" && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-400">
                Pending review
              </span>
            )}

            {comment.isEdited && !comment.isDeleted && (
              <button
                type="button"
                onClick={() => setIsHistoryOpen(true)}
                className="cursor-pointer text-[11px] text-zinc-400 underline underline-offset-2 transition hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
                title="View edit history"
              >
                (edited)
              </button>
            )}
          </div>

          {/* More options menu */}
          {!comment.isDeleted && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsMenuOpen((prev) => !prev)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-zinc-400 opacity-0 transition group-hover:opacity-100 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 focus:opacity-100"
                title="Comment options"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="5" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="12" cy="19" r="2" />
                </svg>
              </button>

              {isMenuOpen && (
                <div className="absolute right-0 z-20 mt-1 w-36 overflow-hidden rounded-xl border border-zinc-200 bg-white py-1 shadow-lg ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900">
                  {/* Edit Option (Author within 15 min only) */}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditing(true);
                        setIsMenuOpen(false);
                        setEditText(comment.text);
                        setEditError(null);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                      <span>Edit</span>
                    </button>
                  )}

                  {/* View Edit History Option */}
                  {hasHistory && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsHistoryOpen(true);
                        setIsMenuOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                      <span>Edit history</span>
                    </button>
                  )}

                  {/* Report Option (Non-author) */}
                  {!isAuthor && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsReportOpen(true);
                        setIsMenuOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <svg className="h-3.5 w-3.5 text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                        <line x1="4" y1="22" x2="4" y2="15" />
                      </svg>
                      <span>Report</span>
                    </button>
                  )}

                  {/* Delete Option (Author only) */}
                  {isAuthor && (
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-medium text-red-600 transition hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                    >
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                      </svg>
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Comment Body or Inline Editor */}
        {isEditing ? (
          <div className="mt-2 space-y-2">
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              maxLength={1000}
              rows={3}
              className="w-full resize-none rounded-xl border border-zinc-300 bg-transparent p-3 text-sm text-zinc-900 placeholder-zinc-500 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none dark:border-zinc-700 dark:text-zinc-100 dark:placeholder-zinc-400 dark:focus:border-blue-500"
              placeholder="Edit your comment..."
              autoFocus
            />
            {editError && (
              <p className="text-xs font-medium text-red-500">{editError}</p>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                {editText.length} / 1000
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setEditText(comment.text);
                    setEditError(null);
                  }}
                  disabled={isSavingEdit}
                  className="cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  disabled={
                    isSavingEdit ||
                    !editText.trim() ||
                    editText.trim() === comment.text
                  }
                  className="cursor-pointer rounded-full bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {isSavingEdit ? (
                    <span className="flex items-center gap-1.5">
                      <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      <span>Saving...</span>
                    </span>
                  ) : (
                    "Save"
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div>
            <div
              className={`mt-1 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                comment.isDeleted
                  ? "italic text-zinc-400 dark:text-zinc-500"
                  : "text-zinc-800 dark:text-zinc-200"
              }`}
            >
              {comment.isDeleted
                ? "[This comment has been deleted]"
                : isTranslated && translatedText
                ? translatedText
                : renderFormattedCommentText(
                    comment.text,
                    comment.mentionedUsers,
                    [
                      { username: comment.username, userId: comment.channelId || comment.userId },
                      ...(allCommenters || []),
                      ...replies.map((r) => ({ username: r.username, userId: r.channelId || r.userId })),
                    ]
                  )}
            </div>

            {/* Translation Action Toggle (YouTube-style) */}
            {!comment.isDeleted && comment.text && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleTranslate}
                  disabled={isTranslating}
                  className="cursor-pointer text-[11px] font-medium text-zinc-500 transition hover:text-blue-600 dark:text-zinc-400 dark:hover:text-blue-400"
                >
                  {isTranslating ? (
                    <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                      <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      <span>Translating...</span>
                    </span>
                  ) : isTranslated ? (
                    "Show original"
                  ) : (
                    "Translate"
                  )}
                </button>

                {isTranslated && sourceLanguageName && (
                  <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                    (Translated from {sourceLanguageName})
                  </span>
                )}

                {translationError && (
                  <span className="text-[10px] text-red-500">{translationError}</span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Action Row (Like, Dislike, Reply) */}
        {!comment.isDeleted && !isEditing && (
          <div className="mt-1.5 flex items-center gap-1 text-xs">
            {/* Like Button */}
            <button
              type="button"
              onClick={() => handleReaction("like")}
              disabled={isReacting}
              aria-pressed={userReaction === "like"}
              title="Like"
              className={`flex cursor-pointer items-center gap-1.5 rounded-full p-1.5 pr-2 transition hover:bg-zinc-100 active:scale-95 disabled:cursor-wait dark:hover:bg-zinc-800 ${
                userReaction === "like"
                  ? "text-blue-600 dark:text-blue-400 font-semibold"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill={userReaction === "like" ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8a3 3 0 0 1 2 3l-1 5h5a3 3 0 0 1 3 4l-2 6a3 3 0 0 1-3 2H7" />
              </svg>
              <span>{likeCount > 0 ? likeCount : ""}</span>
            </button>

            {/* Dislike Button */}
            <button
              type="button"
              onClick={() => handleReaction("dislike")}
              disabled={isReacting}
              aria-pressed={userReaction === "dislike"}
              title="Dislike"
              className={`flex cursor-pointer items-center rounded-full p-1.5 transition hover:bg-zinc-100 active:scale-95 disabled:cursor-wait dark:hover:bg-zinc-800 ${
                userReaction === "dislike"
                  ? "text-blue-600 dark:text-blue-400 font-semibold"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill={userReaction === "dislike" ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 14V3H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3Zm0 0 5 8a3 3 0 0 0 2-3l-1-5h5a3 3 0 0 0 3-4l-2-6a3 3 0 0 0-3-2H7" />
              </svg>
            </button>

            {/* Reply Button */}
            <button
              type="button"
              onClick={() => setIsReplying((prev) => !prev)}
              className="ml-1 cursor-pointer rounded-full px-3 py-1 font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Reply
            </button>
          </div>
        )}

        {/* Inline Reply Input */}
        {isReplying && (
          <div className="mt-2">
            <CommentInput
              currentUser={currentUser}
              currentUserProfileImage={currentUserProfileImage}
              placeholder={`Reply to @${comment.username}...`}
              submitLabel="Reply"
              autoFocus
              initialValue={isReply ? `@${comment.username} ` : ""}
              onSubmit={handlePostReply}
              onCancel={() => setIsReplying(false)}
              isReply
            />
          </div>
        )}

        {/* View / Hide Replies Expandable Control (for top-level comment) */}
        {!isReply && replyCount > 0 && (
          <div className="mt-2">
            <button
              type="button"
              onClick={handleToggleReplies}
              className="flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold text-blue-600 transition hover:bg-blue-50 active:scale-95 dark:text-blue-400 dark:hover:bg-blue-950/30"
            >
              <svg
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  showReplies ? "rotate-180" : ""
                }`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
              <span>
                {showReplies
                  ? "Hide replies"
                  : `${replyCount} ${replyCount === 1 ? "reply" : "replies"}`}
              </span>
            </button>

            {/* Indented Replies Section */}
            {showReplies && (
              <div className="ml-2 sm:ml-4 border-l-2 border-zinc-200 pl-3 dark:border-zinc-800">
                {isLoadingReplies && (
                  <div className="flex items-center gap-2 py-3 text-xs text-zinc-500">
                    <svg className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Loading replies...</span>
                  </div>
                )}

                {replies.map((reply) => (
                  <CommentItem
                    key={reply.id}
                    comment={reply}
                    currentUser={currentUser}
                    currentUserProfileImage={currentUserProfileImage}
                    videoId={videoId}
                    isReply
                    preferredLanguage={preferredLanguage}
                    allCommenters={allCommenters}
                    onCommentDeleted={(deletedId) => {
                      setReplies((prev) =>
                        prev.map((r) =>
                          r.id === deletedId
                            ? { ...r, isDeleted: true, text: "[Comment deleted]" }
                            : r
                        )
                      );
                      setReplyCount((prev) => Math.max(0, prev - 1));
                    }}
                    onReplyAdded={(newReply) => {
                      setReplies((prev) => [...prev, newReply]);
                      setReplyCount((prev) => prev + 1);
                    }}
                    onCommentUpdated={(updatedReply) => {
                      setReplies((prev) =>
                        prev.map((r) => (r.id === updatedReply.id ? updatedReply : r))
                      );
                      onCommentUpdated?.(updatedReply);
                    }}
                    onReactionChange={(replyId, reaction, likes, dislikes) => {
                      setReplies((prev) =>
                        prev.map((r) =>
                          r.id === replyId
                            ? { ...r, userReaction: reaction, likeCount: likes, dislikeCount: dislikes }
                            : r
                        )
                      );
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit History Modal */}
      <EditHistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        comment={comment}
      />

      {/* Report Comment Modal */}
      <ReportModal
        isOpen={isReportOpen}
        onClose={() => setIsReportOpen(false)}
        commentId={comment.id}
        commentAuthor={comment.username}
        currentUser={currentUser}
      />
    </div>
  );
}
