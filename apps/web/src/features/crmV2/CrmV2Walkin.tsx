import { useEffect } from "react";
import { Plus } from "lucide-react";
import { CRM_STORE_PATHS, crmStoreVisitPath, hasPermission, type CrmStore } from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { ReadState, useCrmWorkspace } from "@/features/crm/CrmShared";
import { AvailabilityPanel, FormSetupPanel, QueuePanel } from "@/features/crm/CrmWalkinView";
import { prefetchWalkinForm } from "@/features/crm/walkinFormCache";
import { FLOATING_BUTTON_CLASSES, FLOATING_HIDDEN_CLASSES, FLOATING_LEVEL_CLASSES, useFloatingAutoHide } from "@/features/tasks/GlobalVoiceTaskButton";
import { NewWalkinButton } from "./CrmV2Frame";

/** "Tue, 15 Dec 2026". */
const longDay = (day: string) => `${new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short" })}, ${formatDate(`${day}T00:00:00`)}`;

export type CrmV2WalkinTab = "walkins" | "availability" | "setup";

/**
 * A CRM's Walk-in page (owner design 2026-12-15): Walk-ins, CRM on Duty and Form Setup in one panel. Walk-ins is
 * the day's list with its counts and filters; adding one is the New Walk-in dialog (NewWalkin), opened from the
 * top right, the empty list, or the round + on a phone.
 */
export function CrmV2Walkin({ navigate, store, tab = "walkins", canRegister, onNew }: {
  navigate: (to: string) => void; store: CrmStore; tab?: CrmV2WalkinTab; canRegister: boolean; onNew: () => void;
}) {
  const auth = useOptionalAuth();
  const canManageForms = !!auth?.access && hasPermission(auth.access, "crm.manage_forms");
  const mayRegister = !!auth?.access && hasPermission(auth.access, "crm.walkin");
  const workspace = useCrmWorkspace();
  const info = workspace.info;
  const away = useFloatingAutoHide();
  // The walk-in form is read as this page opens, so Open and Continue show it at once.
  const boundTemplate = info?.walkin_form.published_template_id ?? null;
  useEffect(() => { prefetchWalkinForm(boundTemplate); }, [boundTemplate]);
  const paths = CRM_STORE_PATHS[store];
  const tabs: readonly Readonly<{ value: CrmV2WalkinTab; label: string; href: string }>[] = [
    { value: "walkins", label: "Walk-ins", href: paths.walkin },
    { value: "availability", label: "CRM on Duty", href: paths.availability },
    ...(canManageForms ? [{ value: "setup" as const, label: "Form Setup", href: paths.formSetup }] : []),
  ];
  const shown: CrmV2WalkinTab = tab === "setup" && !canManageForms ? "walkins" : tab;
  const today = info ? longDay(info.today) : null;
  return (
    <div className="md:rounded-[1.375rem] md:border md:border-task-border md:bg-task-bg md:p-5 md:shadow-card">
      {/* Phones have no CRM title above, so the page names itself. */}
      <h1 className="page-title md:sr-only">Walk-in</h1>
      {today ? <p className="mb-3 mt-0.5 text-sm text-task-text-muted md:hidden">{today}</p> : null}
      <div aria-label="Walk-in views" className="scroll-x no-scrollbar flex gap-2 md:border-b md:border-task-border md:pb-4" role="group">
        {tabs.map((item) => (
          <button aria-pressed={shown === item.value} className={cn(
            "min-h-10 shrink-0 rounded-xl border px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
            shown === item.value ? "border-task-text bg-task-text text-task-bg" : "border-task-border bg-task-bg text-task-text hover:border-gold/45",
          )} key={item.value} onClick={() => navigate(item.href)} type="button">{item.label}</button>
        ))}
      </div>
      <div className="mt-4">
        <ReadState error={workspace.error} hasData={!!info} label="Loading" loading={!info && !workspace.error} onRetry={workspace.reload}>
          {info && shown === "availability" ? <AvailabilityPanel info={info} />
            : info && shown === "setup" ? <FormSetupPanel info={info} onSaved={workspace.reload} />
            : info && info.register_branches.length ? (
              <QueuePanel emptyAction={<NewWalkinButton canRegister={canRegister} onClick={onNew} />} heading="Today's Walk-ins" info={info} navigate={navigate} refresh={0} subheading={today} visitPath={(id) => crmStoreVisitPath(store, id)} />
            ) : info ? (
              <EmptyState action={<NewWalkinButton canRegister={false} className="md:hidden" onClick={onNew} />} title="You cannot add walk-ins yet">
                {mayRegister ? "Ask an admin to set your store." : "Ask an admin to give you walk-in access."}
              </EmptyState>
            ) : null}
        </ReadState>
      </div>
      {canRegister && shown === "walkins" ? (
        <div className={cn("fixed right-3 z-20 md:hidden", FLOATING_BUTTON_CLASSES, FLOATING_LEVEL_CLASSES[0], away && FLOATING_HIDDEN_CLASSES)}>
          <Button aria-label="New Walk-in" className="size-14 rounded-full p-0 shadow-lift ring-4 ring-task-bg/60" onClick={onNew} title="New Walk-in" type="button"><Plus aria-hidden className="size-7" /></Button>
        </div>
      ) : null}
    </div>
  );
}
