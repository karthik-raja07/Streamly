import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/context/ThemeContext";
import SessionGuard from "@/components/SessionGuard";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Streamly — Watch. Create. Share.",
  description:
    "Streamly is a modern video-sharing platform. Watch high-quality videos, create screen recordings and tutorials, and share with your audience.",
};

const antiFoucScript = `
(function() {
  try {
    var storedTheme = localStorage.getItem('streamly_theme');
    if (storedTheme === 'dark' || storedTheme === 'light') {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(storedTheme);
      return;
    }
    var now = new Date();
    var utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    var ist = new Date(utc + (3600000 * 5.5));
    var hours = ist.getHours();
    var autoTheme = (hours >= 5 && hours < 12) ? 'light' : 'dark';
    document.documentElement.classList.remove('light', 'dark');
    document.documentElement.classList.add(autoTheme);
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: antiFoucScript }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ThemeProvider>
          <SessionGuard />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
