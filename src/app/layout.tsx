import type { Metadata } from "next";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "Joyous Industries CRM",
  description:
    "Sales & HRM Portal for Joyous Industries — Construction Chemicals, Tile Adhesives, Epoxy, Grouts & Waterproofing",
  manifest: "/manifest.webmanifest",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen bg-slate-50 text-slate-900 font-sans">
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
