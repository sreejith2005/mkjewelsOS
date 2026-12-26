import { Plus, Trash2 } from "@/components/icons";
import type { FmsStageDefinition, FmsStatusMove, FmsUploadSchema } from "@jewelos/core";
import { Button } from "@/components/ui";

const HUMAN = ["task", "form", "approval"];

/** What a status in the uploaded file does to work already running (0632). */
export function FmsStatusMovesEditor({ schema, stages, onChange }: { schema: FmsUploadSchema; stages: readonly FmsStageDefinition[]; onChange: (schema: FmsUploadSchema) => void }) {
  const moves = schema.statusMoves ?? [];
  const work = stages.filter((stage) => HUMAN.includes(stage.type));
  const targets = stages.filter((stage) => HUMAN.includes(stage.type) || stage.type === "end");
  const setMoves = (next: readonly FmsStatusMove[]) => onChange({ ...schema, statusMoves: next });
  const patch = (id: string, update: Partial<FmsStatusMove>) => setMoves(moves.map((move) => move.id === id ? { ...move, ...update } : move));
  return <section className="space-y-3 rounded-2xl border border-gold/20 p-3 sm:p-4">
    <h4 className="font-semibold text-white">Status rules</h4>
    <label className="block"><span className="label">Status column</span><select className="field" onChange={(event) => {
      const { statusField: _field, statusMoves: _moves, ...rest } = schema;
      onChange(event.target.value ? { ...schema, statusField: event.target.value, statusMoves: moves.length ? moves : [{ id: crypto.randomUUID(), values: [], from: [] }] } : rest);
    }} value={schema.statusField ?? ""}><option value="">Uploads do not move work</option>{schema.fields.filter((field) => field.visible && ["text", "identifier"].includes(field.type)).map((field) => <option key={field.id} value={field.id}>{field.label || "Untitled header"}</option>)}</select></label>
    {schema.statusField ? <>
      <ol className="space-y-3">{moves.map((move, index) => <li className="space-y-2 rounded-xl border border-gold/15 p-3" key={move.id}>
        <div className="grid gap-2 sm:grid-cols-2">
          <label><span className="label">When the status is (one per line)</span><textarea className="field" defaultValue={move.values.join("\n")} onBlur={(event) => patch(move.id, { values: event.target.value.split("\n").map((value) => value.trim()).filter(Boolean) })} rows={Math.max(1, move.values.length)} /></label>
          <label><span className="label">Move to</span><select className="field" onChange={(event) => { const { to: _to, ...rest } = move; setMoves(moves.map((item) => item.id === move.id ? event.target.value ? { ...rest, to: event.target.value } : rest : item)); }} value={move.to ?? ""}><option value="">Stay at the step</option>{targets.map((stage) => <option key={stage.key} value={stage.key}>{stage.type === "end" ? `${stage.name} (close the workflow)` : stage.name}</option>)}</select></label>
        </div>
        <fieldset><legend className="label">And the open step is</legend><div className="grid sm:grid-cols-2">{work.map((stage) => <label className="flex min-h-11 items-center gap-2 text-sm" key={stage.key}><input checked={move.from.includes(stage.key)} onChange={(event) => patch(move.id, { from: event.target.checked ? [...move.from, stage.key] : move.from.filter((key) => key !== stage.key) })} type="checkbox" />{stage.name}</label>)}</div></fieldset>
        <Button aria-label={`Remove status rule ${index + 1}`} onClick={() => setMoves(moves.filter((item) => item.id !== move.id))} variant="ghost"><Trash2 className="size-4" />Remove</Button>
      </li>)}</ol>
      <Button disabled={moves.length >= 30} onClick={() => setMoves([...moves, { id: crypto.randomUUID(), values: [], from: [] }])} variant="secondary"><Plus className="size-4" />Add status rule</Button>
    </> : null}
  </section>;
}
