import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import Badge from "./Badge";
import Button from "./Button";
import { cx } from "./utils";
import { isMoreLocation, phoneTabs } from "../../lib/portalNavigation";
import { useViewportQuery } from "../../lib/usePhoneLayout";

export type AppShellNavItem = {
  to: string;
  label: string;
  description?: string;
  end?: boolean;
};

export type AppShellProps = {
  children: ReactNode;
  navItems: AppShellNavItem[];
  brandName?: string;
  brandKicker?: string;
  roleLabel: string;
  onLogout: () => void;
};

function navClass({ isActive }: { isActive: boolean }) {
  return cx("app-shell__nav-link", isActive && "app-shell__nav-link--active");
}

function TabIcon({ icon }: { icon: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === "home" ? <><path d="m3 10 9-7 9 7v10H3Z" /><path d="M9 20v-7h6v7" /></> :
      icon === "calendar" ? <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18M7 14h3M14 14h3M7 17h3" /></> :
      icon === "posts" ? <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></> :
      icon === "finances" ? <><rect x="3" y="6" width="18" height="15" rx="2" /><path d="M3 8V5l14-3v4M15 11h6v6h-6Z" /><circle cx="17" cy="14" r=".5" /></> :
      <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>}
  </svg>;
}

export default function AppShell({
  children,
  navItems,
  brandName = "Chapter Portal",
  brandKicker = "Operations",
  roleLabel,
  onLogout,
}: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const compact = useViewportQuery("(max-width: 980px)");
  const phone = useViewportQuery("(max-width: 639px)");
  const { pathname } = useLocation();
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen || !compact || phone) return;
    const previousOverflow = document.body.style.overflow;
    const opener = menuButton.current;
    document.body.style.overflow = "hidden";
    const links = () => Array.from(sidebar.current?.querySelectorAll<HTMLElement>("a,button") ?? []).filter(element => element.getClientRects().length);
    links()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
      if (event.key !== "Tab") return;
      const targets = links(), first = targets[0], last = targets.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      if (opener?.getClientRects().length) opener.focus();
    };
  }, [menuOpen, compact, phone]);

  return (
    <div className={cx("app-shell", collapsed && "app-shell--collapsed")}>
      <aside ref={sidebar} id="portal-sidebar" inert={compact && !menuOpen} aria-hidden={compact && !menuOpen ? true : undefined}
        role={compact && menuOpen ? "dialog" : undefined} aria-modal={compact && menuOpen ? true : undefined} aria-label="Portal navigation"
        className={cx("app-shell__sidebar", menuOpen && "app-shell__sidebar--open")}>
        <div className="app-shell__brand-area">
          <Link to="/app" className="app-shell__brand" onClick={() => setMenuOpen(false)}>
            <span className="app-shell__brand-mark app-shell__brand-mark--crest" aria-hidden="true">
              <img className="app-shell__brand-crest" src="/sae-crest.png" alt="" />
            </span>
            <span className="app-shell__brand-copy">
              <span className="app-shell__brand-kicker">{brandKicker}</span>
              <span className="app-shell__brand-name">{brandName}</span>
            </span>
          </Link>
        </div>

        <nav className="app-shell__nav" aria-label="Primary">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={navClass}
              onClick={() => setMenuOpen(false)}
              title={collapsed ? item.label : undefined}
            >
              <span className="app-shell__nav-initial" aria-hidden="true">
                {item.label.slice(0, 1)}
              </span>
              <span className="app-shell__nav-label">{item.label}</span>
              {item.description && <span className="app-shell__nav-description">{item.description}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="app-shell__profile">
          <span className="app-shell__profile-label">Signed in as</span>
          <Badge variant="neutral" className="app-shell__role-badge">
            {roleLabel}
          </Badge>
          <Button type="button" variant="outline-light" size="sm" onClick={onLogout}>
            Logout
          </Button>
        </div>
      </aside>

      <button
        type="button"
        className="app-shell__collapse-button"
        aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
        aria-controls="portal-sidebar"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((current) => !current)}
      >
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
      </button>

      <div className="app-shell__mobile-bar">
        <Link to="/app" className="app-shell__mobile-brand" onClick={() => setMenuOpen(false)}>
          <span className="app-shell__brand-mark app-shell__brand-mark--crest" aria-hidden="true">
            <img className="app-shell__brand-crest" src="/sae-crest.png" alt="" />
          </span>
          <span>Chapter Portal</span>
        </Link>
        <button
          type="button"
          ref={menuButton}
          className="app-shell__menu-button"
          aria-expanded={menuOpen}
          aria-controls="portal-sidebar"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? "Close" : "Menu"}
        </button>
      </div>

      {menuOpen && <button type="button" className="app-shell__scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}

      <main className="app-shell__main">
        <div className="app-shell__content">{children}</div>
      </main>

      <nav className="app-shell__bottom-nav" aria-label="Phone navigation">
        {phoneTabs.map(tab => {
          const moreActive = tab.icon === "more" && isMoreLocation(pathname);
          if (tab.icon === "more") return <Link key={tab.to} to={tab.to} aria-current={moreActive ? "page" : undefined}
            className={cx("app-shell__bottom-link", moreActive && "app-shell__bottom-link--active")} onClick={() => setMenuOpen(false)}>
            <TabIcon icon={tab.icon} /><span>{tab.label}</span>
          </Link>;
          return <NavLink key={tab.to} to={tab.to} end={tab.end}
            className={({ isActive }) => cx("app-shell__bottom-link", (isActive || moreActive) && "app-shell__bottom-link--active")}
            onClick={() => setMenuOpen(false)}>
            <TabIcon icon={tab.icon} /><span>{tab.label}</span>
          </NavLink>;
        })}
      </nav>
    </div>
  );
}
