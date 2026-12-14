"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * ⌘K / Ctrl+K focuses the feed search box (navigating home first when the
 * input is not on the current page). Cheap global shortcut; no palette UI.
 */
export function SearchShortcut() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      const input = document.getElementById("feed-q");
      if (input instanceof HTMLInputElement) {
        input.focus();
        input.select();
        return;
      }
      router.push("/");
      // The feed input mounts after navigation; poll briefly for it.
      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        const el = document.getElementById("feed-q");
        if (el instanceof HTMLInputElement) {
          el.focus();
          el.select();
          clearInterval(timer);
        } else if (attempts >= 20) {
          clearInterval(timer);
        }
      }, 100);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, pathname]);

  return null;
}
