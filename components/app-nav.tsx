"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, FlaskConical, MessageSquare, Radio, Trophy } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "AI Chat", shortLabel: "AI Chat", icon: MessageSquare },
  { href: "/live", label: "Live Matches", shortLabel: "Live", icon: Radio },
  {
    href: "/results",
    label: "Results (7 Days)",
    shortLabel: "Results",
    icon: Trophy,
  },
  {
    href: "/lab",
    label: "Lab",
    shortLabel: "Lab",
    icon: FlaskConical,
  },
  {
    href: "/monitor",
    label: "VPS Monitor",
    shortLabel: "Monitor",
    icon: Activity,
  },
];

function isNavActive(pathname: string | null, href: string) {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppNav({ className = "" }: { className?: string }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main Navigation"
      className={`flex items-center gap-1 ${className}`.trim()}
    >
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isNavActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              active
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5 shrink-0" />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Mobile Navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid h-14 max-w-md grid-cols-5 items-center gap-0.5 px-1.5">
        {NAV_ITEMS.map(({ href, shortLabel, icon: Icon }) => {
          const active = isNavActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{shortLabel}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
