"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import type { ThemeMode } from "@/lib/models";

interface ThemeContextValue {
  theme: ThemeMode;
  isManual: boolean;
  toggleTheme: () => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  isLoading: boolean;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const STORAGE_THEME_KEY = "streamly_theme";
const STORAGE_IS_MANUAL_KEY = "streamly_theme_is_manual";

function applyThemeToDom(theme: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.remove("light");
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
    root.classList.add("light");
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [isManual, setIsManual] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Initialize theme on mount from DOM or localStorage
  useEffect(() => {
    let initialTheme: ThemeMode = "dark";
    let initialIsManual = false;

    if (typeof window !== "undefined") {
      const storedTheme = localStorage.getItem(STORAGE_THEME_KEY);
      const storedIsManual = localStorage.getItem(STORAGE_IS_MANUAL_KEY) === "true";

      if (storedTheme === "light" || storedTheme === "dark") {
        initialTheme = storedTheme;
        initialIsManual = storedIsManual;
      } else if (document.documentElement.classList.contains("light")) {
        initialTheme = "light";
      } else if (document.documentElement.classList.contains("dark")) {
        initialTheme = "dark";
      }
    }

    setThemeState(initialTheme);
    setIsManual(initialIsManual);
    applyThemeToDom(initialTheme);
    setIsLoading(false);
  }, []);

  // When user signs in or auth state changes, fetch authoritative theme from backend
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        try {
          const token = await currentUser.getIdToken();
          const res = await fetch("/api/user-data/theme", {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            cache: "no-store",
          });

          if (res.ok) {
            const data = await res.json();
            const serverTheme: ThemeMode = data.theme === "light" ? "light" : "dark";
            const serverIsManual = Boolean(data.isManualTheme);

            setThemeState(serverTheme);
            setIsManual(serverIsManual);
            applyThemeToDom(serverTheme);

            if (typeof window !== "undefined") {
              localStorage.setItem(STORAGE_THEME_KEY, serverTheme);
              localStorage.setItem(STORAGE_IS_MANUAL_KEY, String(serverIsManual));
            }
          }
        } catch (err) {
          console.error("[ThemeContext] Error syncing user theme:", err);
        }
      }
    });

    return () => unsubscribe();
  }, []);

  // Set theme manually
  const setTheme = useCallback(async (newTheme: ThemeMode) => {
    setThemeState(newTheme);
    setIsManual(true);
    applyThemeToDom(newTheme);

    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_THEME_KEY, newTheme);
      localStorage.setItem(STORAGE_IS_MANUAL_KEY, "true");
      window.dispatchEvent(
        new CustomEvent("streamly:theme-changed", { detail: { theme: newTheme } })
      );
    }

    // Persist to MongoDB if user is signed in
    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const token = await currentUser.getIdToken();
        await fetch("/api/user-data/theme", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ theme: newTheme }),
        });
      } catch (err) {
        console.error("[ThemeContext] Error saving manual theme:", err);
      }
    }
  }, []);

  // Toggle between light and dark
  const toggleTheme = useCallback(async () => {
    const nextTheme: ThemeMode = theme === "dark" ? "light" : "dark";
    await setTheme(nextTheme);
  }, [theme, setTheme]);

  // Sync across tabs via storage event
  useEffect(() => {
    function handleStorage(e: StorageEvent) {
      if (e.key === STORAGE_THEME_KEY && (e.newValue === "light" || e.newValue === "dark")) {
        setThemeState(e.newValue);
        applyThemeToDom(e.newValue);
      }
      if (e.key === STORAGE_IS_MANUAL_KEY) {
        setIsManual(e.newValue === "true");
      }
    }

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isManual,
        toggleTheme,
        setTheme,
        isLoading,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
