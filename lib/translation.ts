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
  provider: "google-cloud" | "google-translate";
}

/**
 * Server-side translation provider abstraction with fallback support.
 * Checks for official GOOGLE_TRANSLATE_API_KEY; falls back cleanly to Google Translate gateway.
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

  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;

  // 1. If official Google Cloud Translation API key is configured, use it
  if (apiKey) {
    try {
      const response = await fetch(
        `https://translation.googleapis.com/language/translate/v2?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            q: [cleanText],
            target: cleanTarget,
            format: "text",
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const translation = data?.data?.translations?.[0];
        if (translation?.translatedText) {
          return {
            translatedText: translation.translatedText,
            detectedSourceLanguage: translation.detectedSourceLanguage || "auto",
            provider: "google-cloud",
          };
        }
      }
    } catch (err) {
      console.warn("Google Cloud Translation API error, falling back:", err);
    }
  }

  // 2. Standard Google Translate Gateway
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      cleanTarget
    )}&dt=t&q=${encodeURIComponent(cleanText)}`;

    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Streamly-Comment-Translator)",
      },
    });

    if (!response.ok) {
      throw new Error(`Translation gateway returned status ${response.status}`);
    }

    const data = await response.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error("Invalid response format from translation gateway");
    }

    const translatedParts = (data[0] as Array<[string]>).map((part) => part[0] || "");
    const translatedText = translatedParts.join("");
    const detectedSourceLanguage = typeof data[2] === "string" ? data[2] : "auto";

    return {
      translatedText,
      detectedSourceLanguage,
      provider: "google-translate",
    };
  } catch (err) {
    console.error("Translation failed:", err);
    throw new Error("Translation service is currently unavailable. Please try again later.");
  }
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

