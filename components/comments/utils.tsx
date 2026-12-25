import React from "react";
import Link from "next/link";
import type { MentionedUser, SupportedLanguage } from "./types";

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: "en", name: "English", nativeName: "English" },
  { code: "ta", name: "Tamil", nativeName: "தமிழ்" },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी" },
  { code: "te", name: "Telugu", nativeName: "తెలుగు" },
  { code: "ml", name: "Malayalam", nativeName: "മലയാളം" },
  { code: "kn", name: "Kannada", nativeName: "ಕನ್ನಡ" },
  { code: "bn", name: "Bengali", nativeName: "বাংলা" },
  { code: "es", name: "Spanish", nativeName: "Español" },
  { code: "fr", name: "French", nativeName: "Français" },
  { code: "de", name: "German", nativeName: "Deutsch" },
  { code: "ja", name: "Japanese", nativeName: "日本語" },
  { code: "ar", name: "Arabic", nativeName: "العربية" },
];

export function getLanguageName(code: string): string {
  const match = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code === code.toLowerCase().trim()
  );
  return match ? match.name : code;
}

export function resolveProfileImageUrl(urlOrPath?: string | null): string | null {
  if (!urlOrPath) return null;
  const trimmed = urlOrPath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  if (cloudName) {
    return `https://res.cloudinary.com/${cloudName}/image/upload/${trimmed}`;
  }
  return null;
}

export function formatRelativeTime(dateString: string | Date): string {
  const date = typeof dateString === "string" ? new Date(dateString) : dateString;
  const now = new Date();
  const diffInSeconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));

  if (diffInSeconds < 45) {
    return "just now";
  }

  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) {
    return diffInMinutes === 1 ? "1 minute ago" : `${diffInMinutes} minutes ago`;
  }

  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) {
    return diffInHours === 1 ? "1 hour ago" : `${diffInHours} hours ago`;
  }

  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays < 30) {
    return diffInDays === 1 ? "1 day ago" : `${diffInDays} days ago`;
  }

  const diffInMonths = Math.floor(diffInDays / 30);
  if (diffInMonths < 12) {
    return diffInMonths === 1 ? "1 month ago" : `${diffInMonths} months ago`;
  }

  const diffInYears = Math.floor(diffInDays / 365);
  return diffInYears === 1 ? "1 year ago" : `${diffInYears} years ago`;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Safely parses comment text and renders @mentions as styled elements.
 * Prevents any XSS by using standard React children rather than dangerouslySetInnerHTML.
 * Supports usernames with spaces (e.g. @Karthik Raja, @yt channel).
 */
export function renderFormattedCommentText(
  text: string,
  mentionedUsers: MentionedUser[] = [],
  knownUsers: MentionedUser[] = []
): React.ReactNode {
  if (!text) return null;

  // Deduplicate users by lowercase username
  const allUsers = [...mentionedUsers, ...knownUsers];
  const userMap = new Map<string, MentionedUser>();
  for (const u of allUsers) {
    if (u && u.username) {
      userMap.set(u.username.toLowerCase().trim(), u);
    }
  }

  // Multi-word known usernames (e.g. "Karthik Raja", "yt channel")
  const multiWordKnown = Array.from(userMap.values())
    .map((u) => u.username.trim())
    .filter((name) => name.includes(" "))
    .sort((a, b) => b.length - a.length);

  const multiWordKnownPatterns = multiWordKnown.map(
    (name) => `@${escapeRegex(name)}(?![a-zA-Z0-9_])`
  );

  // Single-word known usernames
  const singleWordKnown = Array.from(userMap.values())
    .map((u) => u.username.trim())
    .filter((name) => !name.includes(" "))
    .sort((a, b) => b.length - a.length);

  const singleWordKnownPatterns = singleWordKnown.map(
    (name) => `@${escapeRegex(name)}(?![a-zA-Z0-9_])`
  );

  // Title-cased names with spaces, e.g. @Karthik Raja, @John Doe
  const titleCasePattern = `@[A-Z][a-zA-Z0-9_\\-\\.]+(?:\\s+[A-Z][a-zA-Z0-9_\\-\\.]+)+`;

  // Multi-word usernames at end of text or before punctuation/emoji
  const endOrPunctPattern = `@[a-zA-Z0-9_\\-\\.]+(?:\\s+[a-zA-Z0-9_\\-\\.]+)+(?=(?:\\s*[,.:;!?~()\\[\\]{}"'\\/\\\\]|\\s*[\\u{1F000}-\\u{1FFFF}]|\\s*$))`;

  // Standard single-word mentions, e.g. @karthik, @yt_channel
  const singleWordPattern = `@[a-zA-Z0-9_\\-\\.]+`;

  // Order of precedence:
  // 1. Multi-word known usernames (longest first)
  // 2. Title-case multi-word mentions (@Karthik Raja)
  // 3. Multi-word mentions before punctuation/emoji/end
  // 4. Single-word known usernames
  // 5. General single-word mentions
  const combinedPatterns = [
    ...multiWordKnownPatterns,
    titleCasePattern,
    endOrPunctPattern,
    ...singleWordKnownPatterns,
    singleWordPattern,
  ].filter(Boolean);

  const masterRegex = new RegExp(`(${combinedPatterns.join("|")})`, "gu");
  const parts = text.split(masterRegex);

  return parts.map((part, index) => {
    if (part.startsWith("@") && part.length > 1) {
      const username = part.slice(1).trim();
      const match = userMap.get(username.toLowerCase());

      // If we have an associated channel/user id or simply an @mention
      if (match?.userId) {
        return (
          <Link
            key={index}
            href={`/channel/${match.userId}`}
            className="font-medium text-blue-600 hover:underline dark:text-blue-400"
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </Link>
        );
      }

      return (
        <span
          key={index}
          className="font-medium text-blue-600 dark:text-blue-400"
        >
          {part}
        </span>
      );
    }

    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

