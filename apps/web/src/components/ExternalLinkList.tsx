import type { ExternalLink } from '@/shared/profile-links';

/**
 * A labelled list of links to other sites. They open in the same tab like every other link on the
 * site; `py-0.5` makes each one at least 24px tall (WCAG 2.2 target size).
 */
export function ExternalLinkList({ links, label, className }: { links: readonly ExternalLink[]; label: string; className?: string }) {
  return (
    <ul aria-label={label} className={className}>
      {links.map((link) => (
        <li key={link.href}>
          <a href={link.href} rel={link.rel} className="inline-block py-0.5">
            {link.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
