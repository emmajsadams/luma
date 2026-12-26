import type { Metadata, Viewport } from "next";
import { BRAND } from "../lib/brand";
// From npm rather than Google's servers, so building never depends on a download. Browsers fetch only the characters a page uses.
import "@fontsource/zen-kaku-gothic-new/400.css";
import "@fontsource/zen-kaku-gothic-new/500.css";
import "@fontsource/zen-kaku-gothic-new/700.css";
import "@fontsource-variable/m-plus-1-code/index.css";
import "./globals.css";

export const dynamic = "force-dynamic"; // the backend address is read when a page is served
export const metadata: Metadata = {
  title: BRAND, description: "Tasks, notes and calendar, shared with your AI tools.", applicationName: BRAND, robots: { index: false },
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "default" },
};
export const viewport: Viewport = { viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f5f4fa" }, { media: "(prefers-color-scheme: dark)", color: "#12111f" }] };
// Runs before the first paint, so the chosen theme never flashes.
const theme = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: theme }} /></head><body>{children}</body></html>;
}
