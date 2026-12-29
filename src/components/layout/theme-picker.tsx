"use client";

import { useEffect, useState } from "react";
import { Check, MonitorSmartphone, Moon, Sun } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const themes = [
  { value: "light", label: "Light", icon: Sun, surface: "#f1f5f9", panel: "#fff" },
  { value: "dark", label: "Dark", icon: Moon, surface: "#10151f", panel: "#303947" },
  { value: "system", label: "System", icon: MonitorSmartphone, surface: "linear-gradient(115deg,#f1f5f9 50%,#10151f 50%)", panel: "linear-gradient(115deg,#fff 50%,#303947 50%)" },
] as const;
type Theme = typeof themes[number]["value"];

export function ThemePicker({ label = false }: { label?: boolean }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Theme>("dark");

  useEffect(() => {
    const update = () => {
      const saved = document.documentElement.dataset.preference;
      setChoice(saved === "light" || saved === "system" ? saved : "dark");
    };
    update();
    window.addEventListener("joyous-theme", update);
    return () => window.removeEventListener("joyous-theme", update);
  }, []);

  const Icon = themes.find(item => item.value === choice)!.icon;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <button type="button" aria-label="Theme" title="Theme"
        className="joy-theme-button inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-semibold">
        <Icon size={18}/>{label && "Theme"}
      </button>
    </DialogTrigger>
    <DialogContent className="max-w-sm p-5">
      <DialogHeader>
        <DialogTitle>Theme</DialogTitle>
        <DialogDescription>Choose a look or follow your device settings.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        {themes.map(({ value, label: name, surface, panel }) =>
          <button key={value} type="button" aria-pressed={value === choice}
            className="joy-theme-option flex items-center gap-3 rounded-2xl border p-3 text-sm font-semibold"
            onClick={() => {
              window.dispatchEvent(new CustomEvent("joyous-choose-theme", { detail: value }));
              setOpen(false);
            }}>
            <span aria-hidden="true" className="grid h-10 w-14 place-items-center rounded-lg border border-slate-300/40" style={{background: surface}}>
              <span className="h-6 w-10 rounded border-t-4 border-indigo-500 shadow-sm" style={{background: panel}} />
            </span>
            {name}{choice === value && <Check className="ml-auto" size={19}/>}
          </button>)}
      </div>
    </DialogContent>
  </Dialog>;
}
