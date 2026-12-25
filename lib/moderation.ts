/**
 * STREAMLY COMMENT MODERATION & CONTENT SECURITY ENGINE
 *
 * Provides comprehensive server-side content validation, text normalization,
 * profanity/abuse detection, spam filtering, and URL safety inspection.
 */

export interface ModerationResult {
  action: "allow" | "block" | "flag";
  moderationStatus: "approved" | "pending" | "flagged";
  reason?: string;
  category?: string;
  details?: string;
}

// Common leetspeak substitutions
const LEET_MAP: Record<string, string> = {
  "@": "a",
  "4": "a",
  "8": "b",
  "3": "e",
  "1": "i",
  "!": "i",
  "|": "l",
  "0": "o",
  "5": "s",
  "$": "s",
  "7": "t",
  "+": "t",
  "v": "u",
};

// Zero-width and invisible characters
const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF\u00AD\u2060\u200E\u200F]/g;

// Severe abusive / hate speech terms (immediate BLOCK)
const SEVERE_ABUSIVE_TERMS: string[] = [
  // Hate speech & severe slurs (censored / standard filter patterns)
  "nigger",
  "nigga",
  "faggot",
  "fag",
  "kike",
  "chink",
  "spic",
  "retard",
  "kill yourself",
  "kys",
  "die in a fire",
  "i will kill you",
  "child porn",
  "cp link",
  // Common severe Indian language abuses
  "madarchod",
  "bhenchod",
  "behenchod",
  "chutiya",
  "gandu",
  "lavde",
  "bsdk",
  "bhosdike",
  "thevidiya",
  "punda",
  "oombu",
  "thevidya",
  "koothi",
];

// Moderate vulgarity / questionable words (FLAG for moderator review)
const QUESTIONABLE_TERMS: string[] = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dickhead",
  "cunt",
  "whore",
  "slut",
  "motherfucker",
  "kamina",
  "harami",
  "saala",
];

// Known IP loggers, phishing domains, and malicious redirectors
const MALICIOUS_DOMAINS: string[] = [
  "grabify.link",
  "iplogger.org",
  "iplogger.com",
  "iplogger.ru",
  "2no.co",
  "yip.su",
  "blasze.com",
  "free-crypto-giveaway",
  "whatsapp-free-money",
  "streamly-free-coins",
  "free-gift-cards-claim",
  "login-verify-account",
];

// Dangerous file extensions in URLs
const DANGEROUS_EXTENSIONS_REGEX =
  /\.(exe|scr|bat|cmd|pif|vbs|msi|apk|jar|sh)(\?.*)?$/i;

// Safe, trusted domains that are always permitted
const TRUSTED_DOMAINS: string[] = [
  "youtube.com",
  "youtu.be",
  "streamly.com",
  "google.com",
  "wikipedia.org",
  "github.com",
  "stackoverflow.com",
  "reddit.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "linkedin.com",
  "facebook.com",
  "medium.com",
  "cloudinary.com",
];

/**
 * Normalizes user-submitted text by folding case, removing zero-width chars,
 * converting leetspeak, and removing inter-letter separators.
 */
export function normalizeText(text: string): {
  clean: string;
  normalized: string;
  compact: string;
} {
  // 1. Remove zero-width & invisible characters
  const clean = text.replace(ZERO_WIDTH_REGEX, "").trim();

  // 2. Unicode normalization (NFKC) + lowercase
  const normalized = clean.normalize("NFKC").toLowerCase();

  // 3. Convert leet characters
  let leetConverted = "";
  for (const ch of normalized) {
    leetConverted += LEET_MAP[ch] || ch;
  }

  // 4. Compact version without spaces and punctuation between letters
  const compact = leetConverted.replace(/[^a-z0-9]/gi, "");

  return { clean, normalized: leetConverted, compact };
}

/**
 * Validates links inside comment text for safety.
 */
export function inspectLinks(text: string): {
  hasLinks: boolean;
  isMalicious: boolean;
  maliciousReason?: string;
  links: string[];
} {
  const urlRegex =
    /((?:https?:\/\/|www\.)[^\s<>"'{}|\\^`]+|[a-zA-Z0-9-]+\.(?:com|org|net|io|ru|xyz|top|link|tk|ml|ga|cf|gq|click|download)\b[^\s<>"'{}|\\^`]*)/gi;

  const matches = text.match(urlRegex) || [];
  if (matches.length === 0) {
    return { hasLinks: false, isMalicious: false, links: [] };
  }

  const links = matches.map((m) => (m.startsWith("http") ? m : `https://${m}`));

  for (const urlStr of links) {
    try {
      const parsed = new URL(urlStr);
      const hostname = parsed.hostname.toLowerCase();

      // Check against known IP loggers & malicious domains
      for (const badDomain of MALICIOUS_DOMAINS) {
        if (hostname === badDomain || hostname.endsWith(`.${badDomain}`)) {
          return {
            hasLinks: true,
            isMalicious: true,
            maliciousReason: `Link to known malicious or tracking domain "${badDomain}"`,
            links,
          };
        }
      }

      // Check dangerous executable extensions
      if (DANGEROUS_EXTENSIONS_REGEX.test(parsed.pathname)) {
        return {
          hasLinks: true,
          isMalicious: true,
          maliciousReason: "Link contains dangerous executable download",
          links,
        };
      }

      // Check IP address as hostname (often used for bypassing domain reputation)
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(hostname)) {
        return {
          hasLinks: true,
          isMalicious: true,
          maliciousReason: "Direct IP address links are not permitted for security reasons",
          links,
        };
      }
    } catch {
      // Invalid URL format
    }
  }

  return { hasLinks: true, isMalicious: false, links };
}

/**
 * Checks for excessive repetitive characters or words.
 */
export function checkRepetitiveText(text: string): {
  isSpam: boolean;
  reason?: string;
} {
  // 1. Single character repeated 15+ times (e.g. "aaaaaaaaaaaaaaa" or "!!!!!...")
  const singleCharRepeatRegex = /(.)\1{14,}/;
  if (singleCharRepeatRegex.test(text)) {
    return {
      isSpam: true,
      reason: "Excessive repetitive characters detected.",
    };
  }

  // 2. Single word repeated 8+ times (e.g. "free free free free free free free free")
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/gi, ""))
    .filter((w) => w.length > 1);

  if (words.length >= 8) {
    const wordCounts: Record<string, number> = {};
    for (const w of words) {
      wordCounts[w] = (wordCounts[w] || 0) + 1;
      if (wordCounts[w] >= 8 && wordCounts[w] / words.length > 0.6) {
        return {
          isSpam: true,
          reason: `Excessive repetition of word "${w}".`,
        };
      }
    }
  }

  // 3. Repeated identical lines or sentences
  const lines = text
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3);

  if (lines.length >= 4) {
    const uniqueLines = new Set(lines);
    if (uniqueLines.size === 1) {
      return {
        isSpam: true,
        reason: "Duplicate sentences repeated multiple times.",
      };
    }
  }

  return { isSpam: false };
}

/**
 * Checks for excessive emojis and special characters.
 */
export function checkEmojisAndSymbols(text: string): {
  isSpam: boolean;
  reason?: string;
} {
  // Emoji regex matching Unicode emojis and combinations
  const emojiRegex =
    /(\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F)/gu;
  const emojis = text.match(emojiRegex) || [];

  // Consecutive identical emojis (e.g. 10+ identical in a row)
  const consecutiveEmojiRegex =
    /(\p{Extended_Pictographic}|\p{Emoji_Presentation})\1{9,}/gu;
  if (consecutiveEmojiRegex.test(text)) {
    return {
      isSpam: true,
      reason: "Excessive consecutive identical emojis detected.",
    };
  }

  // More than 25 emojis in a single comment
  if (emojis.length > 25) {
    return {
      isSpam: true,
      reason: "Comment contains an excessive number of emojis.",
    };
  }

  // Excessive special characters (e.g., !?!?!?!?!?!?!? > 15 symbols)
  const symbolStreakRegex = /([!?~#%&*=\-_$^\\])\1{14,}/;
  if (symbolStreakRegex.test(text)) {
    return {
      isSpam: true,
      reason: "Excessive repetitive special characters detected.",
    };
  }

  // Ratio of special characters: allow Unicode letters, combining marks, numbers, whitespace, and normal punctuation
  const nonWordNonSpace = text.replace(/[\p{L}\p{M}\p{N}\s.,!?'"():;\-@#]/gu, "");
  if (text.length > 20 && nonWordNonSpace.length / text.length > 0.65) {
    return {
      isSpam: true,
      reason: "Comment consists predominantly of non-standard symbols.",
    };
  }

  return { isSpam: false };
}

/**
 * Comprehensive server-side comment content validator.
 * Evaluates text against profanity, abusive terms, spam patterns, links, and repetitive flooding.
 */
export function evaluateCommentContent(text: string): ModerationResult {
  if (!text || !text.trim()) {
    return {
      action: "block",
      moderationStatus: "approved",
      reason: "Comment cannot be empty.",
    };
  }

  const { clean, normalized, compact } = normalizeText(text);

  if (clean.length > 1000) {
    return {
      action: "block",
      moderationStatus: "approved",
      reason: "Comment exceeds the maximum length of 1,000 characters.",
    };
  }

  // 1. Severe Abusive / Hate Speech Check (BLOCK)
  for (const severe of SEVERE_ABUSIVE_TERMS) {
    const wordRegex = new RegExp(`\\b${severe.replace(/\s+/g, "\\s*")}\\b`, "i");
    if (wordRegex.test(normalized) || compact.includes(severe.replace(/\s+/g, ""))) {
      return {
        action: "block",
        moderationStatus: "flagged",
        category: "abusive",
        reason:
          "Comment blocked: Contains abusive, profane, or offensive language that violates Streamly community guidelines.",
        details: `Violates policy against abusive content: matched "${severe}".`,
      };
    }
  }

  // 2. Malicious Links Inspection (BLOCK or FLAG)
  const linkCheck = inspectLinks(clean);
  if (linkCheck.isMalicious) {
    return {
      action: "block",
      moderationStatus: "flagged",
      category: "malicious_links",
      reason: `Comment blocked: ${linkCheck.maliciousReason || "Unsafe link detected"}.`,
      details: linkCheck.maliciousReason,
    };
  }

  // 3. Repetitive text & spam flood (BLOCK)
  const repeatCheck = checkRepetitiveText(clean);
  if (repeatCheck.isSpam) {
    return {
      action: "block",
      moderationStatus: "flagged",
      category: "spam",
      reason: `Comment blocked: ${repeatCheck.reason || "Excessive repetition detected"}.`,
      details: repeatCheck.reason,
    };
  }

  // 4. Excessive Emojis & Symbols (BLOCK or FLAG)
  const emojiCheck = checkEmojisAndSymbols(clean);
  if (emojiCheck.isSpam) {
    return {
      action: "block",
      moderationStatus: "flagged",
      category: "spam",
      reason: `Comment blocked: ${emojiCheck.reason || "Excessive symbols or emojis"}.`,
      details: emojiCheck.reason,
    };
  }

  // 5. Questionable / Borderline Terms (FLAG for review instead of outright blocking)
  for (const term of QUESTIONABLE_TERMS) {
    const wordRegex = new RegExp(`\\b${term}\\b`, "i");
    if (wordRegex.test(normalized)) {
      return {
        action: "flag",
        moderationStatus: "pending",
        category: "abusive",
        reason: "Comment contains questionable language and is held for moderator review.",
        details: `Held for review: contains "${term}".`,
      };
    }
  }

  // 6. External non-whitelisted links: Flag for moderator review (prevents spam while keeping safe)
  if (linkCheck.hasLinks) {
    const hasUntrusted = linkCheck.links.some((l) => {
      try {
        const h = new URL(l).hostname.toLowerCase();
        return !TRUSTED_DOMAINS.some((td) => h === td || h.endsWith(`.${td}`));
      } catch {
        return true;
      }
    });

    if (hasUntrusted) {
      return {
        action: "flag",
        moderationStatus: "pending",
        category: "unverified_links",
        reason:
          "Comment contains an external link and has been submitted for moderator review.",
        details: "External link pending verification.",
      };
    }
  }

  // Content is clean and permitted
  return {
    action: "allow",
    moderationStatus: "approved",
  };
}

