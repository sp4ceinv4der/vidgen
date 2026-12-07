import { PageHeader } from "../components/PageHeader.tsx";
import { BudgetSettings } from "../components/BudgetSettings.tsx";
import { ResearchSettings } from "../components/ResearchSettings.tsx";
import { ScriptWritingSettings } from "../components/ScriptWritingSettings.tsx";

export function Settings() {
  return (
    <>
      <PageHeader title="Settings" description="Who writes your scripts, where they research, and how much may be spent." />
      <div className="settings">
        <ScriptWritingSettings />
        <ResearchSettings />
        <BudgetSettings />
      </div>
    </>
  );
}
