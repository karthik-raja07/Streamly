export function isValidChannelName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= 3 &&
    value.trim().length <= 50
  );
}

export function isValidDescription(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1000
  );
}

export function isSafeChannelAssetPath(
  value: unknown,
  uid: string,
  channelId: string,
  assetType: "profile" | "banner"
): value is string {
  if (typeof value !== "string") {
    return false;
  }

  if (
    value.length > 500 ||
    value.startsWith("/") ||
    value.includes("..") ||
    value.includes("\\")
  ) {
    return false;
  }

  const prefix =
    `users/${uid}/channels/${channelId}/${assetType}/`;

  if (!value.startsWith(prefix)) {
    return false;
  }

  const fileName = value.slice(prefix.length);

  if (
    !fileName ||
    fileName.includes("/") ||
    !/^[a-zA-Z0-9._-]+$/.test(fileName)
  ) {
    return false;
  }

  return /\.(jpg|jpeg|png|webp)$/i.test(fileName);
}

export function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}