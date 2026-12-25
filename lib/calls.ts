const MEETING_ID_REGEX = /^[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$/;
const FLEXIBLE_MEETING_ID_REGEX = /^[a-zA-Z0-9-]{6,32}$/;

export function isValidMeetingId(value: string): boolean {
  return FLEXIBLE_MEETING_ID_REGEX.test(value.trim());
}

export function isStrictMeetingId(value: string): boolean {
  return MEETING_ID_REGEX.test(value.trim().toLowerCase());
}

/**
 * Extracts a meeting ID from either a raw ID ("abc-defg-hij") or a full URL
 * ("https://example.com/calls/abc-defg-hij").
 */
export function parseMeetingIdInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.includes("://") || trimmed.startsWith("/")) {
      const url = trimmed.startsWith("/")
        ? new URL(trimmed, "https://streamly.local")
        : new URL(trimmed);
      const parts = url.pathname.split("/").filter(Boolean);
      const callsIdx = parts.findIndex((p) => p.toLowerCase() === "calls");
      const candidate =
        callsIdx >= 0 && parts[callsIdx + 1]
          ? parts[callsIdx + 1]
          : parts[parts.length - 1];
      if (candidate && isValidMeetingId(candidate)) {
        return candidate.toLowerCase();
      }
      return null;
    }
  } catch {
    // Fall through to raw check
  }

  const cleaned = trimmed.toLowerCase();
  return isValidMeetingId(cleaned) ? cleaned : null;
}

export function formatCallDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
