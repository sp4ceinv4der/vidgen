import { PageHeader } from "../components/PageHeader.tsx";

export function NotBuilt({ title, planned, command }: { title: string; planned: string; command?: string }) {
  return (
    <>
      <PageHeader title={title} />
      <section className="panel empty">
        <h2>This screen is not built yet</h2>
        <p>Planned here: {planned}</p>
        {command && (
          <p>
            For now, use <code>{command}</code>.
          </p>
        )}
      </section>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <p>
        <a href="#/">Go to your documentaries</a>
      </p>
    </>
  );
}
