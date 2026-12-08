'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

/**
 * The small-screen menu: a <details> that opens and closes without JavaScript (FR-029). With
 * JavaScript it also closes like a menu: after a link is followed, on Escape, and on a click outside.
 */
export function MobileMenu({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const lastPathname = useRef(pathname);

  // Closes when the page changes, which also covers back and forward navigation. Only on a change:
  // the first run must not shut a menu the visitor opened before hydration.
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.open) return;
      const focusWasInside = details.contains(document.activeElement);
      details.open = false;
      if (focusWasInside) details.querySelector('summary')?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (details.open && !details.contains(event.target as Node)) details.open = false;
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  // Delegated from <details>: closes when a menu link is followed in this tab, including a link to
  // the current page, which doesn't change the pathname. Modified or non-primary clicks open the
  // link elsewhere (new tab or window), so the menu stays open for them.
  function closeWhenLinkFollowed(event: MouseEvent<HTMLDetailsElement>) {
    const opensElsewhere = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!opensElsewhere && (event.target as Element).closest('a')) event.currentTarget.open = false;
  }

  return (
    <details ref={ref} className={className} onClick={closeWhenLinkFollowed}>
      <summary className="cursor-pointer rounded border border-border px-3 py-1 text-sm">Menu</summary>
      {children}
    </details>
  );
}
