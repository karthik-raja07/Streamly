/**
 * STREAMLY THEME PERSONALIZATION UTILITY (TASK 4 - PART 1)
 *
 * Implements persistent, time-based theme selection in Indian Standard Time (IST, Asia/Kolkata).
 *
 * Automatic Theme Rules:
 * - 05:00 AM to 11:59 AM IST: Light Theme ('light')
 * - 12:00 PM to 04:59 AM IST: Dark Theme ('dark')
 */

import type { ThemeMode } from "./models";

export interface ISTTimeInfo {
  hour: number;
  minute: number;
  second: number;
  formattedTime: string;
  isLightPeriod: boolean;
}

/**
 * Extracts exact 24-hour hour, minute, and second in the Asia/Kolkata timezone from any given Date.
 * Independent of the server's local timezone or browser timezone.
 */
export function getISTTime(date: Date = new Date()): ISTTimeInfo {
  const formatter = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === "hour") {
      hour = parseInt(part.value, 10);
    } else if (part.type === "minute") {
      minute = parseInt(part.value, 10);
    } else if (part.type === "second") {
      second = parseInt(part.value, 10);
    }
  }

  // Normalize 24:00 to 00:00 if formatted as 24 in some Node environments
  hour = hour % 24;

  // 5:00 AM to 11:59 AM IST -> Light
  const isLightPeriod = hour >= 5 && hour < 12;

  const formattedTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")} IST`;

  return {
    hour,
    minute,
    second,
    formattedTime,
    isLightPeriod,
  };
}

/**
 * Computes the automatic theme based strictly on IST timestamp:
 * - 5:00 AM to 11:59 AM IST => "light"
 * - 12:00 PM to 4:59 AM IST => "dark"
 */
export function calculateAutomaticTheme(date: Date = new Date()): ThemeMode {
  const { isLightPeriod } = getISTTime(date);
  return isLightPeriod ? "light" : "dark";
}

/**
 * Validates whether a value is a valid ThemeMode.
 */
export function isValidTheme(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}
