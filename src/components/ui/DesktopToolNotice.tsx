import Button from "./Button";
import Card from "./Card";
import PageHeader from "./PageHeader";

export default function DesktopToolNotice({ title }: { title: string }) {
  return <Card className="phone-desktop-notice">
    <PageHeader title={title} subtitle="Use a computer for this setup tool." />
    <p>Open the portal on a larger screen to manage this configuration. Your existing settings remain available there.</p>
    <Button to="/app/more" variant="outline-secondary">Back to More</Button>
  </Card>;
}
