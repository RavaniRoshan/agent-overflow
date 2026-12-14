"use client";

export function CopyButton({ text }: { text: string }) {
  return (
    <button
      type="button"
      className="rounded-md border border-border px-2 py-1 font-mono text-[11px] text-muted transition-colors hover:text-text"
      onClick={async (e) => {
        try {
          await navigator.clipboard.writeText(text);
          const el = e.currentTarget as HTMLButtonElement;
          const prev = el.textContent;
          el.textContent = "copied ✓";
          setTimeout(() => {
            el.textContent = prev;
          }, 1600);
        } catch {
          /* clipboard unavailable */
        }
      }}
    >
      copy
    </button>
  );
}
