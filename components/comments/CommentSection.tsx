"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import CommentInput from "./CommentInput";
import CommentItem from "./CommentItem";
import { resolveProfileImageUrl, SUPPORTED_LANGUAGES, getLanguageName } from "./utils";
import type { PublicComment, CommentSortOrder, MentionedUser, CommentReactionType } from "./types";

interface CommentSectionProps {
  videoId: string | number;
}

const SORT_OPTIONS: { id: CommentSortOrder; label: string }[] = [
  { id: "top", label: "Top comments" },
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "liked", label: "Most liked" },
];

export default function CommentSection({ videoId }: CommentSectionProps) {
  const normVideoId = String(videoId).trim();

  // Authentication State
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [currentUserProfileImage, setCurrentUserProfileImage] = useState<string | null>(null);

  // Preferred Translation Language State
  const [preferredLanguage, setPreferredLanguage] = useState<string>("en");
  const [isLangMenuOpen, setIsLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);

  // Comments Data State
  const [comments, setComments] = useState<PublicComment[]>([]);
  const [totalComments, setTotalComments] = useState(0);
  const [sortOrder, setSortOrder] = useState<CommentSortOrder>("top");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);

  const sortMenuRef = useRef<HTMLDivElement>(null);

  // Initialize preferred language from localStorage
  useEffect(() => {
    try {
      const savedLang = localStorage.getItem("streamly_preferred_comment_language");
      if (savedLang) {
        setPreferredLanguage(savedLang);
      }
    } catch {
      // localStorage may fail in restricted environments
    }
  }, []);

  // Fetch comments with current user token to populate persisted like/dislike reactions
  const loadComments = useCallback(
    async (targetPage = 1, append = false, userOverride?: User | null) => {
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        const headers: HeadersInit = {};
        const activeUser =
          userOverride !== undefined ? userOverride : auth.currentUser;

        if (activeUser) {
          const token = await activeUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }

        const res = await fetch(
          `/api/comments?videoId=${encodeURIComponent(normVideoId)}&sortBy=${sortOrder}&page=${targetPage}&limit=20`,
          { headers, cache: "no-store" }
        );

        if (res.ok) {
          const data = await res.json();
          if (append) {
            setComments((prev) => [...prev, ...(data.comments || [])]);
          } else {
            setComments(data.comments || []);
          }
          setTotalComments(data.totalComments || 0);
          setHasMore(Boolean(data.hasMore));
          setPage(targetPage);
        }
      } catch (err) {
        console.error("Failed to load comments:", err);
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [normVideoId, sortOrder]
  );

  // Listen to Firebase authentication & fetch comments with verified auth token
  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!isMounted) return;
      setCurrentUser(user);
      setAuthResolved(true);

      // Load comments with the authenticated user credentials on page load/reload
      loadComments(1, false, user);

      if (user) {
        const googlePhoto = user.providerData?.find(
          (p) => p.providerId === "google.com"
        )?.photoURL;
        const fallbackPhoto = googlePhoto || user.photoURL || null;

        try {
          const token = await user.getIdToken();

          // 1. Fetch channel profile image
          const res = await fetch("/api/channels?mine=true", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          if (res.ok && isMounted) {
            const data = await res.json();
            if (data.channel?.profileImagePath) {
              const resolved = resolveProfileImageUrl(data.channel.profileImagePath);
              setCurrentUserProfileImage(resolved || fallbackPhoto);
            } else {
              setCurrentUserProfileImage(fallbackPhoto);
            }
          } else if (isMounted) {
            setCurrentUserProfileImage(fallbackPhoto);
          }

          // 2. Fetch user preferences (including preferred translation language)
          const prefRes = await fetch("/api/user-data", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          if (prefRes.ok && isMounted) {
            const prefData = await prefRes.json();
            if (prefData.preferredLanguage) {
              setPreferredLanguage(prefData.preferredLanguage);
              try {
                localStorage.setItem("streamly_preferred_comment_language", prefData.preferredLanguage);
              } catch {
                // Ignore localStorage errors
              }
            }
          }
        } catch {
          if (isMounted) setCurrentUserProfileImage(fallbackPhoto);
        }
      } else {
        if (isMounted) setCurrentUserProfileImage(null);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [loadComments]);

  // Close menus on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (sortMenuRef.current && !sortMenuRef.current.contains(event.target as Node)) {
        setIsSortMenuOpen(false);
      }
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setIsLangMenuOpen(false);
      }
    }
    if (isSortMenuOpen || isLangMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isSortMenuOpen, isLangMenuOpen]);

  // Re-fetch comments when sort order or video ID changes (after initial auth resolution)
  useEffect(() => {
    if (authResolved) {
      loadComments(1, false);
    }
  }, [authResolved, loadComments]);

  // Handle changing preferred language
  async function handleSelectLanguage(code: string) {
    setPreferredLanguage(code);
    setIsLangMenuOpen(false);

    try {
      localStorage.setItem("streamly_preferred_comment_language", code);
      if (currentUser) {
        const token = await currentUser.getIdToken();
        await fetch("/api/user-data", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: "setPreferredLanguage",
            language: code,
          }),
        });
      }
    } catch (err) {
      console.error("Failed to persist preferred language:", err);
    }
  }

  // Post top-level comment
  async function handlePostComment({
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
    const res = await fetch("/api/comments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        videoId: normVideoId,
        text,
        mentionedUsers,
        captchaToken,
        captchaSolution,
      }),
    });

    if (!res.ok) {
      const data = await res.json();
      const err = new Error(data.error || "Could not post comment.") as Error & { requiresCaptcha?: boolean };
      err.requiresCaptcha = data.requiresCaptcha;
      throw err;
    }

    const data = await res.json();
    const newComment = data.comment as PublicComment;

    // Add to top of list and update count
    setComments((prev) => [newComment, ...prev]);
    setTotalComments((prev) => prev + 1);
  }

  // Handle comment deletion
  function handleCommentDeleted(deletedId: string, parentCommentId: string | null) {
    if (parentCommentId) {
      // Reply deleted
      setTotalComments((prev) => Math.max(0, prev - 1));
    } else {
      // Top-level comment deleted
      setComments((prev) =>
        prev
          .map((c) => {
            if (c.id === deletedId) {
              if (c.replyCount > 0) {
                // Keep placeholder if replies exist
                return { ...c, isDeleted: true, text: "[Comment deleted]" };
              }
              // If no replies, filter out
              return null;
            }
            return c;
          })
          .filter((c): c is PublicComment => c !== null)
      );
      setTotalComments((prev) => Math.max(0, prev - 1));
    }
  }

  // Handle comment update (e.g. after edit)
  function handleCommentUpdated(updatedComment: PublicComment) {
    setComments((prev) =>
      prev.map((c) => (c.id === updatedComment.id ? updatedComment : c))
    );
  }

  function handleReplyAdded() {
    setTotalComments((prev) => prev + 1);
  }

  function handleReactionChange(
    commentId: string,
    reaction: CommentReactionType | null,
    likeCount: number,
    dislikeCount: number
  ) {
    setComments((prev) =>
      prev.map((c) =>
        c.id === commentId
          ? { ...c, userReaction: reaction, likeCount, dislikeCount }
          : c
      )
    );
  }

  const allCommenters = React.useMemo(() => {
    return comments.map((c) => ({
      username: c.username,
      userId: c.channelId || c.userId,
    }));
  }, [comments]);

  return (
    <section className="mt-6 border-t border-zinc-200/60 pt-6 dark:border-zinc-800">
      {/* A. Comment Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <h2 className="text-lg sm:text-xl font-bold text-zinc-900 dark:text-zinc-100">
            <span>{totalComments.toLocaleString()}</span>{" "}
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">
              {totalComments === 1 ? "Comment" : "Comments"}
            </span>
          </h2>

          {/* Sorting Dropdown Control */}
          <div className="relative" ref={sortMenuRef}>
            <button
              type="button"
              onClick={() => setIsSortMenuOpen((prev) => !prev)}
              className="flex cursor-pointer items-center gap-2 rounded-full px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="21" y1="6" x2="3" y2="6" />
                <line x1="17" y1="12" x2="3" y2="12" />
                <line x1="11" y1="18" x2="3" y2="18" />
              </svg>
              <span>
                {SORT_OPTIONS.find((s) => s.id === sortOrder)?.label || "Sort by"}
              </span>
            </button>

            {isSortMenuOpen && (
              <div className="absolute left-0 z-30 mt-1.5 w-44 overflow-hidden rounded-xl border border-zinc-200 bg-white py-1.5 shadow-xl ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900">
                {SORT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setSortOrder(option.id);
                      setIsSortMenuOpen(false);
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between px-4 py-2 text-left text-xs transition ${
                      sortOrder === option.id
                        ? "bg-zinc-100 font-semibold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                        : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    <span>{option.label}</span>
                    {sortOrder === option.id && (
                      <svg className="h-4 w-4 text-blue-600 dark:text-blue-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Preferred Translation Language Selector */}
        <div className="relative" ref={langMenuRef}>
          <button
            type="button"
            onClick={() => setIsLangMenuOpen((prev) => !prev)}
            className="flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-95 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
            title="Choose preferred translation language"
          >
            <svg className="h-3.5 w-3.5 text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
            <span className="hidden sm:inline text-zinc-500 dark:text-zinc-400">Translate to:</span>
            <span className="font-semibold text-blue-600 dark:text-blue-400">
              {getLanguageName(preferredLanguage)}
            </span>
            <svg className="h-3 w-3 text-zinc-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {isLangMenuOpen && (
            <div className="absolute right-0 z-30 mt-1.5 max-h-72 w-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white py-1 shadow-xl ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="border-b border-zinc-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400 dark:border-zinc-800">
                Translation Language
              </div>
              {SUPPORTED_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => handleSelectLanguage(lang.code)}
                  className={`flex w-full cursor-pointer items-center justify-between px-3.5 py-2 text-left text-xs transition ${
                    preferredLanguage === lang.code
                      ? "bg-blue-50 font-semibold text-blue-600 dark:bg-blue-950/40 dark:text-blue-400"
                      : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                  }`}
                >
                  <span>
                    {lang.name}{" "}
                    <span className="text-[11px] text-zinc-400">({lang.nativeName})</span>
                  </span>
                  {preferredLanguage === lang.code && (
                    <svg className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* B. Comment Input Composer */}
      <CommentInput
        currentUser={currentUser}
        currentUserProfileImage={currentUserProfileImage}
        placeholder="Add a comment..."
        submitLabel="Comment"
        onSubmit={handlePostComment}
      />

      {/* C & D. Comments List */}
      <div className="mt-6 space-y-1">
        {isLoading ? (
          /* Loading Skeletons */
          <div className="space-y-6 pt-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex gap-4 animate-pulse">
                <div className="h-10 w-10 rounded-full bg-zinc-200 dark:bg-zinc-800 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/4 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-3 w-1/3 rounded bg-zinc-200 dark:bg-zinc-800" />
                </div>
              </div>
            ))}
          </div>
        ) : comments.length === 0 ? (
          /* Empty State */
          <div className="py-12 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500">
              <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
              No comments yet
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Be the first to share what you think!
            </p>
          </div>
        ) : (
          /* Comments List */
          comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              currentUser={currentUser}
              currentUserProfileImage={currentUserProfileImage}
              videoId={normVideoId}
              preferredLanguage={preferredLanguage}
              allCommenters={allCommenters}
              onCommentDeleted={handleCommentDeleted}
              onReplyAdded={handleReplyAdded}
              onCommentUpdated={handleCommentUpdated}
              onReactionChange={handleReactionChange}
            />
          ))
        )}

        {/* Pagination: Load More */}
        {hasMore && !isLoading && (
          <div className="pt-6 text-center">
            <button
              type="button"
              onClick={() => loadComments(page + 1, true)}
              disabled={isLoadingMore}
              className="cursor-pointer rounded-full border border-zinc-300 px-6 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-95 disabled:cursor-wait dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {isLoadingMore ? (
                <span className="flex items-center gap-2">
                  <svg className="h-3.5 w-3.5 animate-spin text-zinc-500" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Loading more...</span>
                </span>
              ) : (
                "Load more comments"
              )}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
