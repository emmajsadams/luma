import type { MetadataRoute } from "next";
import { BRAND } from "../lib/brand";
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: BRAND,
    short_name: BRAND,
    description: "Tasks, notes and calendar, shared with your AI tools.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#12111f",
    theme_color: "#12111f",
    icons: [
      {
        src: "/icons/luma-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/luma-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/luma-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
