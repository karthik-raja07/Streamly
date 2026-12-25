import { ObjectId } from "mongodb";

export type VideoVisibility = "public" | "private";

export interface ChannelDocument {
  _id: ObjectId;

  ownerUid: string;

  channelName: string;
  description: string;

  profileImagePath: string | null;
  bannerImagePath: string | null;

  subscriberCount: number;
  videoCount: number;

  createdAt: Date;
  updatedAt: Date;
}

export interface VideoDocument {
  _id: ObjectId;

  ownerUid: string;
  channelId: string;

  title: string;
  description: string;
  category: string;

  storagePath: string;
  thumbnailPath: string | null;

  durationSeconds: number | null;
  fileSize: number;
  mimeType: string;

  visibility: VideoVisibility;

  views: number;

  isLive?: boolean;
  liveStatus?: "live" | "ended";
  isShort?: boolean;
  aspectRatio?: string;

  createdAt: Date;
  updatedAt: Date;
}

export interface PublicChannel {
  channelId: string;
  channelName: string;
  description: string;

  profileImagePath: string | null;
  bannerImagePath: string | null;

  subscriberCount: number;
  videoCount: number;

  createdAt: string;
  updatedAt: string;
}

export interface LiveMessageDocument {
  _id: ObjectId;
  streamId: string;
  userId: string;
  userName: string;
  userPhoto?: string | null;
  message: string;
  createdAt: Date;
}

export interface MentionedUser {
  userId?: string;
  username: string;
}

export interface CommentEditHistoryEntry {
  version: number;
  text: string;
  editedAt: Date;
  editorId: string;
}

export interface CommentDocument {
  _id: ObjectId;
  videoId: string;
  userId: string;
  channelId?: string | null;
  username: string;
  profilePicture: string | null;
  text: string;
  originalText?: string;
  parentCommentId: ObjectId | null;
  mentionedUsers: MentionedUser[];
  likeCount: number;
  dislikeCount: number;
  replyCount: number;
  version?: number;
  createdAt: Date;
  updatedAt: Date;
  isEdited: boolean;
  isDeleted: boolean;

  // Multilingual & Edit History (Part 2)
  detectedLanguage?: string;
  editHistory?: CommentEditHistoryEntry[];
  language?: string;
  translations?: Record<string, string>;

  // Moderation (Part 3)
  moderationStatus?: ModerationStatus;
  reportCount?: number;
}

export interface CommentTranslationDocument {
  _id: ObjectId;
  commentId: ObjectId;
  sourceLanguage: string;
  targetLanguage: string;
  version: number;
  translatedText: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CommentReactionType = "like" | "dislike";

export interface CommentReactionDocument {
  _id: ObjectId;
  commentId: ObjectId;
  userId: string;
  reaction: CommentReactionType;
  createdAt: Date;
  updatedAt: Date;
}

export type CommentSortOrder = "top" | "newest" | "oldest" | "liked";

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

export interface CommentReportDocument {
  _id: ObjectId;
  commentId: ObjectId;
  videoId: string;
  reporterId: string;
  reason: ReportReason;
  reasonLabel: string;
  explanation?: string;
  status: "pending" | "reviewed" | "dismissed";
  reviewedBy?: string;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ModerationAuditLogDocument {
  _id: ObjectId;
  commentId: ObjectId;
  videoId?: string;
  moderatorId: string;
  moderatorName?: string;
  action: "approve" | "dismiss" | "hide" | "restore" | "remove";
  previousStatus: string;
  newStatus: string;
  reason: string;
  createdAt: Date;
}

export interface RateLimitDocument {
  _id: ObjectId;
  userId: string;
  action: string;
  timestamps: Date[];
  violationCount: number;
  blockedUntil?: Date | null;
  requiresCaptcha?: boolean;
  updatedAt: Date;
}

// ==========================================
// Video Download & Subscription System (Task 2 & Task 3)
// ==========================================

export type SubscriptionPlan = "free" | "bronze" | "silver" | "gold";

export type DownloadStatus =
  | "authorized"
  | "in_progress"
  | "completed"
  | "failed"
  | "interrupted"
  | "rejected";

export type SubscriptionStatus =
  | "active"
  | "canceled"
  | "expired"
  | "past_due"
  | "pending";

export type BillingPeriod = "monthly" | "quarterly" | "yearly";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export interface UserSubscriptionDocument {
  _id: ObjectId;
  userId: string;
  plan: SubscriptionPlan;
  planName?: string;
  status: SubscriptionStatus;
  billingPeriod?: BillingPeriod;
  amount?: number;
  currency?: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  renewalDate?: Date | null;
  autoRenew?: boolean;
  cancelAtPeriodEnd?: boolean;
  scheduledDowngrade?: {
    targetPlan: SubscriptionPlan;
    targetPlanName: string;
    requestedAt: Date;
    effectiveDate: Date;
  } | null;
  createdAt: Date;
  updatedAt: Date;

  // Razorpay Payment & Invoicing (Task 3 Part 2)
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  invoiceNumber?: string | null;
  paymentStatus?: PaymentStatus | null;
}

export interface SubscriptionBillingRecordDocument {
  _id: ObjectId;
  userId: string;
  subscriptionId?: ObjectId;
  invoiceNumber: string;
  plan: SubscriptionPlan;
  planName: string;
  billingPeriod: BillingPeriod;
  amount: number;
  currency: string;
  status: PaymentStatus;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  startDate?: Date;
  expiryDate?: Date;
  customerName?: string | null;
  customerEmail?: string | null;
  invoiceUrl?: string | null;
  failureReason?: string | null;
  paidAt?: Date | null;
  createdAt: Date;
}

export interface PaymentOrderDocument {
  _id?: ObjectId;
  orderId: string;
  userId: string;
  plan: Exclude<SubscriptionPlan, "free">;
  billingPeriod: BillingPeriod;
  amountInPaise: number;
  amountINR: number;
  currency: string;
  status: "created" | "paid" | "failed";
  paymentId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DownloadRecordDocument {
  _id: ObjectId;
  downloadId: string;
  userId: string;
  videoId: string;
  videoTitle: string;
  plan: SubscriptionPlan;
  status: DownloadStatus;
  fileSize: number;
  ipAddress: string;
  userAgent: string;
  browser: string;
  device: string;
  clientRequestId: string;
  videoAccessibility: VideoVisibility;
  downloadUrl?: string;
  downloadUrlExpiresAt?: Date;
  completedAt?: Date;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DownloadQuotaDocument {
  _id: ObjectId;
  userId: string;
  plan: SubscriptionPlan;
  dailyLimit: number;
  completedDownloads: number;
  remainingQuota: number;
  quotaPeriodStart: Date;
  quotaResetAt: Date;
  lastUpdated: Date;
}

// Device & Security Models (Task 2 Part 3)
export interface UserDeviceDocument {
  _id: ObjectId;
  userId: string;
  deviceId: string;
  deviceName: string;
  deviceType: "Desktop" | "Mobile" | "Tablet";
  browser: string;
  ipAddress?: string;
  registeredAt: Date;
  lastActiveAt: Date;
}

export type DownloadAuditAction =
  | "authorize_attempt"
  | "authorize_granted"
  | "authorize_denied"
  | "session_reused"
  | "status_change"
  | "download_completed"
  | "download_failed"
  | "download_interrupted"
  | "device_registered"
  | "device_deregistered"
  | "device_limit_exceeded"
  | "suspicious_burst_detected"
  | "history_cleared";

export type DownloadAuditOutcome = "success" | "denied" | "rate_limited" | "error" | "warning";

export interface DownloadAuditLogDocument {
  _id: ObjectId;
  userId: string;
  action: DownloadAuditAction;
  outcome: DownloadAuditOutcome;
  downloadId?: string;
  videoId?: string;
  videoTitle?: string;
  plan?: SubscriptionPlan;
  ipAddress: string;
  userAgent: string;
  browser: string;
  device: string;
  deviceId?: string;
  details?: Record<string, unknown>;
  createdAt: Date;
}

// ==========================================
// Notifications & Email Tracking (Task 3 Part 3)
// ==========================================

export type SubscriptionNotificationType =
  | "activation"
  | "upcoming_expiry"
  | "renewal_success"
  | "renewal_failed"
  | "cancellation"
  | "expiry_downgrade";

export interface SubscriptionNotificationDocument {
  _id: ObjectId;
  userId: string;
  type: SubscriptionNotificationType;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  isRead: boolean;
  eventKey: string;
  createdAt: Date;
}

export type SubscriptionEmailStatus = "sent" | "failed" | "unconfigured";

export interface SubscriptionEmailLogDocument {
  _id: ObjectId;
  userId: string;
  recipientEmail: string;
  emailType: SubscriptionNotificationType;
  subject: string;
  status: SubscriptionEmailStatus;
  eventKey: string;
  invoiceNumber?: string | null;
  amount?: number | null;
  currency?: string | null;
  plan?: SubscriptionPlan | null;
  messageId?: string | null;
  deliveryResponse?: string | null;
  errorDetails?: string | null;
  sentAt?: Date | null;
  createdAt: Date;
}

export type ThemeMode = "light" | "dark";

export interface UserPreferenceDocument {
  _id?: ObjectId;
  userId: string;
  preferredLanguage?: string;
  theme?: ThemeMode;
  isManualTheme?: boolean;
  themeUpdatedAt?: Date;
  lastLoginThemeAssignedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

// ==========================================
// TASK 4 PART 2: LOGIN TRACKING & SESSIONS
// ==========================================

export interface LoginLocation {
  city: string;
  state: string;
  country: string;
  countryCode?: string;
  isApproximate: boolean;
}

export interface LoginDeviceDetails {
  type: "Desktop" | "Mobile" | "Tablet" | "Unknown";
  model?: string;
}

export interface LoginBrowserDetails {
  name: string;
  version?: string;
}

export interface LoginOsDetails {
  name: string;
  version?: string;
}

export type LoginStatus = "success" | "failed";

export interface LoginActivityDocument {
  _id?: ObjectId;
  userId: string;
  attemptedEmail?: string | null;
  sessionId: string;
  loginEventKey: string;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
  status: LoginStatus;
  failureReason?: string | null;
  loginMethod: string;
  userAgent: string;
  createdAt: Date;
}

export type SessionVerificationStatus = "verified" | "pending_otp" | "blocked";

export interface UserSessionDocument {
  _id?: ObjectId;
  sessionId: string;
  userId: string;
  authTime?: number | null;
  deviceId?: string | null;
  verificationStatus?: SessionVerificationStatus;
  trustedDeviceId?: string | null;
  isActive: boolean;
  isCurrent?: boolean;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
  loginMethod: string;
  userAgent: string;
  createdAt: Date;
  lastActiveAt: Date;
  revokedAt?: Date | null;
  revokedReason?: string | null;
}

// ==========================================
// TASK 4 PART 3: OTP VERIFICATION & TRUSTED DEVICES
// ==========================================

export interface TrustedDeviceDocument {
  _id?: ObjectId;
  userId: string;
  deviceTokenHash: string;
  deviceName: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  lastIpAddress: string;
  lastLocation: LoginLocation;
  trustedAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  isActive: boolean;
  revokedAt?: Date | null;
}

export type OtpChallengeStatus =
  | "pending"
  | "verified"
  | "expired"
  | "exhausted"
  | "superseded"
  | "failed_delivery";

export interface OtpChallengeDocument {
  _id?: ObjectId;
  challengeId: string;
  userId: string;
  sessionId: string;
  email: string;
  otpHash: string;
  expiresAt: Date;
  resendAvailableAt: Date;
  attempts: number;
  maxAttempts: number;
  status: OtpChallengeStatus;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
  verifiedAt?: Date | null;
  createdAt: Date;
}

export type OtpActivityEventType =
  | "otp_sent"
  | "otp_verified"
  | "otp_failed"
  | "otp_expired"
  | "otp_exhausted"
  | "otp_delivery_failed"
  | "device_trusted"
  | "device_removed";

export interface OtpActivityLogDocument {
  _id?: ObjectId;
  userId: string;
  sessionId: string;
  challengeId?: string | null;
  eventType: OtpActivityEventType;
  status: "success" | "failed" | "expired";
  details: string;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
  createdAt: Date;
}

export interface UserProfileDocument {
  _id?: ObjectId;
  uid: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  photoURL?: string | null;
  authProvider: "password" | "google.com" | "multiple";
  emailVerified?: boolean;
  welcomeEmailSent?: boolean;
  lastVerificationSentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt?: Date;
}

export type AuthEmailType =
  | "welcome"
  | "email_verification"
  | "password_reset"
  | "login_otp"
  | "security_alert";

export interface AuthEmailLogDocument {
  _id?: ObjectId;
  userId: string;
  recipientEmail: string;
  emailType: AuthEmailType;
  subject: string;
  provider: "brevo_https" | "none";
  status: "accepted_by_provider" | "failed" | "unconfigured";
  eventKey: string;
  messageId?: string | null;
  deliveryResponse?: string | null;
  errorDetails?: string | null;
  createdAt: Date;
}

// ==========================================
// TASK 6 PART 1, 2 & 3: REAL-TIME GROUP VIDEO CALLING, MODERATION, CHAT & SCREEN SHARE
// ==========================================

export type MeetingStatus = "active" | "ended";
export type MeetingRole = "host" | "co-host" | "participant";

export interface MeetingCoHostPermissions {
  canMuteParticipants: boolean;
  canRemoveParticipants: boolean;
  canLockMeeting: boolean;
  canLowerHands?: boolean;
  canManageChat?: boolean;
  canShareScreen?: boolean;
  canRecordMeeting?: boolean;
}

export interface MeetingParticipantInfo {
  uid: string;
  name: string;
  photoURL?: string | null;
  role?: MeetingRole;
  joinedAt: Date;
  lastSeenAt: Date;
  micEnabled: boolean;
  cameraEnabled: boolean;
  mutedByHost?: boolean;
  isScreenSharing?: boolean;
  handRaised?: boolean;
  handRaisedAt?: Date | null;
}

export interface VideoMeetingDocument {
  _id?: ObjectId;
  meetingId: string;
  title: string;
  hostUid: string;
  hostName: string;
  status: MeetingStatus;
  isLocked?: boolean;
  allowParticipantScreenShare?: boolean;
  allowParticipantChat?: boolean;
  screenSharingUid?: string | null;
  screenSharingName?: string | null;
  maxParticipants?: number;
  coHostUids?: string[];
  coHostPermissions?: Record<string, MeetingCoHostPermissions>;
  removedUids?: string[];
  mutedUids?: string[];
  joinedUids?: string[];
  isRecording?: boolean;
  recordingStartedAt?: Date | null;
  recordingByUid?: string | null;
  recordingByName?: string | null;
  activeRecordingId?: string | null;
  participants: MeetingParticipantInfo[];
  createdAt: Date;
  updatedAt: Date;
  endedAt?: Date | null;
}

export type CallRecordingStatus = "recording" | "completed" | "failed";

export interface CallRecordingDocument {
  _id?: ObjectId;
  meetingId: string;
  ownerUid: string;
  ownerName: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  url: string;
  publicId: string;
  status: CallRecordingStatus;
  startedAt: Date;
  endedAt?: Date | null;
  createdAt: Date;
}

export type CallSignalType =
  | "join"
  | "offer"
  | "answer"
  | "ice-candidate"
  | "media-state"
  | "moderation"
  | "leave";

export interface CallSignalDocument {
  _id?: ObjectId;
  meetingId: string;
  fromUid: string;
  fromName: string;
  toUid?: string | null;
  type: CallSignalType;
  payload: Record<string, unknown>;
  createdAt: Date;
}

export type CallChatMessageType = "text" | "file";

export interface CallChatFileMetadata {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  publicId: string;
  resourceType: "image" | "raw";
}

export interface CallChatMessageDocument {
  _id?: ObjectId;
  meetingId: string;
  senderUid: string;
  senderName: string;
  senderPhoto?: string | null;
  type: CallChatMessageType;
  text: string;
  file?: CallChatFileMetadata | null;
  createdAt: Date;
}




