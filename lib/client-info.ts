/**
 * STREAMLY CLIENT INFO & GEOLOCATION RESOLVER (TASK 4 PART 2)
 *
 * Extracts and securely sanitizes client IP address, User-Agent details
 * (Browser, OS, Device Type, Model), and approximate IP geolocation.
 */

import type {
  LoginBrowserDetails,
  LoginDeviceDetails,
  LoginLocation,
  LoginOsDetails,
} from "./models";

// In-memory cache for IP geolocation lookups (IP -> LoginLocation)
const ipLocationCache = new Map<string, { location: LoginLocation; cachedAt: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

/**
 * Strips ports, IPv6 brackets, quotes, and ::ffff: IPv4-mapped prefix.
 */
function cleanIpToken(raw: string): string {
  let token = raw.trim().replace(/^"|"$/g, "");
  // Handle [IPv6]:port
  const bracketMatch = token.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketMatch) {
    token = bracketMatch[1];
  } else {
    // Handle IPv4:port (exactly one colon)
    const ipv4PortMatch = token.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
    if (ipv4PortMatch) {
      token = ipv4PortMatch[1];
    }
  }
  return token.replace(/^::ffff:/i, "").trim();
}

/**
 * Checks if a string is a syntactically valid IPv4 or IPv6 address.
 */
function isValidIpFormat(ip: string): boolean {
  if (!ip || ip.length > 64) return false;
  // IPv4
  if (/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(ip)) {
    return true;
  }
  // IPv6 (basic structural check)
  if (ip.includes(":") && /^[0-9a-fA-F:]+$/.test(ip)) {
    return true;
  }
  return false;
}

/**
 * Checks if an IP is a local / private / loopback address.
 */
export function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip) return true;
  const clean = cleanIpToken(ip).toLowerCase();

  return (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "localhost" ||
    clean === "0.0.0.0" ||
    clean.startsWith("10.") ||
    clean.startsWith("192.168.") ||
    clean.startsWith("169.254.") ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(clean) ||
    clean.startsWith("fc00:") ||
    clean.startsWith("fd") ||
    clean.startsWith("fe80:")
  );
}

/**
 * Safely extracts client public IP address from trusted server request headers.
 */
export function getClientIp(request: Request): string {
  const trySingle = (headerVal: string | null): string | null => {
    if (!headerVal) return null;
    const cleaned = cleanIpToken(headerVal);
    return isValidIpFormat(cleaned) ? cleaned : null;
  };

  const tryList = (headerVal: string | null): string | null => {
    if (!headerVal) return null;
    const parts = headerVal
      .split(",")
      .map((p) => cleanIpToken(p))
      .filter((p) => isValidIpFormat(p));
    const publicCandidate = parts.find((ip) => !isPrivateOrLocalIp(ip));
    if (publicCandidate) return publicCandidate;
    return parts[0] || null;
  };

  // 1. Cloudflare CDN trusted header
  const cfIp = trySingle(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  // 2. Vercel Forwarded IP header
  const vercelIp = tryList(request.headers.get("x-vercel-forwarded-for"));
  if (vercelIp) return vercelIp;

  // 3. Standard Nginx / reverse proxy header
  const realIp = trySingle(request.headers.get("x-real-ip"));
  if (realIp) return realIp;

  // 4. X-Forwarded-For chain: extract the client IP (first public or first entry)
  const forwardedFor = tryList(request.headers.get("x-forwarded-for"));
  if (forwardedFor) return forwardedFor;

  // 5. Akamai / Cloudflare Enterprise True-Client-IP
  const trueClientIp = trySingle(request.headers.get("true-client-ip"));
  if (trueClientIp) return trueClientIp;

  // 6. Fastly-Client-IP
  const fastlyIp = trySingle(request.headers.get("fastly-client-ip"));
  if (fastlyIp) return fastlyIp;

  // 7. X-Client-IP
  const clientIp = trySingle(request.headers.get("x-client-ip"));
  if (clientIp) return clientIp;

  // 8. RFC 7239 Forwarded header (for=...)
  const rfcForwarded = request.headers.get("forwarded");
  if (rfcForwarded) {
    const matches = [...rfcForwarded.matchAll(/for=([^;,\s]+)/gi)].map((m) =>
      cleanIpToken(m[1])
    );
    const validMatches = matches.filter((ip) => isValidIpFormat(ip));
    const publicMatch = validMatches.find((ip) => !isPrivateOrLocalIp(ip));
    if (publicMatch) return publicMatch;
    if (validMatches[0]) return validMatches[0];
  }

  // 9. Testing / developer mock header (ONLY allowed outside production)
  if (process.env.NODE_ENV !== "production") {
    const testIp = trySingle(
      request.headers.get("x-mock-ip") || request.headers.get("x-test-ip")
    );
    if (testIp) return testIp;
  }

  return "127.0.0.1";
}

/**
 * Parses User-Agent header into structured Browser, OS, and Device details.
 */
export function parseUserAgentDetails(userAgent: string | null | undefined): {
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
} {
  if (!userAgent || typeof userAgent !== "string" || userAgent.trim() === "") {
    return {
      browser: { name: "Unknown Browser", version: "Unavailable" },
      os: { name: "Unknown OS", version: "Unavailable" },
      device: { type: "Unknown", model: "Unavailable" },
    };
  }

  const ua = userAgent;

  // 1. Operating System
  let osName = "Unknown OS";
  let osVersion: string | undefined = undefined;

  if (ua.includes("iPhone") || ua.includes("iPad") || ua.includes("iPod")) {
    osName = "iOS";
    const iosMatch = ua.match(/OS ([0-9_]+)/);
    if (iosMatch) {
      osVersion = iosMatch[1].replace(/_/g, ".");
    }
  } else if (ua.includes("Windows NT 10.0") || ua.includes("Windows NT 11.0")) {
    osName = "Windows";
    osVersion = "10/11";
  } else if (ua.includes("Windows NT 6.3")) {
    osName = "Windows";
    osVersion = "8.1";
  } else if (ua.includes("Windows NT 6.1")) {
    osName = "Windows";
    osVersion = "7";
  } else if (ua.includes("Windows")) {
    osName = "Windows";
    osVersion = "Windows";
  } else if (ua.includes("Mac OS X") || ua.includes("Macintosh")) {
    osName = "macOS";
    const macMatch = ua.match(/Mac OS X ([0-9_]+)/);
    if (macMatch) {
      osVersion = macMatch[1].replace(/_/g, ".");
    }
  } else if (ua.includes("Android")) {
    osName = "Android";
    const androidMatch = ua.match(/Android ([0-9.]+)/);
    if (androidMatch) {
      osVersion = androidMatch[1];
    }
  } else if (ua.includes("CrOS")) {
    osName = "Chrome OS";
  } else if (ua.includes("Linux")) {
    osName = "Linux";
  }

  // 2. Device Type and Model
  let deviceType: "Desktop" | "Mobile" | "Tablet" | "Unknown" = "Desktop";
  let deviceModel: string | undefined = undefined;

  if (/ipad|tablet/i.test(ua)) {
    deviceType = "Tablet";
    deviceModel = "Tablet";
  } else if (/mobile|iphone|ipod|android.*mobile/i.test(ua)) {
    deviceType = "Mobile";
    if (ua.includes("iPhone")) {
      deviceModel = "Apple iPhone";
    } else {
      const androidModelMatch = ua.match(/;\s*([A-Za-z0-9\-_\s]+)\s+Build\//);
      if (androidModelMatch && androidModelMatch[1]) {
        deviceModel = androidModelMatch[1].trim();
      } else {
        deviceModel = "Android Mobile";
      }
    }
  } else if (/macintosh|mac os x/i.test(ua)) {
    deviceType = "Desktop";
    deviceModel = "Mac";
  } else if (/windows/i.test(ua)) {
    deviceType = "Desktop";
    deviceModel = "PC";
  } else if (/linux/i.test(ua)) {
    deviceType = "Desktop";
    deviceModel = "Linux Workstation";
  } else {
    deviceModel = "Unavailable";
  }

  // 3. Browser Name and Version
  let browserName = "Other";
  let browserVersion: string | undefined = undefined;

  if (ua.includes("Edg/")) {
    browserName = "Microsoft Edge";
    const m = ua.match(/Edg\/([0-9.]+)/);
    if (m) browserVersion = m[1];
  } else if (ua.includes("OPR/") || ua.includes("Opera/")) {
    browserName = "Opera";
    const m = ua.match(/(?:OPR|Opera)\/([0-9.]+)/);
    if (m) browserVersion = m[1];
  } else if (ua.includes("Chrome/") && !ua.includes("Chromium/")) {
    browserName = "Google Chrome";
    const m = ua.match(/Chrome\/([0-9.]+)/);
    if (m) browserVersion = m[1];
  } else if (ua.includes("Firefox/")) {
    browserName = "Mozilla Firefox";
    const m = ua.match(/Firefox\/([0-9.]+)/);
    if (m) browserVersion = m[1];
  } else if (ua.includes("Safari/") && !ua.includes("Chrome")) {
    browserName = "Apple Safari";
    const m = ua.match(/Version\/([0-9.]+)/);
    if (m) browserVersion = m[1];
  } else {
    browserName = "Web Browser";
    browserVersion = "Unavailable";
  }

  return {
    browser: {
      name: browserName,
      version: browserVersion || "Unavailable",
    },
    os: {
      name: osName,
      version: osVersion || "Unavailable",
    },
    device: {
      type: deviceType,
      model: deviceModel || "Unavailable",
    },
  };
}

/**
 * Resolves approximate location (City, State, Country) from IP address.
 * Treats IP-based location strictly as approximate, never as exact physical GPS coordinates.
 * For localhost, private networks, or failed lookups, returns "Unavailable" so the UI displays "Location unavailable".
 */
export async function resolveIpLocation(ip: string): Promise<LoginLocation> {
  const cleanIp = ip.replace(/^::ffff:/, "").trim();

  // For local, loopback, or private addresses, do not invent location or query public DNS
  if (isPrivateOrLocalIp(cleanIp)) {
    return {
      city: "Unavailable",
      state: "Unavailable",
      country: "Unavailable",
      countryCode: "UN",
      isApproximate: true,
    };
  }

  // Check in-memory cache to prevent burning provider rate limits
  const cached = ipLocationCache.get(cleanIp);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.location;
  }

  // Provider 1: ip-api.com (supports free tier 45 req/min or pro key via IP_GEOLOCATION_API_KEY / IP_API_KEY)
  try {
    const apiKey = process.env.IP_GEOLOCATION_API_KEY || process.env.IP_API_KEY;
    const url = apiKey
      ? `https://pro.ip-api.com/json/${cleanIp}?key=${apiKey}&fields=status,message,country,countryCode,regionName,city`
      : `http://ip-api.com/json/${cleanIp}?fields=status,message,country,countryCode,regionName,city`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timeoutId);

    if (res.status === 429) {
      console.warn(`[Geolocation] ip-api rate limit exceeded (429) for IP ${cleanIp}. Falling back to secondary provider.`);
    } else if (res.ok) {
      const data = await res.json();
      if (data && data.status === "success" && (data.city || data.country)) {
        const location: LoginLocation = {
          city: data.city || "Unavailable",
          state: data.regionName || "Unavailable",
          country: data.country || "Unavailable",
          countryCode: data.countryCode || "UN",
          isApproximate: true,
        };
        ipLocationCache.set(cleanIp, { location, cachedAt: Date.now() });
        return location;
      } else if (data?.message?.toLowerCase().includes("quota") || data?.message?.toLowerCase().includes("rate limit")) {
        console.warn(`[Geolocation] ip-api quota message for IP ${cleanIp}: ${data.message}. Falling back.`);
      }
    }
  } catch (err) {
    // Network error or timeout, proceed to secondary provider
    console.warn(`[Geolocation] Primary provider (ip-api) failed or timed out: ${(err as Error).message}`);
  }

  // Provider 2: ipapi.co (supports free tier 1,000/day or API key via IPAPI_KEY)
  try {
    const ipapiKey = process.env.IPAPI_KEY;
    const url = ipapiKey
      ? `https://ipapi.co/${cleanIp}/json/?key=${ipapiKey}`
      : `https://ipapi.co/${cleanIp}/json/`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { "User-Agent": "Streamly-Account-Security/1.0" },
    });
    clearTimeout(timeoutId);

    if (res.status === 429) {
      console.warn(`[Geolocation] ipapi.co rate limit exceeded (429) for IP ${cleanIp}. Falling back.`);
    } else if (res.ok) {
      const data = await res.json();
      if (data && !data.error && (data.city || data.country_name)) {
        const location: LoginLocation = {
          city: data.city || "Unavailable",
          state: data.region || "Unavailable",
          country: data.country_name || "Unavailable",
          countryCode: data.country_code || "UN",
          isApproximate: true,
        };
        ipLocationCache.set(cleanIp, { location, cachedAt: Date.now() });
        return location;
      }
    }
  } catch (err) {
    console.warn(`[Geolocation] Secondary provider (ipapi.co) failed: ${(err as Error).message}`);
  }

  // Provider 3: ipinfo.io (if IPINFO_TOKEN is provided or free tier fallback)
  try {
    const ipinfoToken = process.env.IPINFO_TOKEN;
    const url = ipinfoToken
      ? `https://ipinfo.io/${cleanIp}/json?token=${ipinfoToken}`
      : `https://ipinfo.io/${cleanIp}/json`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data && !data.error && (data.city || data.country)) {
        let countryName = data.country || "Unavailable";
        const countryCode = data.country || "UN";
        if (typeof data.country === "string" && /^[A-Z]{2}$/i.test(data.country)) {
          try {
            const displayNames = new Intl.DisplayNames(["en"], { type: "region" });
            countryName = displayNames.of(data.country.toUpperCase()) || data.country;
          } catch {
            // Keep ISO code if DisplayNames fails
          }
        }
        const location: LoginLocation = {
          city: data.city || "Unavailable",
          state: data.region || "Unavailable",
          country: countryName,
          countryCode,
          isApproximate: true,
        };
        ipLocationCache.set(cleanIp, { location, cachedAt: Date.now() });
        return location;
      }
    }
  } catch {
    // All providers exhausted
  }

  // Fallback when all providers fail, rate limited, or network is offline
  const fallback: LoginLocation = {
    city: "Unavailable",
    state: "Unavailable",
    country: "Unavailable",
    countryCode: "UN",
    isApproximate: true,
  };
  return fallback;
}

/**
 * Returns a clean, human-readable geographical location string.
 * Never displays "Localhost", "::1", or "Internal Network".
 * If location is missing or unavailable, returns "Location unavailable".
 */
export function formatLocationDisplay(location?: LoginLocation | null): string {
  if (!location) return "Location unavailable";
  const { city, state, country } = location;

  const isInvalid = (val?: string) =>
    !val ||
    val.trim() === "" ||
    val.toLowerCase() === "unavailable" ||
    val.toLowerCase() === "localhost" ||
    val.toLowerCase() === "local" ||
    val.toLowerCase() === "local environment" ||
    val.toLowerCase() === "internal network" ||
    val.toLowerCase() === "unknown";

  if (isInvalid(city) && isInvalid(country)) {
    return "Location unavailable";
  }

  const parts: string[] = [];
  if (!isInvalid(city)) parts.push(city.trim());
  if (!isInvalid(state) && state.trim().toLowerCase() !== city?.trim().toLowerCase()) {
    parts.push(state.trim());
  }
  if (!isInvalid(country)) parts.push(country.trim());

  if (parts.length === 0) {
    return "Location unavailable";
  }

  return parts.join(", ");
}

/**
 * Formats an IP address for clear, professional presentation.
 */
export function formatIpDisplay(ip?: string | null): string {
  if (!ip) return "Unavailable";
  const clean = cleanIpToken(ip);
  if (clean === "::1" || clean === "127.0.0.1" || clean === "localhost") {
    return "127.0.0.1 (Local)";
  }
  return clean;
}

/**
 * Formats browser name and version cleanly without inventing missing versions.
 */
export function formatBrowserDisplay(browser?: LoginBrowserDetails | null): string {
  const name = browser?.name?.trim() || "Unknown Browser";
  const version = browser?.version?.trim();
  if (!version || version.toLowerCase() === "unavailable" || version.toLowerCase() === "unknown") {
    return name;
  }
  const majorMinor = version.split(".").slice(0, 2).join(".");
  return `${name} ${majorMinor}`;
}

/**
 * Formats OS name and version cleanly without inventing missing versions.
 */
export function formatOsDisplay(os?: LoginOsDetails | null): string {
  const name = os?.name?.trim() || "Unknown OS";
  const version = os?.version?.trim();
  if (
    !version ||
    version.toLowerCase() === "unavailable" ||
    version.toLowerCase() === "unknown" ||
    version.toLowerCase() === name.toLowerCase()
  ) {
    return name;
  }
  return `${name} ${version}`;
}

/**
 * Formats device type and optional model cleanly without inventing missing models.
 */
export function formatDeviceDisplay(device?: LoginDeviceDetails | null): string {
  const type = device?.type?.trim() || "Unknown";
  const model = device?.model?.trim();
  if (
    !model ||
    model.toLowerCase() === "unavailable" ||
    model.toLowerCase() === "unknown" ||
    model.toLowerCase() === type.toLowerCase()
  ) {
    return type;
  }
  return `${type} (${model})`;
}

/**
 * Formats a Date to Indian Standard Time (IST) string.
 * Example: "30 Nov 2026, 08:42:04 AM IST"
 */
export function formatISTDateTime(dateVal?: Date | string | null): string {
  if (!dateVal) return "Unavailable";
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "Unavailable";

    const datePart = d.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    const timePart = d.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
    return `${datePart}, ${timePart.toUpperCase()} IST`;
  } catch {
    return String(dateVal);
  }
}
