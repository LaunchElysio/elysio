import type { Metadata } from "next";
import { SiteTour } from "./site-tour";
import "./globals.css";
import "./console.css";
export const metadata: Metadata = {
  metadataBase: new URL(
    `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || "elysio-theta.vercel.app"}`,
  ),
  title: "Elysio — Multichain token launch studio",
  description:
    "Launch on Elysio’s native HYPE bonding curve or through Montra, Pons, Bankr and Flap. Follow new launches, explore live charts and trade from your wallet.",
  icons: {
    icon: { url: "/favicon.svg?v=ripple", type: "image/svg+xml", sizes: "any" },
  },
  openGraph: {
    type: "website",
    siteName: "Elysio",
    locale: "en_US",
    url: "./",
    images: [{
      url: "/brand/elysio-share.png?v=ripple-mark",
      type: "image/png",
      width: 1200,
      height: 630,
      alt: "The yellow Elysio Ripple symbol centered on a black background.",
    }],
  },
  twitter: { card: "summary_large_image", site: "@LaunchElysio" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <SiteTour />
      </body>
    </html>
  );
}
