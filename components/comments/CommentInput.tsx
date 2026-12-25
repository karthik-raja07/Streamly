"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { User, signInWithPopup } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import MentionDropdown from "./MentionDropdown";
import CommentAvatar from "./CommentAvatar";
import CaptchaModal from "./CaptchaModal";
import type { MentionCandidate, MentionedUser } from "./types";

interface CommentInputProps {
  currentUser: User | null;
  currentUserProfileImage?: string | null;
  placeholder?: string;
  submitLabel?: string;
  autoFocus?: boolean;
  initialValue?: string;
  onSubmit: (data: {
    text: string;
    mentionedUsers: MentionedUser[];
    captchaToken?: string;
    captchaSolution?: string;
  }) => Promise<void>;
  onCancel?: () => void;
  isReply?: boolean;
}

export default function CommentInput({
  currentUser,
  currentUserProfileImage,
  placeholder = "Add a comment...",
  submitLabel = "Comment",
  autoFocus = false,
  initialValue = "",
  onSubmit,
  onCancel,
  isReply = false,
}: CommentInputProps) {
  const [text, setText] = useState(initialValue);
  const [isFocused, setIsFocused] = useState(autoFocus || initialValue.length > 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Security Check / CAPTCHA State
  const [showCaptcha, setShowCaptcha] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<{
    text: string;
    mentionedUsers: MentionedUser[];
  } | null>(null);

  // Mention State
  const [mentionedUsers, setMentionedUsers] = useState<MentionedUser[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState<number>(-1);
  const [candidates, setCandidates] = useState<MentionCandidate[]>([]);
  const [isSearchingMentions, setIsSearchingMentions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea
  const adjustHeight = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.max(textarea.scrollHeight, isReply ? 36 : 40)}px`;
    }
  }, [isReply]);

  useEffect(() => {
    adjustHeight();
  }, [text, adjustHeight]);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  // Debounced mention search
  useEffect(() => {
    if (mentionQuery === null) {
      setCandidates([]);
      return;
    }

    let active = true;
    setIsSearchingMentions(true);

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/comments/mentions?query=${encodeURIComponent(mentionQuery)}`
        );
        if (res.ok && active) {
          const data = await res.json();
          setCandidates(data.users || []);
          setSelectedIndex(0);
        }
      } catch (err) {
        console.error("Mention search error:", err);
      } finally {
        if (active) setIsSearchingMentions(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mentionQuery]);

  // Check cursor position for @ mentions
  function handleTextChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const val = e.target.value;
    setText(val);
    if (errorMessage) setErrorMessage(null);

    const cursor = e.target.selectionStart;
    const textBeforeCursor = val.slice(0, cursor);
    const lastAtIndex = textBeforeCursor.lastIndexOf("@");

    if (lastAtIndex !== -1) {
      // Check if there is space between @ and cursor or if it's a clean token
      const query = textBeforeCursor.slice(lastAtIndex + 1);
      // Valid mention handle query: no spaces, newlines, or extra symbols
      if (!/[\s\n]/.test(query) && query.length <= 30) {
        setMentionQuery(query);
        setMentionIndex(lastAtIndex);
        return;
      }
    }

    setMentionQuery(null);
    setMentionIndex(-1);
  }

  // Handle selecting a candidate from mention dropdown
  function handleSelectMention(candidate: MentionCandidate) {
    if (mentionIndex === -1 || !textareaRef.current) return;

    const cursor = textareaRef.current.selectionStart;
    const before = text.slice(0, mentionIndex);
    const after = text.slice(cursor);
    const insertion = `@${candidate.username} `;
    const newText = `${before}${insertion}${after}`;

    setText(newText);
    setMentionQuery(null);
    setMentionIndex(-1);
    setCandidates([]);

    // Add to mentionedUsers if not already included
    setMentionedUsers((prev) => {
      if (prev.some((m) => m.username.toLowerCase() === candidate.username.toLowerCase())) {
        return prev;
      }
      return [
        ...prev,
        {
          username: candidate.username,
          userId: candidate.userId,
        },
      ];
    });

    // Re-focus and set cursor position after mention
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const nextPos = before.length + insertion.length;
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    }, 10);
  }

  // Handle Keyboard navigation for mention autocomplete
  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (candidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % candidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        if (candidates[selectedIndex]) {
          e.preventDefault();
          handleSelectMention(candidates[selectedIndex]);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionQuery(null);
        setCandidates([]);
        return;
      }
    }

    // Command/Ctrl + Enter to submit
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  }

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed || isSubmitting) return;

    if (trimmed.length > 1000) {
      setErrorMessage("Comment is too long (maximum 1,000 characters).");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onSubmit({ text: trimmed, mentionedUsers });
      setText("");
      setMentionedUsers([]);
      setIsFocused(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    } catch (err: unknown) {
      if ((err as { requiresCaptcha?: boolean })?.requiresCaptcha) {
        setPendingSubmission({ text: trimmed, mentionedUsers });
        setShowCaptcha(true);
        setErrorMessage(null);
      } else {
        const msg = err instanceof Error ? err.message : "Failed to post comment.";
        setErrorMessage(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCaptchaVerified(captchaToken: string, captchaSolution: string) {
    if (!pendingSubmission) return;
    setShowCaptcha(false);
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onSubmit({
        text: pendingSubmission.text,
        mentionedUsers: pendingSubmission.mentionedUsers,
        captchaToken,
        captchaSolution,
      });
      setText("");
      setMentionedUsers([]);
      setPendingSubmission(null);
      setIsFocused(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to post comment.";
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleCancel() {
    setText("");
    setMentionedUsers([]);
    setIsFocused(false);
    setErrorMessage(null);
    setMentionQuery(null);
    setCandidates([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    if (onCancel) onCancel();
  }

  // Signed-out State
  if (!currentUser) {
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400">
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
        </div>
        <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Sign in to join the conversation and leave a comment.
          </p>
          <button
            onClick={() => signInWithPopup(auth, googleProvider).catch(console.error)}
            className="flex cursor-pointer items-center gap-2 rounded-full border border-blue-600 px-4 py-1.5 text-xs font-semibold text-blue-600 transition hover:bg-blue-50 dark:border-blue-400 dark:text-blue-400 dark:hover:bg-blue-950/30 active:scale-95"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z" />
            </svg>
            Sign in
          </button>
        </div>
      </div>
    );
  }

  const googlePhoto = currentUser.providerData?.find(
    (p) => p.providerId === "google.com"
  )?.photoURL;
  const avatarUrl =
    currentUserProfileImage || googlePhoto || currentUser.photoURL || null;
  const displayName = currentUser.displayName || currentUser.email || "User";

  const charCount = text.length;
  const isOverLimit = charCount > 1000;
  const isValid = text.trim().length > 0 && !isOverLimit;

  return (
    <div className={`flex gap-3 sm:gap-4 ${isReply ? "mt-3" : "mt-6"}`}>
      {/* Left Column: Avatar */}
      <CommentAvatar
        src={avatarUrl}
        name={displayName}
        size={isReply ? "sm" : "lg"}
      />

      {/* Right Column: Input Box & Actions */}
      <div className="relative min-w-0 flex-1">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleTextChange}
          onFocus={() => setIsFocused(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          maxLength={1100}
          disabled={isSubmitting}
          className={`w-full resize-none bg-transparent pb-1 text-sm text-zinc-900 placeholder:text-zinc-500 focus:outline-hidden dark:text-zinc-100 dark:placeholder:text-zinc-500 border-b transition-all duration-200 ${
            isFocused
              ? "border-zinc-900 dark:border-zinc-100 border-b-2"
              : "border-zinc-300 dark:border-zinc-700"
          }`}
        />

        {/* Mention autocomplete dropdown */}
        {mentionQuery !== null && (
          <MentionDropdown
            candidates={candidates}
            selectedIndex={selectedIndex}
            onSelect={handleSelectMention}
            isLoading={isSearchingMentions}
          />
        )}

        {/* Error notification */}
        {errorMessage && (
          <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
            {errorMessage}
          </p>
        )}

        {/* Action Controls & Character Count (Shown on focus or when text is entered) */}
        {(isFocused || text.length > 0) && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            {/* Character counter */}
            <div className="flex items-center gap-1.5 text-xs">
              <span
                className={`font-medium ${
                  isOverLimit
                    ? "text-red-600 dark:text-red-400 font-bold"
                    : charCount > 900
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-zinc-400 dark:text-zinc-500"
                }`}
              >
                {charCount}
              </span>
              <span className="text-zinc-400 dark:text-zinc-500">/ 1,000</span>
            </div>

            {/* Cancel & Submit Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancel}
                disabled={isSubmitting}
                className="cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={!isValid || isSubmitting}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition shadow-xs active:scale-95 ${
                  isValid && !isSubmitting
                    ? "bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
                    : "bg-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:text-zinc-600"
                }`}
              >
                {isSubmitting ? (
                  <>
                    <svg className="h-3.5 w-3.5 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Posting...</span>
                  </>
                ) : (
                  submitLabel
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Security Check / CAPTCHA Modal */}
      <CaptchaModal
        isOpen={showCaptcha}
        onClose={() => {
          setShowCaptcha(false);
          setPendingSubmission(null);
        }}
        onVerified={handleCaptchaVerified}
      />
    </div>
  );
}

