import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import useRoles from "../../auth/useRoles";
import { getPortalNavigation } from "../../lib/portalNavigation";
import { Button, Card, PageHeader } from "../../components/ui";

const secondaryPaths = new Set(["/app/wait-ons", "/app/directory", "/app/account", "/app/manage"]);

export default function More() {
  const { roles, loading } = useRoles();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const items = getPortalNavigation(roles).filter(item => secondaryPaths.has(item.to) || item.to.startsWith("/app/tools"));
  return <Card className="phone-more-page">
    <PageHeader title="More" />
    <nav className="phone-list" aria-label="More destinations">
      {items.map(item => <Button key={item.to} to={item.to} variant="ghost" className="phone-list-item">
        <span>{item.label === "Tools" ? "Officer tools" : item.label === "Account" ? "My account" : item.label}</span>
        <span className="phone-list-hint">{item.to === "/app/manage" ? "Desktop setup" : "›"}</span>
      </Button>)}
    </nav>
    {loading && <p role="status">Loading your tools...</p>}
    <Button variant="outline-secondary" className="phone-more-logout" onClick={async () => {
      await signOut(); navigate("/login", { replace: true });
    }}>Logout</Button>
  </Card>;
}
