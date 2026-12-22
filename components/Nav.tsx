"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Top-level navigation between the two pages. Works at 360 px wide. */
export function Nav() {
  const pathname = usePathname();
  return (
    <nav className="nav" aria-label="Pages">
      <Link
        href="/"
        className="nav-link"
        aria-current={pathname === "/" ? "page" : undefined}
      >
        Channels
      </Link>
      <Link
        href="/instagram"
        className="nav-link"
        aria-current={pathname === "/instagram" ? "page" : undefined}
      >
        Instagram
      </Link>
    </nav>
  );
}
