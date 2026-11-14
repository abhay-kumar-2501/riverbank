import type { MetadataRoute } from "next";

/** Lets phones "Add to Home Screen" and open Riverbank full screen, like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Riverbank",
    short_name: "Riverbank",
    description: "A friendly poker companion: track the table, see your odds, get a clear next move",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b1613",
    theme_color: "#0b1613",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
