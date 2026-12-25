export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
}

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

export function isValidLanguageCode(code: string): boolean {
  return SUPPORTED_LANGUAGES.some((lang) => lang.code === code.toLowerCase().trim());
}

export function getLanguageName(code: string): string {
  const match = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code === code.toLowerCase().trim()
  );
  return match ? match.name : code;
}

export function getLanguageNativeName(code: string): string {
  const match = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code === code.toLowerCase().trim()
  );
  return match ? match.nativeName : code;
}

export interface TranslationResult {
  translatedText: string;
  detectedSourceLanguage: string;
  provider: "google-cloud" | "google-translate" | "mymemory";
}

function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timeoutId)
  );
}

/**
 * Server-side translation provider abstraction with resilient fallback support:
 * 1. Official Google Cloud Translation API (when GOOGLE_TRANSLATE_API_KEY is set)
 * 2. Google Translate GTX gateway
 * 3. MyMemory public translation API (fallback when cloud/datacenter IPs hit 429/403)
 */
export async function translateText(
  text: string,
  targetLanguage: string
): Promise<TranslationResult> {
  const cleanText = text.trim();
  if (!cleanText) {
    return {
      translatedText: "",
      detectedSourceLanguage: "en",
      provider: "google-translate",
    };
  }

  const cleanTarget = targetLanguage.toLowerCase().trim();
  if (!isValidLanguageCode(cleanTarget)) {
    throw new Error(`Unsupported target language: ${targetLanguage}`);
  }

  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY?.trim();

  // 1. Official Google Cloud Translation API (if configured)
  if (apiKey) {
    try {
      const response = await fetchWithTimeout(
        `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            q: [cleanText],
            target: cleanTarget,
            format: "text",
          }),
        },
        6000
      );

      if (response.ok) {
        const data = await response.json();
        const translation = data?.data?.translations?.[0];
        if (translation?.translatedText) {
          return {
            translatedText: String(translation.translatedText),
            detectedSourceLanguage: translation.detectedSourceLanguage || "auto",
            provider: "google-cloud",
          };
        }
      } else {
        console.warn(
          `[Translation] Google Cloud API returned HTTP ${response.status}; trying fallback.`
        );
      }
    } catch (err) {
      console.warn(
        "[Translation] Google Cloud API error, trying fallback:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  // 2. Google Translate GTX gateway
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      cleanTarget
    )}&dt=t&q=${encodeURIComponent(cleanText)}`;

    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Streamly-Comment-Translator)",
        },
      },
      6000
    );

    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translatedParts = (data[0] as Array<[string]>).map(
          (part) => part?.[0] || ""
        );
        const translatedText = translatedParts.join("").trim();
        if (translatedText) {
          return {
            translatedText,
            detectedSourceLanguage: typeof data[2] === "string" ? data[2] : "auto",
            provider: "google-translate",
          };
        }
      }
    } else {
      console.warn(
        `[Translation] Google GTX gateway returned HTTP ${response.status}; trying MyMemory fallback.`
      );
    }
  } catch (err) {
    console.warn(
      "[Translation] Google GTX error, trying MyMemory fallback:",
      err instanceof Error ? err.message : String(err)
    );
  }

  // 3. MyMemory public API fallback (avoids datacenter IP rate-limits from GTX)
  try {
    const myMemoryUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      cleanText.slice(0, 500)
    )}&langpair=${encodeURIComponent(`Autodetect|${cleanTarget}`)}`;

    const response = await fetchWithTimeout(
      myMemoryUrl,
      {
        headers: { Accept: "application/json" },
      },
      6000
    );

    if (response.ok) {
      const data = await response.json();
      const translatedText =
        typeof data?.responseData?.translatedText === "string"
          ? data.responseData.translatedText.trim()
          : "";
      const detected =
        typeof data?.responseData?.detectedLanguage === "string"
          ? data.responseData.detectedLanguage
          : "auto";

      if (translatedText && data?.responseStatus === 200) {
        return {
          translatedText,
          detectedSourceLanguage: detected,
          provider: "mymemory",
        };
      }
      console.warn(
        "[Translation] MyMemory returned non-200 payload status:",
        data?.responseStatus,
        data?.responseDetails
      );
    } else {
      console.warn(`[Translation] MyMemory returned HTTP ${response.status}`);
    }
  } catch (err) {
    console.error(
      "[Translation] MyMemory fallback failed:",
      err instanceof Error ? err.message : String(err)
    );
  }

  throw new Error("Translation service is currently unavailable. Please try again later.");
}

/**
 * Automatically detects the language of a given text string.
 */
export async function detectLanguage(text: string): Promise<string> {
  try {
    const res = await translateText(text, "en");
    return res.detectedSourceLanguage;
  } catch {
    return "auto";
  }
}
