import type { Metadata, Viewport } from "next";
import { M_PLUS_1_Code, Zen_Kaku_Gothic_New } from "next/font/google";
import { BRAND } from "../lib/brand";
import "./globals.css";

const text = Zen_Kaku_Gothic_New({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-text" });
const code = M_PLUS_1_Code({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-code" });
export const dynamic = "force-dynamic"; // the backend address is read when a page is served
export const metadata: Metadata = {
  title: BRAND, description: "Tasks, notes and calendar, shared with your AI tools.", applicationName: BRAND, robots: { index: false },
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "default" },
};
export const viewport: Viewport = { viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f5f4fa" }, { media: "(prefers-color-scheme: dark)", color: "#12111f" }] };
// Runs before the first paint, so the chosen theme never flashes.
const theme = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${text.variable} ${code.variable}`} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: theme }} /></head><body>{children}</body></html>;
}
