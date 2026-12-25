export type CommentReactionType = "like" | "dislike";

export interface MentionedUser {
  userId?: string;
  username: string;
}

export interface PublicCommentHistoryEntry {
  version: number;
  text: string;
  editedAt: string;
}

export interface PublicComment {
  id: string;
  videoId: string;
  userId: string;
  channelId?: string | null;
  username: string;
  profilePicture: string | null;
  text: string;
  originalText?: string;
  parentCommentId: string | null;
  mentionedUsers: MentionedUser[];
  likeCount: number;
  dislikeCount: number;
  replyCount: number;
  userReaction: CommentReactionType | null;
  version: number;
  detectedLanguage?: string | null;
  editHistory?: PublicCommentHistoryEntry[];
  createdAt: string;
  updatedAt: string;
  isEdited: boolean;
  isDeleted: boolean;
  moderationStatus?: ModerationStatus;
}

export type ModerationStatus =
  | "approved"
  | "pending"
  | "flagged"
  | "hidden"
  | "removed";

export type ReportReason =
  | "spam"
  | "harassment"
  | "hate_speech"
  | "abusive"
  | "inappropriate"
  | "malicious_links"
  | "other";

export interface ReportReasonOption {
  value: ReportReason;
  label: string;
  description: string;
}

export const REPORT_REASONS: ReportReasonOption[] = [
  {
    value: "spam",
    label: "Spam or misleading content",
    description: "Advertisements, repetitive comments, scam links, or deceptive text.",
  },
  {
    value: "harassment",
    label: "Harassment or bullying",
    description: "Threats, targeted harassment, or cyberbullying directed at individuals.",
  },
  {
    value: "hate_speech",
    label: "Hate speech",
    description: "Attacks or derogatory language targeting protected characteristics.",
  },
  {
    value: "abusive",
    label: "Offensive or abusive language",
    description: "Extreme profanity, vulgarity, or personal insults.",
  },
  {
    value: "inappropriate",
    label: "Inappropriate content",
    description: "Sexually explicit content, violence, or dangerous material.",
  },
  {
    value: "malicious_links",
    label: "Malicious links",
    description: "Phishing links, malware downloads, or suspicious URL shorteners.",
  },
  {
    value: "other",
    label: "Other",
    description: "Any other behavior violating Streamly community guidelines.",
  },
];

export type CommentSortOrder = "top" | "newest" | "oldest" | "liked";

export interface MentionCandidate {
  username: string;
  profilePicture: string | null;
  userId?: string;
}

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
}


