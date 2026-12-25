export const DEFAULT_CALL_MAX_FILE_SIZE_MB = 10;
export const MAX_CALL_FILE_SIZE_MB_CAP = 25;

export function getCallMaxFileSizeMb(): number {
  const raw = Number(
    process.env.NEXT_PUBLIC_CALL_MAX_FILE_SIZE_MB ||
      process.env.CALL_MAX_FILE_SIZE_MB ||
      DEFAULT_CALL_MAX_FILE_SIZE_MB
  );
  if (!Number.isFinite(raw)) return DEFAULT_CALL_MAX_FILE_SIZE_MB;
  return Math.min(MAX_CALL_FILE_SIZE_MB_CAP, Math.max(1, Math.floor(raw)));
}

export function getCallMaxFileSizeBytes(): number {
  return getCallMaxFileSizeMb() * 1024 * 1024;
}

export interface AllowedCallFileSpec {
  ext: string;
  mimes: string[];
  resourceType: "image" | "raw";
}

export const ALLOWED_CALL_FILE_SPECS: AllowedCallFileSpec[] = [
  { ext: ".png", mimes: ["image/png"], resourceType: "image" },
  { ext: ".jpg", mimes: ["image/jpeg"], resourceType: "image" },
  { ext: ".jpeg", mimes: ["image/jpeg"], resourceType: "image" },
  { ext: ".webp", mimes: ["image/webp"], resourceType: "image" },
  { ext: ".gif", mimes: ["image/gif"], resourceType: "image" },
  { ext: ".pdf", mimes: ["application/pdf"], resourceType: "raw" },
  { ext: ".txt", mimes: ["text/plain"], resourceType: "raw" },
  { ext: ".csv", mimes: ["text/csv", "application/vnd.ms-excel", "text/plain"], resourceType: "raw" },
  { ext: ".json", mimes: ["application/json", "text/plain"], resourceType: "raw" },
  { ext: ".zip", mimes: ["application/zip", "application/x-zip-compressed"], resourceType: "raw" },
  {
    ext: ".docx",
    mimes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    resourceType: "raw",
  },
  {
    ext: ".xlsx",
    mimes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    resourceType: "raw",
  },
  {
    ext: ".pptx",
    mimes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    resourceType: "raw",
  },
];

export const ALLOWED_CALL_FILE_ACCEPT = ALLOWED_CALL_FILE_SPECS.map(
  (s) => s.ext
).join(",");

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeUploadFileName(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() || "file";
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, "_").trim();
  return cleaned.slice(0, 120) || "shared-file";
}

function isLikelyUtf8Text(buf: Uint8Array): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) return false; // Null byte indicates binary
  }
  return true;
}

/**
 * Validates file size, extension, MIME type, and actual binary magic bytes.
 * Never trusts filename extensions or browser MIME headers alone.
 */
export function validateCallFileContent(
  buffer: Uint8Array,
  fileName: string,
  declaredMime: string
):
  | {
      valid: true;
      safeName: string;
      ext: string;
      mimeType: string;
      resourceType: "image" | "raw";
    }
  | { valid: false; error: string } {
  const maxBytes = getCallMaxFileSizeBytes();
  if (buffer.length === 0) {
    return { valid: false, error: "File cannot be empty." };
  }
  if (buffer.length > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the ${getCallMaxFileSizeMb()} MB upload limit.`,
    };
  }

  const safeName = sanitizeUploadFileName(fileName);
  const dotIdx = safeName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? safeName.slice(dotIdx).toLowerCase() : "";
  const spec = ALLOWED_CALL_FILE_SPECS.find((s) => s.ext === ext);
  if (!spec) {
    return {
      valid: false,
      error:
        "Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, GIF, TXT, CSV, JSON, ZIP, DOCX, XLSX, PPTX.",
    };
  }

  const cleanMime = (declaredMime || "").toLowerCase().split(";")[0].trim();
  if (cleanMime && !spec.mimes.includes(cleanMime)) {
    return {
      valid: false,
      error: `File MIME type "${cleanMime}" does not match "${ext}".`,
    };
  }

  // Magic-byte verification
  if (ext === ".png") {
    const ok =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    if (!ok) return { valid: false, error: "Invalid PNG file signature." };
  } else if (ext === ".jpg" || ext === ".jpeg") {
    const ok =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    if (!ok) return { valid: false, error: "Invalid JPEG file signature." };
  } else if (ext === ".gif") {
    const ok =
      buffer.length >= 4 &&
      buffer[0] === 0x47 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x38;
    if (!ok) return { valid: false, error: "Invalid GIF file signature." };
  } else if (ext === ".webp") {
    const ok =
      buffer.length >= 12 &&
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50;
    if (!ok) return { valid: false, error: "Invalid WEBP file signature." };
  } else if (ext === ".pdf") {
    const ok =
      buffer.length >= 5 &&
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d;
    if (!ok) return { valid: false, error: "Invalid PDF file signature." };
  } else if (
    ext === ".zip" ||
    ext === ".docx" ||
    ext === ".xlsx" ||
    ext === ".pptx"
  ) {
    const ok =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
    if (!ok) {
      return { valid: false, error: `Invalid ${ext.toUpperCase()} archive signature.` };
    }
  } else if (ext === ".txt" || ext === ".csv" || ext === ".json") {
    if (!isLikelyUtf8Text(buffer)) {
      return { valid: false, error: "Text file contains invalid binary bytes." };
    }
    if (ext === ".json") {
      try {
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
      } catch {
        return { valid: false, error: "Invalid JSON syntax in uploaded file." };
      }
    }
  }

  return {
    valid: true,
    safeName,
    ext,
    mimeType: spec.mimes[0],
    resourceType: spec.resourceType,
  };
}

export const DEFAULT_CALL_MAX_RECORDING_SIZE_MB = 50;

export function getCallMaxRecordingSizeMb(): number {
  const raw = Number(
    process.env.NEXT_PUBLIC_CALL_MAX_RECORDING_MB ||
      process.env.CALL_MAX_RECORDING_MB ||
      DEFAULT_CALL_MAX_RECORDING_SIZE_MB
  );
  if (!Number.isFinite(raw) || raw < 1) {
    return DEFAULT_CALL_MAX_RECORDING_SIZE_MB;
  }
  return Math.min(100, Math.floor(raw));
}

export function getCallMaxRecordingSizeBytes(): number {
  return getCallMaxRecordingSizeMb() * 1024 * 1024;
}

/**
 * Validates uploaded call recording buffers using byte size and WebM/MP4 magic bytes.
 */
export function validateCallRecordingContent(
  buffer: Buffer,
  declaredMime: string
):
  | { valid: true; ext: ".webm" | ".mp4"; mimeType: string }
  | { valid: false; error: string } {
  if (buffer.length === 0) {
    return { valid: false, error: "Recording file cannot be empty." };
  }
  if (buffer.length > getCallMaxRecordingSizeBytes()) {
    return {
      valid: false,
      error: `Recording exceeds the ${getCallMaxRecordingSizeMb()} MB upload limit.`,
    };
  }

  const isWebm =
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3;

  const isMp4 =
    buffer.length >= 12 &&
    buffer[4] === 0x66 &&
    buffer[5] === 0x74 &&
    buffer[6] === 0x79 &&
    buffer[7] === 0x70;

  if (!isWebm && !isMp4) {
    return {
      valid: false,
      error: "Invalid recording container signature. Expected WebM or MP4.",
    };
  }

  const cleanMime = (declaredMime || "").toLowerCase().split(";")[0].trim();
  if (isWebm) {
    if (cleanMime && cleanMime !== "video/webm") {
      return {
        valid: false,
        error: `Declared MIME type "${cleanMime}" does not match WebM recording content.`,
      };
    }
    return { valid: true, ext: ".webm", mimeType: "video/webm" };
  }

  if (cleanMime && cleanMime !== "video/mp4") {
    return {
      valid: false,
      error: `Declared MIME type "${cleanMime}" does not match MP4 recording content.`,
    };
  }
  return { valid: true, ext: ".mp4", mimeType: "video/mp4" };
}
