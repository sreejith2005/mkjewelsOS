import { activityBrief, clientBrief, clientBriefReads, type ClientBriefRow } from "@jewelos/core/activityBrief";
import type { ClientPersona } from "@jewelos/core/clientPersona";
import { loadCrmClientPersona, loadCrmV2Timeline } from "@jewelos/data/customers/crmV2";
import { useServerRead } from "@/features/crm/CrmShared";
import { readCrmV2Activity } from "./CrmV2ActivityDetail";

type Brief = Readonly<{ rows: readonly ClientBriefRow[]; unread: number }>;

/** The newest contacts and the form answers of a few of them. An entry that cannot be opened still counts with what the Timeline gives. */
async function readClientBrief(clientCode: string): Promise<Brief> {
  const { entries } = await loadCrmV2Timeline(clientCode, { order: "newest" }, 0);
  const details = new Map<string, Awaited<ReturnType<typeof readCrmV2Activity>>>();
  let unread = 0;
  await Promise.all(clientBriefReads(entries).map((entry) => readCrmV2Activity(clientCode, entry.interaction_code)
    .then((record) => { details.set(entry.interaction_code, record); }, () => { unread += 1; })));
  const rows = clientBrief(entries.map((entry) => {
    const record = details.get(entry.interaction_code);
    return {
      code: entry.interaction_code, at: entry.occurred_at, date_given: entry.date_given, visit: entry.kind === "visit", purchase: entry.kind === "purchase" || entry.purpose === "purchase",
      rows: record ? activityBrief(record.activity, record.answers) : activityBrief(entry),
    };
  }));
  return { rows, unread };
}

/** What the contacts say about the client: the newest value of each fact, and the habits behind them. The page never waits for it. */
export type PersonaRead = Readonly<{ data: ClientPersona | null; error: string | null; loading: boolean; reload: () => void }>;
export type ClientFactsRead = Readonly<{ personaRead: PersonaRead; brief: readonly ClientBriefRow[]; persona: ClientPersona | null; ready: boolean; error: string | null; unread: number; reload: () => void }>;
export function useClientFacts(clientCode: string, contacts: number, round: number): ClientFactsRead {
  const persona = useServerRead(() => loadCrmClientPersona(clientCode), [clientCode, round]);
  const brief = useServerRead(() => contacts ? readClientBrief(clientCode) : Promise.resolve<Brief>({ rows: [], unread: 0 }), [clientCode, contacts, round]);
  return {
    brief: brief.data?.rows ?? [], persona: persona.data ?? null, personaRead: persona, unread: brief.data?.unread ?? 0,
    ready: (brief.data !== null || brief.error !== null) && (!persona.loading || persona.data !== null),
    error: brief.error ?? persona.error, reload: () => { brief.reload(); persona.reload(); },
  };
}
