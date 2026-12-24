import { useEffect, useRef, useState } from "react";
import { Camera, ExternalLink, Link2, Minus, Plus, X } from "@/components/icons";
import { itemState, missingText, type Activity, type Campaign, type Item, type Proof, type Result } from "@jewelos/core/marketing";
import { marketingFileUrl, moveItem, proofFileProblem, recordWork, removeMarketing, removeProof, saveMarketing } from "@jewelos/data/marketing/api";
import { Button, Notice } from "@/components/ui";
import { Drawer, Panel } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { Ask, DateInput, FormDrawer, Mini, NumberInput, PersonPick, Pick, StatePill, Text, Two, day, longDay, num, rupees, say, toNumber, useMarket, useRun, type Question } from "./kit";

const web = (text: string) => /^https?:\/\//.test(text) ? text : `https://${text}`;

/** "35 of 40 expected": the visitors that were promised, beside those that came. */
export const visitorsOf = (item: Item, results: readonly Result[]): string | null => item.visitors_expected ? `${num(results.filter((row) => row.activity_id === item.id).reduce((sum, row) => sum + row.visitors, 0))} of ${num(item.visitors_expected)} expected` : null;

/**
 * One promised thing and one form for it: how much came, the proof and the result are saved together, and the same
 * button confirms the delivery once everything is there.
 */
export function ItemDrawer({ campaign, activity, item, onClose }: { campaign: Campaign; activity: Activity; item: Item; onClose: () => void }) {
  const { agency, person, store, start, tenantId } = useMarket();
  const { busy, run } = useRun();
  const [came, setCame] = useState<Readonly<Record<string, string>>>({});
  const [note, setNote] = useState("");
  const [on, setOn] = useState(start.today);
  const [files, setFiles] = useState<readonly File[]>([]);
  const [added, setAdded] = useState<readonly string[]>([]);
  const [link, setLink] = useState("");
  const [numbers, setNumbers] = useState<Readonly<Record<string, string>> | null>(null);
  const [sending, setSending] = useState("");
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const amount = (output: Item["outputs"][number]) => came[output.id] ?? String(output.done);
  const received = item.outputs.map((output) => ({ ...output, done: Number(amount(output)) || 0 }));
  const missing = missingText(received);
  // A link that is still in the box counts too: nobody has to press Add before the main button.
  const links = link.trim() ? [...added, link.trim()] : added;
  const open = !item.is_done && item.can_do && !campaign.closed;
  const proven = item.files.length + files.length + links.length > 0 || note.trim() !== "";
  const outcome = Object.fromEntries(Object.entries(numbers ?? {}).filter(([, value]) => value.trim()).map(([key, value]) => [key, Number(value)]));
  const touched = received.some((output, index) => output.done !== item.outputs[index]!.done) || files.length + links.length > 0 || note.trim() !== "" || Object.keys(outcome).length > 0;
  const holds = activity.steps.filter((step) => step.level === "must" && !step.done && !step.skipped && (step.stage === "plan" || step.stage === "ready"));
  const results = campaign.results.filter((row) => row.activity_id === item.id);
  const record = (finish: boolean, less: string | null = null) => recordWork(tenantId, item, { outputs: received.map(({ id, done }) => ({ id, done })), note: less ?? note, on, files, links, finish, short: less !== null, result: Object.keys(outcome).length ? outcome : null }, (at, total) => setSending(total > 1 ? `Sending ${at} of ${total}` : "Sending"));
  const save = (finish: boolean) => void run(() => record(finish), finish ? "Delivery confirmed" : "Progress saved").then((ok) => { setSending(""); if (ok) onClose(); });
  const act = (action: "reopen" | "solved", text: string) => void run(() => moveItem(item, action), text);
  // One main button that says what it will do: nothing is confirmed while something is missing.
  const confirms = !missing && (proven || !touched);
  const facts: readonly (readonly [string, string | null])[] = [["By when", item.first_due && item.due_on && item.first_due !== item.due_on ? `${longDay(item.due_on)} (first ${day(item.first_due)})` : longDay(item.due_on)], ["Person in charge", person(item.owner_id)], ["Agency", activity.agency_id ? agency(activity.agency_id) : null], ["Store", item.branch_id ? store(item.branch_id) : null], ["Place", item.place], ["Store visitors", visitorsOf(item, campaign.results)], ["Fee", item.fee ? rupees(item.fee) : null]];
  return (
    <Drawer description={`${activity.name} · ${campaign.name}`} footer={item.is_done ? item.can_edit && !campaign.closed ? <Button disabled={busy} onClick={() => act("reopen", "Open again")} variant="secondary">Open again</Button> : undefined : open ? <>
      {missing ? <Button className="mr-auto" disabled={busy} onClick={() => setAsk({ title: "Close with less than promised?", label: `Still missing: ${missing}. Why?`, confirm: "Close with less", danger: true, done: "Closed with less than promised", run: (text) => record(true, text), after: onClose })} variant="ghost">Close with less</Button> : null}
      {!item.outputs.length && confirms && touched ? <Button disabled={busy} onClick={() => save(false)} variant="secondary">Not finished yet, save</Button> : null}
      <Button disabled={busy || (confirms ? !proven : !touched)} onClick={() => save(confirms)}>{busy ? sending || "Saving…" : confirms ? "Confirm delivery" : "Save progress"}</Button></> : undefined} onClose={onClose} title={item.name} width="lg">
      <div className="space-y-5 pb-4">
        <div className="flex flex-wrap items-center gap-2"><StatePill state={itemState(item)} />{item.is_done ? <span className="text-sm">Done on {longDay(item.done_on)}</span> : null}{item.can_edit && open ? <span className="ml-auto"><Mini onClick={() => setEditing(true)}>Change details</Mini></span> : null}</div>
        {item.has_problem ? <Notice tone="danger"><p className="font-semibold">{item.problem}</p>{open ? <button className="mt-1 min-h-9 text-sm font-semibold underline" onClick={() => act("solved", "Problem solved")} type="button">The problem is solved</button> : null}</Notice> : null}
        {holds.length && !item.is_done ? <Notice>Not confirmed yet: {holds.map((step) => `${step.title} (${person(step.owner_id)})`).join(", ")}</Notice> : null}

        {item.outputs.length ? <Panel action={open && missing ? <Mini onClick={() => setCame(Object.fromEntries(received.map((output) => [output.id, String(Math.max(output.qty, output.done))])))}>All received</Mini> : null} title="What we need">
          <ul>{item.outputs.map((output) => { const value = amount(output); const set = (next: number) => setCame((old) => ({ ...old, [output.id]: String(Math.max(0, next)) })); return (
            <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-task-border py-2 last:border-b-0" key={output.id}>
              <span className="min-w-0 flex-1 basis-28 break-words text-sm"><span className="font-semibold">{num(output.qty)} {output.name}</span><span className="block text-[13px] text-task-text-muted">{num(output.done)} received so far</span></span>
              {open ? <span className="flex items-center gap-1"><Button aria-label={`One less ${output.name}`} className="size-11 p-0" onClick={() => set((Number(value) || 0) - 1)} variant="secondary"><Minus className="size-4" /></Button><input aria-label={`${output.name} received`} className="field w-20 text-center tabular-nums" inputMode="decimal" min={0} onChange={(event) => setCame((old) => ({ ...old, [output.id]: event.target.value }))} step="any" type="number" value={value} /><Button aria-label={`One more ${output.name}`} className="size-11 p-0" onClick={() => set((Number(value) || 0) + 1)} variant="secondary"><Plus className="size-4" /></Button></span> : null}
            </li>); })}</ul>
        </Panel> : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">{facts.filter(([, value]) => value).map(([title, value]) => <div className="min-w-0" key={title}><dt className="text-[13px] text-task-text-muted">{title}</dt><dd className="break-words font-medium">{value}</dd></div>)}</dl>
        {item.link ? <a className="inline-flex min-h-10 items-center gap-1.5 break-all text-sm font-semibold text-gold-secondary underline-offset-2 hover:underline" href={item.link} rel="noreferrer noopener" target="_blank"><ExternalLink aria-hidden className="size-4 shrink-0" />{item.link.replace(/^https?:\/\//, "")}</a> : null}
        {item.note ? <p className="whitespace-pre-line text-sm">{item.note}</p> : null}
        {item.done_note ? <p className="whitespace-pre-line text-sm">{item.done_note}</p> : null}

        <Proofs files={files} item={item} link={link} links={added} onFiles={setFiles} onLink={setLink} onLinks={setAdded} open={open} />
        {open ? <Two><Text label="Note, if any" onChange={setNote} value={note} /><DateInput label="Date" max={start.today} onChange={setOn} value={on} /></Two> : null}
        {open && !missing && !proven ? <p className="text-sm">Add a photo, a link or a note to confirm it.</p> : null}

        <Panel action={item.can_do && numbers === null ? <Mini onClick={() => setNumbers({})}><Plus className="size-4" />Add result</Mini> : null} title="Results">
          {results.length ? <ResultList onOpen={setResult} rows={results} /> : numbers === null ? <p className="py-1 text-sm text-task-text-muted">Not recorded yet.</p> : null}
          {numbers && open ? <div className="pt-2"><Two>{OUTCOMES.filter(([key]) => key !== "sales" || start.sees_money).map(([key, title]) => <NumberInput key={key} label={title} onChange={(value) => setNumbers((old) => ({ ...old, [key]: value }))} value={numbers[key] ?? ""} whole={key !== "sales"} />)}</Two></div> : null}
        </Panel>

        {open ? <div className="flex flex-wrap gap-1 border-t border-task-border pt-2">
          {item.has_problem ? null : <Mini danger onClick={() => setAsk({ title: "Report a problem", label: "What is the problem?", confirm: "Send", done: "The people in charge are told", run: (text) => moveItem(item, "problem", { note: text }) })}>Report a problem</Mini>}
          {item.can_edit ? <Mini danger onClick={() => setAsk({ title: "This will not happen?", label: "Why not?", confirm: "Cancel it", danger: true, done: "Cancelled", run: (text) => moveItem(item, "cancel", { note: text }), after: onClose })}>Will not happen</Mini> : null}
          {item.can_edit ? <Mini danger onClick={() => setAsk({ title: `Remove ${item.name}?`, text: "Use this when it was added by mistake.", confirm: "Remove", danger: true, done: "Removed", run: () => removeMarketing("item", item.id), after: onClose })}>Remove</Mini> : null}
        </div> : null}
      </div>
      {editing ? <ItemForm activity={activity} campaign={campaign} item={item} onClose={() => setEditing(false)} /> : null}
      {result || (numbers && !open) ? <ResultForm activityId={item.id} campaignId={campaign.id} onClose={() => { setResult(null); setNumbers(null); }} row={result} /> : null}
      {ask ? <Ask onClose={() => { setAsk(null); setSending(""); }} question={ask} /> : null}
    </Drawer>
  );
}

/** Photos, files and links that show the work. New ones are sent with the save, not before it. */
function Proofs({ item, open, files, links, link, onFiles, onLinks, onLink }: { item: Item; open: boolean; files: readonly File[]; links: readonly string[]; link: string; onLink: (link: string) => void; onFiles: (files: readonly File[]) => void; onLinks: (links: readonly string[]) => void }) {
  const { busy, run } = useRun();
  const input = useRef<HTMLInputElement>(null);
  const choose = (chosen: readonly File[]) => {
    const good = chosen.filter((file) => { const problem = proofFileProblem(file); if (problem) say.wrong(`${file.name}: ${problem}`); return !problem; });
    onFiles([...files, ...good]);
  };
  const drop = (label: string, onClick: () => void) => <button aria-label={`Remove ${label}`} className="grid size-9 shrink-0 place-items-center rounded-full" onClick={onClick} type="button"><X className="size-4" /></button>;
  return (
    <Panel title="Proof">
      {item.files.length ? <ul className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-3">{item.files.map((file) => <li className="relative min-w-0" key={file.id}><ProofView file={file} />{open && file.mine ? <button aria-label={`Remove ${file.title}`} className="absolute right-1 top-1 grid size-9 place-items-center rounded-full border border-task-border bg-task-bg" disabled={busy} onClick={() => void run(() => removeProof(file.id), "Removed")} type="button"><X className="size-4" /></button> : null}</li>)}</ul> : files.length + links.length ? null : <p className="py-1 text-sm text-task-text-muted">Nothing added yet.</p>}
      {files.length + links.length ? <ul className="mt-2 space-y-1.5">{files.map((file, index) => <li className="flex items-center gap-2 rounded-lg bg-tint-gold pl-3 text-[13px] font-semibold text-tint-gold-ink" key={`${file.name}${index}`}><span className="min-w-0 flex-1 truncate">{file.name}</span>{drop(file.name, () => onFiles(files.filter((_, at) => at !== index)))}</li>)}{links.map((text, index) => <li className="flex items-center gap-2 rounded-lg bg-tint-gold pl-3 text-[13px] font-semibold text-tint-gold-ink" key={text + index}><span className="min-w-0 flex-1 truncate">{text}</span>{drop(text, () => onLinks(links.filter((_, at) => at !== index)))}</li>)}</ul> : null}
      {open ? <div className="mt-2 flex flex-wrap items-center gap-2">
        <input accept=".jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.webm,.csv,.xlsx,.docx,.pptx" aria-label="Choose photos or files" className="hidden" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ""; if (chosen.length) choose(chosen); }} ref={input} type="file" />
        <Button onClick={() => input.current?.click()} variant="secondary"><Camera className="size-4" />Add photo or file</Button>
        <form className="relative min-w-0 flex-1 basis-56" onSubmit={(event) => { event.preventDefault(); if (link.trim()) { onLinks([...links, link.trim()]); onLink(""); } }}><Link2 aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Link" className="field w-full pl-9" inputMode="url" onChange={(event) => onLink(event.target.value)} placeholder="or paste a link" value={link} /></form>
      </div> : null}
    </Panel>
  );
}
function ProofView({ file }: { file: Proof }) {
  const [url, setUrl] = useState<string | null>(null);
  const image = file.mime?.startsWith("image/") ?? false;
  useEffect(() => {
    if (!image) return;
    let live = true;
    marketingFileUrl(file.id).then((next) => { if (live) setUrl(next); }).catch(() => { /* the name is shown; opening it says what is wrong */ });
    return () => { live = false; };
  }, [file.id, image]);
  const open = async () => { const tab = window.open("", "_blank"); try { const next = await marketingFileUrl(file.id); if (tab) { tab.opener = null; tab.location.href = next; } else window.location.href = next; } catch (cause) { tab?.close(); say.wrong(errorMessage(cause)); } };
  const box = "flex min-h-14 w-full items-center gap-2 overflow-hidden rounded-lg border border-task-border text-left text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold";
  if (file.kind === "link") return <a className={`${box} px-3 py-2`} href={web(file.url ?? "")} rel="noreferrer noopener" target="_blank"><ExternalLink aria-hidden className="size-4 shrink-0" /><span className="line-clamp-2 break-all">{file.title.replace(/^https?:\/\//, "")}</span></a>;
  return <button className={image && url ? `${box} aspect-square` : `${box} px-3 py-2`} onClick={() => void open()} type="button">{image && url ? <img alt={file.title} className="size-full object-cover" src={url} /> : <span className="line-clamp-2 break-all">{file.title}</span>}</button>;
}

// Adding and changing ---------------------------------------------------------------------------------------------------------------
type Line = Readonly<{ id: string | null; name: string; qty: string }>;
export function ItemForm({ campaign, activity, item, onClose }: { campaign: Campaign; activity: Activity; item?: Item; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const kind = start.kinds.find((row) => row.id === activity.kind_id);
  const word = (kind?.item_word ?? "Work").toLowerCase();
  const [name, setName] = useState(item?.name ?? "");
  const [branch, setBranch] = useState(item?.branch_id ?? null);
  const [place, setPlace] = useState(item?.place ?? "");
  const [link, setLink] = useState(item?.link ?? "");
  const [owner, setOwner] = useState(item?.owner_id ?? null);
  const [due, setDue] = useState(item?.due_on ?? activity.due_on ?? campaign.end);
  const [visitors, setVisitors] = useState(item?.visitors_expected ? String(item.visitors_expected) : "");
  const [fee, setFee] = useState(item?.fee ? String(item.fee) : "");
  const [note, setNote] = useState(item?.note ?? "");
  const [lines, setLines] = useState<readonly Line[]>(() => item ? item.outputs.map((output) => ({ id: output.id, name: output.name, qty: String(output.qty) })) : (kind?.outputs ?? []).map((text) => ({ id: null, name: text, qty: "" })));
  const set = (index: number, next: Partial<Line>) => setLines((old) => old.map((line, at) => at === index ? { ...line, ...next } : line));
  const names = item ? [] : name.split("\n").map((text) => text.trim()).filter(Boolean);
  const save = () => void run(() => saveMarketing("item", item ?? null, {
    ...(item ? { name } : { activity_id: activity.id, ...(names.length > 1 ? { names } : { name: names[0] ?? null }) }), branch_id: branch, place, link, owner_id: owner, due_on: due || null, note, visitors_expected: toNumber(visitors), ...(start.sees_money ? { fee: toNumber(fee) } : {}),
    outputs: lines.filter((line) => line.name.trim()).map((line) => ({ ...(line.id ? { id: line.id } : {}), name: line.name, qty: toNumber(line.qty) ?? 0 })),
  }), item ? "Saved" : names.length > 1 ? `${names.length} added` : "Added").then((ok) => { if (ok) onClose(); });
  return (
    <FormDrawer busy={busy} onClose={onClose} onSave={save} save={item ? "Save" : names.length > 1 ? `Add ${names.length}` : "Add"} title={item ? `Change ${item.name}` : `Add ${word}`}>
      {item ? <Text label="Name" onChange={setName} required value={name} /> : <Text label={`Name of the ${word} (several: one on each line)`} long onChange={setName} required value={name} />}
      <fieldset>
        <legend className="label">What will we get, and how many?</legend>
        <ul className="space-y-2">{lines.map((line, index) => <li className="flex items-center gap-2" key={index}><input aria-label="What" className="field min-w-0 flex-1" onChange={(event) => set(index, { name: event.target.value })} placeholder="For example: Reels" value={line.name} /><input aria-label={`How many ${line.name}`} className="field w-24 text-center" inputMode="decimal" min={0} onChange={(event) => set(index, { qty: event.target.value })} placeholder="0" step="any" type="number" value={line.qty} /><Button aria-label={`Remove ${line.name || "this line"}`} className="size-11 p-0" onClick={() => setLines((old) => old.filter((_, at) => at !== index))} type="button" variant="ghost"><X className="size-4" /></Button></li>)}</ul>
        <Mini onClick={() => setLines((old) => [...old, { id: null, name: "", qty: "" }])}><Plus className="size-4" />Add a line</Mini>
      </fieldset>
      <Two><DateInput label="Finish by" onChange={setDue} required value={due} /><PersonPick empty={item ? "Nobody yet" : "Same as the activity"} onChange={setOwner} value={owner} /></Two>
      <Two><Pick empty="Not for one store" label="Store" onChange={setBranch} options={start.branches} value={branch} />{kind?.asks_place || item?.place ? <Text label="Place or address" onChange={setPlace} value={place} /> : null}{kind?.asks_visitors || item?.visitors_expected ? <NumberInput label="Visitors expected" onChange={setVisitors} value={visitors} whole /> : null}{start.sees_money ? <NumberInput label="Fee (₹)" onChange={setFee} value={fee} /> : null}</Two>
      {activity.side === "online" || item?.link ? <Text label="Profile or page link" onChange={setLink} placeholder="instagram.com/…" value={link} /> : null}
      <Text label="Note" long onChange={setNote} value={note} />
    </FormDrawer>
  );
}

export const OUTCOMES = [["views", "People who saw it"], ["enquiries", "Enquiries"], ["visitors", "Store visitors"], ["customers", "Customers who bought"], ["sales", "Sales (₹)"]] as const;
export function ResultList({ rows, onOpen }: { rows: readonly Result[]; onOpen: (row: Result) => void }) {
  return <ul>{rows.map((row) => { const text = OUTCOMES.filter(([key]) => row.recorded.includes(key)).map(([key, title]) => `${title.replace(" (₹)", "")} ${key === "sales" ? rupees(row.sales) : num(row[key])}`).join(" · "); return <li className="flex items-center gap-2 border-b border-task-border py-2 text-sm last:border-b-0" key={row.id}><span className="min-w-0 flex-1"><span className="font-medium">{text}</span><span className="block text-[13px] text-task-text-muted">{longDay(row.on)}{row.note ? ` · ${row.note}` : ""}</span></span>{row.can_edit ? <span data-screen><Mini onClick={() => onOpen(row)}>Change</Mini></span> : null}</li>; })}</ul>;
}
export function ResultForm({ campaignId, activityId, row, onClose }: { campaignId: string; activityId: string | null; row: Result | null; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [on, setOn] = useState(row?.on ?? start.today);
  const [note, setNote] = useState(row?.note ?? "");
  const [values, setValues] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(OUTCOMES.map(([key]) => [key, row?.recorded.includes(key) ? String(row[key]) : ""])));
  const shown = OUTCOMES.filter(([key]) => key !== "sales" || start.sees_money || !row);
  const save = () => void run(() => saveMarketing("result", row, { ...(row ? {} : { campaign_id: campaignId, activity_id: activityId }), on, note, ...Object.fromEntries(shown.map(([key]) => [key, toNumber(values[key] ?? "")])) }), "Saved").then((ok) => { if (ok) onClose(); });
  return (
    <FormDrawer busy={busy} left={row ? <Mini danger onClick={() => void run(() => removeMarketing("result", row.id), "Removed").then((ok) => { if (ok) onClose(); })}>Remove</Mini> : null} onClose={onClose} onSave={save} title={row ? "Change result" : "Add result"}>
      <Two>{shown.map(([key, title]) => <NumberInput key={key} label={title} onChange={(value) => setValues((old) => ({ ...old, [key]: value }))} value={values[key] ?? ""} whole={key !== "sales"} />)}<DateInput label="Date" max={start.today} onChange={setOn} required value={on} /></Two>
      <Text label="Note" long onChange={setNote} value={note} />
    </FormDrawer>
  );
}
