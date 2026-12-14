import { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import {
  canAccessManagement,
} from "../auth/roleAccess";
import useRoles from "../auth/useRoles";
import { AppShell } from "../components/ui";
import DesktopToolNotice from "../components/ui/DesktopToolNotice";
import { getPortalNavigation } from "../lib/portalNavigation";
import { usePhoneLayout } from "../lib/usePhoneLayout";

export default function AppLayout() {
  const { roles } = useRoles();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const navigation = useNavigationType();
  const scrollPositions = useRef(new Map<string, number>());
  const phone = usePhoneLayout();

  useLayoutEffect(() => {
    const positions = scrollPositions.current;
    const previous = history.scrollRestoration;
    history.scrollRestoration = "manual";
    const target = navigation === "POP" ? positions.get(location.key) ?? 0 : 0;
    window.scrollTo({ top: target, behavior: "instant" });
    let observer: ResizeObserver | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      observer?.disconnect(); clearTimeout(timeout);
      window.removeEventListener("wheel", stop); window.removeEventListener("touchstart", stop); window.removeEventListener("keydown", stop);
    };
    if (target > document.documentElement.scrollHeight - window.innerHeight) {
      observer = new ResizeObserver(() => {
        if (document.documentElement.scrollHeight - window.innerHeight >= target) {
          window.scrollTo({ top: target, behavior: "instant" }); stop();
        }
      });
      observer.observe(document.querySelector(".app-shell__content") ?? document.body);
      timeout = setTimeout(stop, 10000);
      window.addEventListener("wheel", stop, { passive: true }); window.addEventListener("touchstart", stop, { passive: true }); window.addEventListener("keydown", stop);
    }
    return () => { stop(); positions.set(location.key, window.scrollY); history.scrollRestoration = previous; };
  }, [location.key, navigation]);

  async function handleLogout() {
    await signOut();
    navigate("/login", { replace: true });
  }

  const roleLabel = roles.length > 0 ? roles.join(", ") : "member";
  const navItems = getPortalNavigation(roles);
  const desktopTitle = phone && pathname.startsWith("/app/manage") && canAccessManagement(roles)
    ? "Chapter management" : phone && pathname === "/app/system-admin" && roles.includes("admin") ? "System settings" : null;

  return (
    <AppShell navItems={navItems} roleLabel={roleLabel} onLogout={handleLogout}>
      {desktopTitle ? <DesktopToolNotice title={desktopTitle} /> : <Outlet />}
    </AppShell>
  );
}
