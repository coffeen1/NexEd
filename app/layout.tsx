import type { Metadata } from "next";
import Link from "next/link";
import { AIStatusBanner } from "@/components/AIStatusBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "NexEd",
  description: "AI-built curricula from where you are to where you want to be.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            Nex<span>Ed</span>
          </Link>
          <nav>
            <Link href="/settings" className="btn btn-small btn-ghost">
              AI account
            </Link>
            <Link href="/new" className="btn btn-small">
              New course
            </Link>
          </nav>
        </header>
        <AIStatusBanner />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
