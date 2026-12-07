import { t } from "../lib/i18n.ts";
import { PageHeader } from "../components/PageHeader.tsx";

export function NotFound() {
  return (
    <>
      <PageHeader title={t("Page not found")} />
      <p>
        <a href="#/">{t("Go to your documentaries")}</a>
      </p>
    </>
  );
}
