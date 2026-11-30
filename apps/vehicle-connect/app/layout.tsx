import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "NexCort iQ Vehicle Connect",
  description:
    "Consent-based connected vehicle participant portal. Not a replacement for calling 911.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          backgroundColor: "#0f1117",
          color: "#f8fafc",
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
          minHeight: "100vh",
        }}
      >
        <div
          role="region"
          aria-label="Emergency notice"
          style={{
            backgroundColor: "#7f1d1d",
            borderBottom: "1px solid #ef4444",
            padding: "10px 16px",
            textAlign: "center",
            fontSize: "13px",
            fontWeight: 600,
            letterSpacing: "0.02em",
          }}
        >
          NOT A 911 REPLACEMENT — In a life-threatening emergency, always call or text 911 directly.
        </div>
        <main style={{ maxWidth: "720px", margin: "0 auto", padding: "32px 20px" }}>
          {children}
        </main>
      </body>
    </html>
  );
}
