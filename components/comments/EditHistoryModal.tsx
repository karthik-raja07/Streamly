"use client";

import React, { useEffect } from "react";
import CommentAvatar from "./CommentAvatar";
import { formatRelativeTime } from "./utils";
import type { PublicComment } from "./types";

interface EditHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  comment: PublicComment;
}

export default function EditHistoryModal({
  isOpen,
  onClose,
  comment,
}: EditHistoryModalProps) {
  // Close on Escape key
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    if (isOpen) {
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const history = comment.editHistory || [];
  const currentVersion = comment.version || history.length + 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-history-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 dark:bg-zinc-900 dark:ring-zinc-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <CommentAvatar
              src={comment.profilePicture}
              name={comment.username}
              size="sm"
            />
            <div>
              <h3
                id="edit-history-title"
                className="text-sm font-bold text-zinc-900 dark:text-zinc-100"
              >
                Comment edit history
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                @{comment.username}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            aria-label="Close dialog"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Versions Timeline */}
        <div className="max-h-96 space-y-4 overflow-y-auto p-5">
          {/* Current / Latest Version */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 dark:border-blue-900/40 dark:bg-blue-950/20">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-blue-700 dark:text-blue-300">
                Version {currentVersion} (Current)
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {formatRelativeTime(comment.updatedAt)}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-zinc-900 dark:text-zinc-100">
              {comment.text}
            </p>
          </div>

          {/* Previous Historical Versions */}
          {history.length > 0 ? (
            history
              .slice()
              .reverse()
              .map((h, idx) => (
                <div
                  key={`${h.version}-${idx}`}
                  className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">
                      Version {h.version}
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {formatRelativeTime(h.editedAt)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-zinc-700 dark:text-zinc-300">
                    {h.text}
                  </p>
                </div>
              ))
          ) : (
            <p className="py-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No previous versions available.
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-full bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200 active:scale-95 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

