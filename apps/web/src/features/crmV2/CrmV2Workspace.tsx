import { useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { Button } from "@/components/ui";
import { CrmPageHeader } from "@/features/customers/crmUi";
import { AppLink } from "@/features/crm/CrmShared";
import { useCrmSections } from "@/features/crm/CrmSidebar";
import { AddClientEntry } from "./AddClientEntry";
import { Client360 } from "./Client360";

/**
 * CRM V2 (owner, 2026-12-10): new screens over the one customer master. The
 * route and the `crm.version_two` permission are checked by the CRM workspace;
 * every read checks them again on the server.
 */
export function CrmV2Workspace({ view, clientCode, navigate }: { view: "home" | "client"; clientCode?: string; navigate: (to: string) => void }) {
  if (view === "client" && clientCode) return <Client360 clientCode={clientCode} key={clientCode} navigate={navigate} />;
  return <CrmV2Home navigate={navigate} />;
}

function CrmV2Home({ navigate }: { navigate: (to: string) => void }) {
  const [adding, setAdding] = useState(false);
  const sections = useCrmSections().filter((item) => item.id !== "v2" && item.id !== "dashboard");
  return (
    <div>
      <CrmPageHeader
        actions={<Button onClick={() => setAdding(true)} type="button"><Plus aria-hidden className="h-4 w-4" />Add client entry</Button>}
        meta="Find a customer by mobile number, start their walk-in, or open their Client 360° with the whole journey. CRM V2 reads the same customer database as the rest of CRM."
        title="CRM V2"
      />
      <section aria-labelledby="crm-v2-start" className="rounded-xl border border-task-border bg-task-muted p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-task-text" id="crm-v2-start">A customer at the counter?</h2>
        <p className="mt-1 max-w-2xl text-sm text-task-text-muted">
          Search their number first. If they are already known you see who they are, where they came from and their last visit; if not, the walk-in form creates them. Nobody is registered twice.
        </p>
        <Button className="mt-4" onClick={() => setAdding(true)} type="button"><Plus aria-hidden className="h-4 w-4" />Add client entry</Button>
      </section>
      {sections.length ? (
        <section aria-labelledby="crm-v2-more" className="mt-6">
          <h2 className="text-base font-semibold text-task-text" id="crm-v2-more">Other CRM work</h2>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sections.map((item) => (
              <li key={item.id}>
                <AppLink className="flex min-h-12 items-center gap-3 rounded-xl border border-task-border bg-task-bg px-4 py-3 no-underline hover:border-gold/40" href={item.href} navigate={navigate}>
                  <item.Icon aria-hidden className="h-4 w-4 text-task-text-muted" />
                  <span className="flex-1">{item.label}</span>
                  <ArrowRight aria-hidden className="h-4 w-4 text-task-text-muted" />
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {adding ? <AddClientEntry navigate={navigate} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
