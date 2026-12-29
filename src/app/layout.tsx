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
    <html suppressHydrationWarning lang="en">
      <head><script dangerouslySetInnerHTML={{__html: `
        (() => {
          const root = document.documentElement;
          const media = matchMedia("(prefers-color-scheme: dark)");
          const key = "joyous-theme";
          function apply(value) {
            const choice = ["light", "dark", "system"].includes(value) ? value : "dark";
            root.dataset.preference = choice;
            root.dataset.theme = choice === "system" ? (media.matches ? "dark" : "light") : choice;
            window.dispatchEvent(new Event("joyous-theme"));
          }
          let saved;
          try { saved = localStorage.getItem(key); } catch {}
          apply(saved);
          media.addEventListener("change", () => apply(root.dataset.preference));
          window.addEventListener("storage", e => { if (e.key === key) apply(e.newValue); });
          window.addEventListener("joyous-choose-theme", e => {
            apply(e.detail);
            try { localStorage.setItem(key, root.dataset.preference); } catch {}
            if (navigator.userAgent.includes("JoyousTheme/1"))
              location.href = "joyous://theme/" + root.dataset.preference;
          });
        })();
      `}} /></head>
      <body className="antialiased min-h-screen bg-slate-50 text-slate-900 font-sans">
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
