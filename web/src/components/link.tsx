import type { ComponentProps } from "react";

// Native history keeps the mounted query worker and filters across exported pages.
// Each href also points to a real directory for new tabs, reloads and direct links.
export function navigate(href: string) {
  if (location.pathname !== href) window.history.pushState(null, "", href);
}
export default function Link({
  href,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  return (
    <a
      href={href}
      {...props}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
          return;
        e.preventDefault();
        onClick?.(e);
        navigate(href);
      }}
    />
  );
}
