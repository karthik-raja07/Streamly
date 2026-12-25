"use client";

import React, { useEffect, useRef } from "react";
import CommentAvatar from "./CommentAvatar";
import type { MentionCandidate } from "./types";

interface MentionDropdownProps {
  candidates: MentionCandidate[];
  selectedIndex: number;
  onSelect: (candidate: MentionCandidate) => void;
  isLoading: boolean;
}

export default function MentionDropdown({
  candidates,
  selectedIndex,
  onSelect,
  isLoading,
}: MentionDropdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-scroll selected item into view
  useEffect(() => {
    if (!containerRef.current) return;
    const items = containerRef.current.querySelectorAll("[data-mention-item]");
    const activeItem = items[selectedIndex] as HTMLElement | undefined;
    if (activeItem) {
      activeItem.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  if (isLoading && candidates.length === 0) {
    return (
      <div className="absolute z-50 mt-1 max-h-48 w-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2 p-2 text-xs text-zinc-500 dark:text-zinc-400">
          <svg className="h-4 w-4 animate-spin text-zinc-400" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
          <span>Searching creators...</span>
        </div>
      </div>
    );
  }

  if (candidates.length === 0) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      className="absolute z-50 mt-1 max-h-56 w-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white py-1 shadow-xl ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
        Mention a creator
      </div>
      {candidates.map((candidate, idx) => {
        const isSelected = idx === selectedIndex;
        return (
          <button
            key={candidate.username}
            data-mention-item
            type="button"
            onMouseDown={(e) => {
              // Prevent textarea blur before selection occurs
              e.preventDefault();
              onSelect(candidate);
            }}
            className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs transition ${
              isSelected
                ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
            }`}
          >
            <CommentAvatar
              src={candidate.profilePicture}
              name={candidate.username}
              size="xs"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{candidate.username}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
}

