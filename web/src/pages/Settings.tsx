import { t } from "../lib/i18n.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { BudgetSettings } from "../components/BudgetSettings.tsx";
import { FootageSettings } from "../components/FootageSettings.tsx";
import { ResearchSettings } from "../components/ResearchSettings.tsx";
import { ScriptWritingSettings } from "../components/ScriptWritingSettings.tsx";

export function Settings() {
  return (
    <>
      <PageHeader title={t("Settings")} description={t("Who writes your scripts, where they research, where footage comes from, and how much may be spent.")} />
      <div className="settings">
        <ScriptWritingSettings />
        <ResearchSettings />
        <FootageSettings />
        <BudgetSettings />
      </div>
    </>
  );
}
