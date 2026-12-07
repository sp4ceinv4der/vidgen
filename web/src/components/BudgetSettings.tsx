import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { BudgetInfo } from "../../../src/server/contract.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

export function BudgetSettings() {
  const { data, error } = useResource<BudgetInfo>("/settings/budget");
  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? t("Loading budget…")}</p>;
  return <BudgetForm initial={data} />;
}

function BudgetForm({ initial }: { initial: BudgetInfo }) {
  const [budget, setBudget] = useState(initial);
  const [limit, setLimit] = useState(String(initial.monthlyLimitUsd));
  const [warn, setWarn] = useState(String(Math.round(initial.warnAtFraction * 100)));
  const [notice, setNotice] = useState<{ ok: boolean; message: string }>();

  return (
    <form
      className="panel form"
      onSubmit={async (event) => {
        event.preventDefault();
        try {
          setBudget(
            await send<BudgetInfo>("PUT", "/settings/budget", {
              monthlyLimitUsd: Number(limit),
              warnAtFraction: Number(warn) / 100,
            }),
          );
          setNotice({ ok: true, message: t("Saved.") });
        } catch (failure) {
          setNotice({ ok: false, message: (failure as Error).message });
        }
      }}
    >
      <h2>{t("Monthly budget")}</h2>
      <p className="muted">
        {t("Spent this month: {spent} of {limit}.", { spent: `$${(budget.spentMicros / 1_000_000).toFixed(2)}`, limit: `$${budget.monthlyLimitUsd.toFixed(2)}` })}
      </p>
      <div className="fields">
        <label>
          {t("Spending limit (USD)")}
          <input type="number" min="0" step="1" required value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <label>
          {t("Warn me at (%)")}
          <input type="number" min="0" max="100" required value={warn} onChange={(e) => setWarn(e.target.value)} />
        </label>
      </div>
      <div className="actions">
        <button type="submit" className="primary">
          {t("Save budget")}
        </button>
      </div>
      {notice && (
        <p role="status" className={notice.ok ? "success" : "banner"}>
          {notice.message}
        </p>
      )}
    </form>
  );
}
