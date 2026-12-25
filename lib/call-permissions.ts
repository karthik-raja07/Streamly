export type MeetingRole = "host" | "co-host" | "participant";

export interface CoHostPermissions {
  canMuteParticipants: boolean;
  canRemoveParticipants: boolean;
  canLockMeeting: boolean;
  canLowerHands: boolean;
  canManageChat: boolean;
  canShareScreen: boolean;
  canRecordMeeting: boolean;
}

export interface EffectiveMeetingPermissions extends CoHostPermissions {
  canManageCoHosts: boolean;
  canEndMeeting: boolean;
  canManageScreenShareSetting: boolean;
}

export const DEFAULT_COHOST_PERMISSIONS: CoHostPermissions = {
  canMuteParticipants: true,
  canRemoveParticipants: true,
  canLockMeeting: true,
  canLowerHands: true,
  canManageChat: false,
  canShareScreen: true,
  canRecordMeeting: false,
};

export const MIN_MEETING_PARTICIPANTS = 2;
export const MAX_MEETING_PARTICIPANTS_CAP = 12;
export const DEFAULT_MEETING_MAX_PARTICIPANTS = 6;
export const STALE_PARTICIPANT_TTL_MS = 35_000;
export const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * Returns the configured default maximum participant limit for mesh WebRTC calls.
 */
export function getConfiguredMaxParticipants(): number {
  const raw = Number(
    process.env.NEXT_PUBLIC_CALL_MAX_PARTICIPANTS ||
      process.env.CALL_MAX_PARTICIPANTS ||
      DEFAULT_MEETING_MAX_PARTICIPANTS
  );
  if (!Number.isFinite(raw)) return DEFAULT_MEETING_MAX_PARTICIPANTS;
  return Math.min(
    MAX_MEETING_PARTICIPANTS_CAP,
    Math.max(MIN_MEETING_PARTICIPANTS, Math.floor(raw))
  );
}

/**
 * Clamps a requested max-participants value into the safe configurable range.
 */
export function normalizeMaxParticipants(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return getConfiguredMaxParticipants();
  return Math.min(
    MAX_MEETING_PARTICIPANTS_CAP,
    Math.max(MIN_MEETING_PARTICIPANTS, Math.floor(num))
  );
}

export function sanitizeCoHostPermissions(
  input?: Partial<CoHostPermissions> | null
): CoHostPermissions {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_COHOST_PERMISSIONS };
  }
  return {
    canMuteParticipants: input.canMuteParticipants !== false,
    canRemoveParticipants: input.canRemoveParticipants !== false,
    canLockMeeting: input.canLockMeeting !== false,
    canLowerHands: input.canLowerHands !== false,
    canManageChat: Boolean(input.canManageChat),
    canShareScreen: input.canShareScreen !== false,
    canRecordMeeting: Boolean(input.canRecordMeeting),
  };
}

export function resolveMeetingRole(
  uid: string,
  hostUid: string,
  coHostUids: string[] = []
): MeetingRole {
  if (uid === hostUid) return "host";
  if (coHostUids.includes(uid)) return "co-host";
  return "participant";
}

export function getEffectivePermissions(
  uid: string,
  hostUid: string,
  coHostUids: string[] = [],
  coHostPermissions: Record<string, CoHostPermissions> = {}
): EffectiveMeetingPermissions {
  const role = resolveMeetingRole(uid, hostUid, coHostUids);
  if (role === "host") {
    return {
      canMuteParticipants: true,
      canRemoveParticipants: true,
      canLockMeeting: true,
      canLowerHands: true,
      canManageChat: true,
      canShareScreen: true,
      canRecordMeeting: true,
      canManageCoHosts: true,
      canEndMeeting: true,
      canManageScreenShareSetting: true,
    };
  }
  if (role === "co-host") {
    const granted = sanitizeCoHostPermissions(coHostPermissions[uid]);
    return {
      ...granted,
      canManageCoHosts: false,
      canEndMeeting: false,
      canManageScreenShareSetting: false,
    };
  }
  return {
    canMuteParticipants: false,
    canRemoveParticipants: false,
    canLockMeeting: false,
    canLowerHands: false,
    canManageChat: false,
    canShareScreen: false,
    canRecordMeeting: false,
    canManageCoHosts: false,
    canEndMeeting: false,
    canManageScreenShareSetting: false,
  };
}

export function canUserShareScreen(params: {
  uid: string;
  hostUid: string;
  coHostUids?: string[];
  coHostPermissions?: Record<string, CoHostPermissions>;
  allowParticipantScreenShare?: boolean;
}): boolean {
  const role = resolveMeetingRole(
    params.uid,
    params.hostUid,
    params.coHostUids || []
  );
  if (role === "host") return true;
  if (role === "co-host") {
    const perms = getEffectivePermissions(
      params.uid,
      params.hostUid,
      params.coHostUids || [],
      params.coHostPermissions || {}
    );
    return perms.canShareScreen;
  }
  return params.allowParticipantScreenShare !== false;
}

export function canUserSendChat(params: {
  uid: string;
  hostUid: string;
  coHostUids?: string[];
  coHostPermissions?: Record<string, CoHostPermissions>;
  allowParticipantChat?: boolean;
}): boolean {
  const role = resolveMeetingRole(
    params.uid,
    params.hostUid,
    params.coHostUids || []
  );
  if (role === "host") return true;
  if (role === "co-host") {
    const perms = getEffectivePermissions(
      params.uid,
      params.hostUid,
      params.coHostUids || [],
      params.coHostPermissions || {}
    );
    return Boolean(params.allowParticipantChat !== false || perms.canManageChat);
  }
  return params.allowParticipantChat !== false;
}

export function canUserRecordMeeting(params: {
  uid: string;
  hostUid: string;
  coHostUids?: string[];
  coHostPermissions?: Record<string, CoHostPermissions>;
}): boolean {
  const perms = getEffectivePermissions(
    params.uid,
    params.hostUid,
    params.coHostUids || [],
    params.coHostPermissions || {}
  );
  return perms.canRecordMeeting;
}

export function canUserAccessMeetingResources(params: {
  uid: string;
  hostUid: string;
  coHostUids?: string[];
  removedUids?: string[];
  joinedUids?: string[];
  activeParticipantUids?: string[];
}): boolean {
  if (params.uid === params.hostUid) return true;
  if ((params.removedUids || []).includes(params.uid)) return false;
  if ((params.coHostUids || []).includes(params.uid)) return true;
  if ((params.activeParticipantUids || []).includes(params.uid)) return true;
  return (params.joinedUids || []).includes(params.uid);
}

export type ModerationAction =
  | "mute"
  | "remove"
  | "permit-rejoin"
  | "lock"
  | "unlock"
  | "lower-hand"
  | "toggle-screen-share"
  | "toggle-chat"
  | "start-recording"
  | "stop-recording"
  | "assign-cohost"
  | "revoke-cohost";

/**
 * Authorizes whether `actorUid` can perform `action` (optionally on `targetUid`).
 * Enforces role hierarchy:
 * - Only original host can assign/revoke co-hosts, change participant screen-share settings, or moderate co-hosts.
 * - Co-hosts only receive permissions explicitly granted by the host.
 */
export function canPerformModerationAction(params: {
  actorUid: string;
  hostUid: string;
  coHostUids?: string[];
  coHostPermissions?: Record<string, CoHostPermissions>;
  action: ModerationAction;
  targetUid?: string | null;
}): { allowed: boolean; reason?: string } {
  const {
    actorUid,
    hostUid,
    coHostUids = [],
    coHostPermissions = {},
    action,
    targetUid,
  } = params;

  const actorRole = resolveMeetingRole(actorUid, hostUid, coHostUids);
  const perms = getEffectivePermissions(
    actorUid,
    hostUid,
    coHostUids,
    coHostPermissions
  );

  if (action === "lock" || action === "unlock") {
    if (!perms.canLockMeeting) {
      return {
        allowed: false,
        reason: "You do not have permission to lock or unlock this meeting.",
      };
    }
    return { allowed: true };
  }

  if (action === "toggle-screen-share") {
    if (!perms.canManageScreenShareSetting) {
      return {
        allowed: false,
        reason:
          "Only the meeting host can enable or disable participant screen sharing.",
      };
    }
    return { allowed: true };
  }

  if (action === "toggle-chat") {
    if (!perms.canManageChat) {
      return {
        allowed: false,
        reason: "You do not have permission to manage meeting chat settings.",
      };
    }
    return { allowed: true };
  }

  if (action === "start-recording" || action === "stop-recording") {
    if (!perms.canRecordMeeting) {
      return {
        allowed: false,
        reason: "Only the meeting host or an authorized co-host can control recording.",
      };
    }
    return { allowed: true };
  }

  if (!targetUid) {
    return { allowed: false, reason: "Target participant is required." };
  }

  if (action === "assign-cohost" || action === "revoke-cohost") {
    if (actorRole !== "host") {
      return {
        allowed: false,
        reason: "Only the original meeting host can manage co-host privileges.",
      };
    }
    if (targetUid === hostUid) {
      return {
        allowed: false,
        reason: "The meeting host already has full privileges.",
      };
    }
    return { allowed: true };
  }

  const targetRole = resolveMeetingRole(targetUid, hostUid, coHostUids);
  if (targetRole === "host") {
    return {
      allowed: false,
      reason: "The meeting host cannot be moderated.",
    };
  }

  if (actorRole === "co-host" && targetRole === "co-host") {
    return {
      allowed: false,
      reason: "Co-hosts cannot moderate other co-hosts.",
    };
  }

  if (action === "mute") {
    if (!perms.canMuteParticipants) {
      return {
        allowed: false,
        reason: "You do not have permission to mute participants.",
      };
    }
    return { allowed: true };
  }

  if (action === "lower-hand") {
    if (!perms.canLowerHands) {
      return {
        allowed: false,
        reason: "You do not have permission to lower participants' hands.",
      };
    }
    return { allowed: true };
  }

  if (action === "remove" || action === "permit-rejoin") {
    if (!perms.canRemoveParticipants) {
      return {
        allowed: false,
        reason: "You do not have permission to remove or admit participants.",
      };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: "Unsupported moderation action." };
}
