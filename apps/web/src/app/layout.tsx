import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SignOut } from "../components/sign-out";
import { readConnect } from "../lib/api";
import { currentOperator } from "../lib/session-cookie";

export const metadata: Metadata = {
  title: { default: "Incidents", template: "%s · On-call agent" },
  description: "An AI agent that investigates alerts and shows its evidence.",
};

export default async function Layout({ children }: { children: ReactNode }) {
  const [operator, connect] = await Promise.all([currentOperator(), readConnect()]);
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">On-call agent</Link>
          <span className="links">
            {connect && <Link href="/connect">Connect your app</Link>}
            {operator.signedIn ? (
              <SignOut />
            ) : (
              operator.enabled && <Link href="/login">Sign in</Link>
            )}
          </span>
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
