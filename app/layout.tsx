import type { Metadata, Viewport } from "next";
import "./dawn-ui.css";
import "./desktop-auth.css";
import "./community/community.css";
import "./character-themes.css";
import "./classic-themes.css";
import "./components/anime-motion.css";
import "./workspace.css";
import "./study-session.css";
import CharacterMotion from "./components/CharacterMotion";
import ApiHeartbeat from "./components/ApiHeartbeat";
import { themeBootstrapScript } from "./community/themes";

export const viewport: Viewport = { viewportFit: "cover", interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  metadataBase: new URL("https://dawnstudy.vercel.app"),
  title: "Dawnstudy — make learning stick",
  description: "Turn your class notes into a smarter way to study.",
  applicationName: "Dawnstudy",
  openGraph: {
    type: "website",
    url: "https://dawnstudy.vercel.app/",
    siteName: "Dawnstudy",
    title: "Dawnstudy — make learning stick",
    description: "Turn your learning materials into flashcards, quizzes, and a study rhythm that sticks.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Dawnstudy — make learning stick",
    description: "Turn your learning materials into flashcards, quizzes, and a study rhythm that sticks.",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" data-theme="light" data-character="classic" data-color-theme="classic-light" suppressHydrationWarning><head><link rel="preload" href="/fonts/dm-sans.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }}/></head><body><ApiHeartbeat/><CharacterMotion/>{children}</body></html>;
}
