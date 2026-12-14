import {
  canAccessAllChairTools, canAccessChairTool, canAccessManagement, getChairRoleSlugs,
} from "../auth/roleAccess";
import type { AppShellNavItem } from "../components/ui/AppShell";

export function getPortalNavigation(roles: string[]): AppShellNavItem[] {
  const allTools = canAccessAllChairTools(roles);
  const chairs = getChairRoleSlugs(roles).filter(role => canAccessChairTool(roles, role));
  const tools = allTools || chairs.length ? [{
    to: !allTools && chairs.length === 1 ? `/app/tools/${chairs[0]}` : "/app/tools",
    label: "Tools", description: allTools ? "All chairs" : "Chair",
  }] : [];
  return [
    { to: "/app", label: "Dashboard", description: "Overview", end: true },
    { to: "/app/scheduling", label: "Calendar", description: "Events" },
    ...tools,
    { to: "/app/finances", label: "My Finances", description: "Payments" },
    { to: "/app/announcements", label: "Announcements", description: "Posts" },
    { to: "/app/wait-ons", label: "Wait-ons", description: "Assignments" },
    { to: "/app/directory", label: "Directory", description: "Members" },
    { to: "/app/account", label: "Account", description: "Profile" },
    ...(canAccessManagement(roles) ? [{ to: "/app/manage", label: "Management", description: "Chapter" }] : []),
  ];
}

export const phoneTabs = [
  { to: "/app", label: "Home", end: true, icon: "home" },
  { to: "/app/scheduling", label: "Calendar", icon: "calendar" },
  { to: "/app/announcements", label: "Posts", icon: "posts" },
  { to: "/app/finances", label: "Finances", icon: "finances" },
  { to: "/app/more", label: "More", icon: "more" },
];

export function isMoreLocation(pathname: string) {
  return !phoneTabs.slice(0, 4).some(tab => tab.end ? pathname === tab.to : pathname === tab.to || pathname.startsWith(`${tab.to}/`));
}
