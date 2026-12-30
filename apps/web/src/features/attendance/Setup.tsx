import { useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { LocateFixed, MapPin, Plus, ShieldCheck, Trash2, UserPlus } from "@/components/icons";
import type { FaceMode } from "@jewelos/core/attendance";
import {
  enrolAttendanceBranch, loadAttendancePeople, removeAttendanceApprover, saveAttendanceApprover, saveAttendanceStart, loadAttendanceSetup, removeAttendanceHoliday, removeAttendanceLocation, saveAttendanceHoliday,
  ATTENDANCE_PUNCHED, loadAttendanceFaceState, loadCheckInRule, removeCheckInSkip, saveCheckInSkip, saveCoordinatorRule, saveAttendanceFaceMode, saveAttendanceLock, saveAttendanceLocation, saveAttendancePerson, saveAttendanceSettings, setAttendanceDay, type AttendancePerson, type AttendanceSettings, type AttendanceSetup,
} from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { Drawer, EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { dayLabel, indiaToday, Segmented, useAttendanceLoad } from "./parts";
import { pushPage } from "@/lib/backStack";
import { StreetMap } from "./StreetMap";
import { Shifts } from "./Shifts";
import { shiftText } from "./shift";

type Part = "people" | "shifts" | "approvers" | "locations" | "holidays" | "rules";

export function Setup({ payroll }: Readonly<{ payroll: boolean }>) {
  const [part, setPart] = useState<Part>("people");
  const state = useAttendanceLoad(() => loadAttendanceSetup(), "setup");
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={5} />;
  const setup = state.data;
  return (
    <div className="space-y-3">
      <Segmented historyKey="attendance-setup" label="Setup" onChange={setPart} options={[{ id: "people", label: "People" }, { id: "shifts", label: "Shifts" }, { id: "approvers", label: "Approvers" }, { id: "locations", label: "Locations" }, { id: "holidays", label: "Holidays" }, { id: "rules", label: "Rules" }]} value={part} />
      {part === "people" ? <People payroll={payroll} setup={setup} />
        : part === "shifts" ? <Shifts settings={setup.settings} />
        : part === "approvers" ? <Approvers onChanged={() => void state.reload()} setup={setup} />
        : part === "locations" ? <Locations onChanged={() => void state.reload()} setup={setup} />
        : part === "holidays" ? <Holidays onChanged={() => void state.reload()} setup={setup} />
        : <><FaceRule /><CheckInRuleCard />{setup.coordinators ? <CoordinatorRuleCard onChanged={() => void state.reload()} rule={setup.coordinators} /> : null}<Rules onSaved={() => void state.reload()} settings={setup.settings} startedOn={setup.started_on} /></>}
    </div>
  );
}

function Switch({ label, hint, checked, onChange }: Readonly<{ label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }>) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-task-border px-3 py-2.5">
      <input checked={checked} className="mt-1 size-4 accent-current" onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span className="text-sm"><span className="block font-medium text-task-text">{label}</span>{hint ? <span className="block text-xs text-task-text-muted">{hint}</span> : null}</span>
    </label>
  );
}

// ------------------------------------------------------------------ People
function People({ setup, payroll }: Readonly<{ setup: AttendanceSetup; payroll: boolean }>) {
  const [branch, setBranch] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<AttendancePerson | null>(null);
  const state = useAttendanceLoad(() => loadAttendancePeople(branch || null), branch);
  const people = (state.data ?? []).filter((person) => !query.trim() || `${person.name} ${person.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const locationName = new Map(setup.locations.map((location) => [location.id, location.name]));
  const enrol = () => {
    if (!branch) return;
    enrolAttendanceBranch(branch).then((count) => { toast.success(count ? `${count} people added` : "Everyone here was already set up"); void state.reload(); }).catch((cause: unknown) => toast.error(errorMessage(cause)));
  };
  return (
    <SectionCard action={branch ? <Button onClick={enrol} variant="secondary"><UserPlus className="size-4" />Add everyone in this store</Button> : null} title="People">
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Store" className="field w-auto min-w-40" onChange={(event) => setBranch(event.target.value)} value={branch}><option value="">All stores</option>{setup.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <input aria-label="Find a person" className="field w-56" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" value={query} />
      </div>
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : !people.length ? <EmptyState title="Nobody here" /> : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[44rem] text-sm">
            <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
              {["Person", "Checks in at", "Must check in", "Shift", "Week off"].map((head) => <th className="px-4 py-2 font-semibold sm:px-5" key={head} scope="col">{head}</th>)}
            </tr></thead>
            <tbody>
              {people.map((person) => (
                <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={person.id} onClick={() => setOpen(person)}>
                  <td className="px-4 py-2 font-medium text-task-text sm:px-5"><span className="flex items-center gap-3"><PersonAvatar id={person.id} name={person.name} size={34} /><span>{person.name}<span className="block text-xs font-normal text-task-text-muted">{person.branch}</span></span></span></td>
                  <td className="px-4 py-2 text-task-text-muted sm:px-5">
                    {person.check_mode === "anywhere" ? "Anywhere" : person.places ? person.places.join(", ") || <span className="text-tint-amber-ink">No location for {person.branch ?? "their store"} yet</span> : [...person.branch_ids.map((id) => setup.branches.find((item) => item.id === id)?.name), ...person.location_ids.map((id) => locationName.get(id))].filter(Boolean).join(", ") || "Their store's locations"}
                    {person.allow_outside && person.check_mode !== "anywhere" ? " · visits allowed" : ""}
                  </td>
                  <td className="px-4 py-2 sm:px-5">{person.skipped ? "No" : person.set_up ? person.must_check_in ? "Yes" : "No" : person.expected === undefined ? <span className="text-task-text-muted">Not set up</span> : person.expected ? "Yes" : <span className="text-task-text-muted">While Check in first is on</span>}</td>
                  <td className="px-4 py-2 text-task-text-muted sm:px-5">{person.shift ? person.shift.name : person.shift_start || person.shift_end ? "Own times" : "—"}</td>
                  <td className="px-4 py-2 capitalize text-task-text-muted sm:px-5">{person.week_off.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open ? <PersonDrawer onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void state.reload(); }} payroll={payroll} person={open} setup={setup} /> : null}
    </SectionCard>
  );
}

function PersonDrawer({ person, setup, payroll, onClose, onSaved }: Readonly<{ person: AttendancePerson; setup: AttendanceSetup; payroll: boolean; onClose: () => void; onSaved: () => void }>) {
  const [anywhere, setAnywhere] = useState(person.check_mode === "anywhere");
  const [visits, setVisits] = useState(person.allow_outside);
  const [must, setMust] = useState(person.set_up ? person.must_check_in : true);
  const [shiftStart, setShiftStart] = useState(person.shift_start ?? "");
  const [shiftEnd, setShiftEnd] = useState(person.shift_end ?? "");
  // Without own settings the person checks in at the branch set in Users, so that one shows as chosen.
  const [locations, setLocations] = useState<readonly string[]>(person.location_ids);
  const [stores, setStores] = useState<readonly string[]>(person.branch_ids.length || person.location_ids.length || !person.branch_id ? person.branch_ids : [person.branch_id]);
  const throughStore = (location: AttendanceSetup["locations"][number]) => location.branch_id !== null && stores.includes(location.branch_id);
  const pickLocation = (location: AttendanceSetup["locations"][number], on: boolean) => {
    if (on) { setLocations([...locations, location.id]); return; }
    // Taking away one location of a chosen store keeps the store's other locations.
    if (throughStore(location)) { setStores(stores.filter((id) => id !== location.branch_id)); setLocations([...new Set([...locations, ...setup.locations.filter((item) => item.branch_id === location.branch_id).map((item) => item.id)])].filter((id) => id !== location.id)); return; }
    setLocations(locations.filter((id) => id !== location.id));
  };
  const [moveDay, setMoveDay] = useState(indiaToday());
  const [moveKind, setMoveKind] = useState<"working_day" | "week_off" | "">("working_day");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const save = () => {
    setBusy(true); setFailure(null);
    // Locations of a chosen store come with the store. Only the own branch chosen: nothing is fixed, so a change of branch in Users still moves the person.
    const extra = locations.filter((id) => { const location = setup.locations.find((item) => item.id === id); return !location || !throughStore(location); });
    const followsUsers = !extra.length && stores.length === 1 && stores[0] === person.branch_id;
    saveAttendancePerson(person.id, {
      check_mode: anywhere ? "anywhere" : "assigned", allow_outside: visits, must_check_in: must, shift_start: shiftStart || null, shift_end: shiftEnd || null, location_ids: extra, branch_ids: followsUsers ? [] : stores,
    }).then(() => { toast.success("Saved"); onSaved(); }).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
  };
  const moveWeekOff = () => {
    setAttendanceDay(person.id, moveDay, moveKind || null).then(() => toast.success(moveKind ? `${dayLabel(moveDay)} is now a ${moveKind === "week_off" ? "week off" : "working day"} for ${person.name}` : "Back to the usual week off"))
      .catch((cause: unknown) => toast.error(errorMessage(cause)));
  };
  return (
    <Drawer footer={<div className="flex justify-end gap-2"><Button onClick={onClose} variant="ghost">Cancel</Button><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button></div>} onClose={onClose} title={person.name} width="lg">
      <div className="space-y-4">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-task-text">Where they check in</h3>
          <Switch checked={anywhere} hint="For people who go out all day, like an office boy. Every check-in is accepted and the place is recorded." label="Anywhere" onChange={setAnywhere} />
          {!anywhere ? (
            <>
              <div className="rounded-xl border border-task-border p-3">
                <p className="mb-2 text-xs text-task-text-muted">Works at these stores (every location of each store). None ticked: their own store{person.branch ? ` (${person.branch})` : ""}.</p>
                <div className="flex flex-wrap gap-1.5">
                  {setup.branches.map((item) => {
                    const on = stores.includes(item.id);
                    return <button aria-pressed={on} className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${on ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:text-task-text"}`} key={item.id} onClick={() => setStores(on ? stores.filter((id) => id !== item.id) : [...stores, item.id])} type="button">{item.name}</button>;
                  })}
                </div>
              </div>
              <div className="rounded-xl border border-task-border p-3">
                <p className="mb-2 text-xs text-task-text-muted">Or single locations (as well as the stores above).</p>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {setup.locations.map((location) => (
                    <label className="flex items-center gap-2 text-sm text-task-text" key={location.id}>
                      <input checked={throughStore(location) || locations.includes(location.id)} className="size-4 accent-gold" onChange={(event) => pickLocation(location, event.target.checked)} type="checkbox" />
                      {location.name}{location.branch ? <span className="text-xs text-task-text-muted">· {location.branch}</span> : null}
                    </label>
                  ))}
                  {!setup.locations.length ? <p className="text-sm text-task-text-muted">No locations yet. Add them under Locations.</p> : null}
                </div>
              </div>
              <Switch checked={visits} hint="They can also check in at another store or outside, writing where and why. It shows as a visit." label="Allow visits away from their locations" onChange={setVisits} />
            </>
          ) : null}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-task-text">Day</h3>
          <Switch checked={must} hint="Counted as absent when they do not check in, and (when switched on in Rules) marked absent so their tasks go to their buddy." label="Must check in" onChange={setMust} />
          {person.shift ? <p className="rounded-xl border border-task-border px-3 py-2.5 text-sm text-task-text"><b className="font-semibold">{person.shift.name}</b>: {shiftText(person.shift)}</p> : <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="label">Own shift start</span><input className="field" onChange={(event) => setShiftStart(event.target.value)} type="time" value={shiftStart} /></label>
            <label className="block"><span className="label">Own shift end</span><input className="field" onChange={(event) => setShiftEnd(event.target.value)} type="time" value={shiftEnd} /></label>
          </div>}
          <p className="text-xs text-task-text-muted">{person.shift ? "" : "Empty: the company shift. "}Usual week off: <span className="capitalize">{person.week_off.join(", ") || "none"}</span> (set by the Super Admin in Users).</p>
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-task-border p-3">
            <label className="block"><span className="label">Change one day</span><input className="field" onChange={(event) => setMoveDay(event.target.value)} type="date" value={moveDay} /></label>
            <label className="block"><span className="label">Make it</span>
              <select className="field" onChange={(event) => setMoveKind(event.target.value as "working_day" | "week_off" | "")} value={moveKind}>
                <option value="working_day">Working day (comes on week off)</option><option value="week_off">Week off</option><option value="">As usual</option>
              </select>
            </label>
            <Button onClick={moveWeekOff} variant="secondary">Set</Button>
          </div>
        </section>
        {payroll ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-task-text">Pay</h3>
            <Button onClick={() => { pushPage("/attendance?tab=salary&view=pay"); window.dispatchEvent(new PopStateEvent("popstate")); }} variant="secondary">Monthly salary</Button>
          </section>
        ) : null}
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
      </div>
    </Drawer>
  );
}

// ------------------------------------------------------------------ Locations
type LocationDraft = Readonly<{ id: string | null; name: string; branch_id: string; latitude: string; longitude: string; radius_m: string }>;

function Locations({ setup, onChanged }: Readonly<{ setup: AttendanceSetup; onChanged: () => void }>) {
  const [draft, setDraft] = useState<LocationDraft | null>(null);
  const blank: LocationDraft = { id: null, name: "", branch_id: "", latitude: "", longitude: "", radius_m: String(setup.settings.default_radius_m) };
  const missing = setup.branches.filter((branch) => !setup.locations.some((location) => location.branch_id === branch.id));
  return (
    <SectionCard action={<Button onClick={() => setDraft(blank)}><Plus className="size-4" />Add location</Button>} title="Check-in locations">
      {!setup.locations.length ? <EmptyState title="No locations yet">Add each store or office where people check in.</EmptyState> : (
        <ul className="grid gap-2 md:grid-cols-2">
          {setup.locations.map((location) => (
            <li className="flex items-start gap-3 rounded-xl border border-task-border p-3" key={location.id}>
              <MapPin aria-hidden className="mt-0.5 size-4 text-gold-secondary" />
              <button className="min-w-0 flex-1 text-left" onClick={() => setDraft({ id: location.id, name: location.name, branch_id: location.branch_id ?? "", latitude: String(location.latitude), longitude: String(location.longitude), radius_m: String(location.radius_m) })} type="button">
                <span className="block font-semibold text-task-text">{location.name}</span>
                <span className="block text-xs text-task-text-muted">{location.branch ?? "No store"} · {location.radius_m} m · {location.people} {location.people === 1 ? "person checks" : "people check"} in here</span>
              </button>
              <Button aria-label={`Remove ${location.name}`} className="min-h-8 px-2" onClick={() => { if (window.confirm(`Remove ${location.name}? People can no longer check in there.`)) removeAttendanceLocation(location.id).then(onChanged).catch((cause: unknown) => toast.error(errorMessage(cause))); }} variant="ghost"><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
      {missing.length ? <div className="mt-4"><h3 className="text-sm font-semibold text-task-text">Stores without a location</h3>
        <div className="mt-2 flex flex-wrap gap-2">{missing.map((branch) => <Button key={branch.id} onClick={() => setDraft({ ...blank, name: branch.name, branch_id: branch.id })} variant="secondary"><Plus className="size-4" />{branch.name}</Button>)}</div></div> : null}
      {draft ? <LocationDialog branches={setup.branches} draft={draft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); onChanged(); }} /> : null}
    </SectionCard>
  );
}

function LocationDialog({ draft, branches, onClose, onSaved }: Readonly<{ draft: LocationDraft; branches: AttendanceSetup["branches"]; onClose: () => void; onSaved: () => void }>) {
  const [value, setValue] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (patch: Partial<LocationDraft>) => setValue((current) => ({ ...current, ...patch }));
  const spot = value.latitude.trim() && value.longitude.trim() && Math.abs(Number(value.latitude)) <= 85 && Math.abs(Number(value.longitude)) <= 180
    ? { latitude: Number(value.latitude), longitude: Number(value.longitude), radius_m: Math.max(Number(value.radius_m) || 0, 1) } : null;
  const here = () => navigator.geolocation?.getCurrentPosition(
    (position) => set({ latitude: position.coords.latitude.toFixed(6), longitude: position.coords.longitude.toFixed(6) }),
    () => setFailure("Could not read your location. Allow location and try again."), { enableHighAccuracy: true, timeout: 20000 });
  return (
    <Modal onClose={onClose} title={value.id ? "Change location" : "Add location"} tone="light">
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setFailure(null);
        saveAttendanceLocation({ id: value.id, name: value.name, branch_id: value.branch_id || null, latitude: Number(value.latitude), longitude: Number(value.longitude), radius_m: Number(value.radius_m) })
          .then(onSaved).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
      }}>
        <label className="block"><span className="label">Name</span><input className="field" maxLength={80} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Bandra store" required value={value.name} /></label>
        <label className="block"><span className="label">Store</span><select className="field" onChange={(event) => set({ branch_id: event.target.value })} value={value.branch_id}><option value="">None</option>{branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">Latitude</span><input className="field" inputMode="decimal" onChange={(event) => set({ latitude: event.target.value })} required value={value.latitude} /></label>
          <label className="block"><span className="label">Longitude</span><input className="field" inputMode="decimal" onChange={(event) => set({ longitude: event.target.value })} required value={value.longitude} /></label>
        </div>
        {spot ? <StreetMap className="h-56 rounded-xl" inside person={null} place={spot} /> : null}
        <Button onClick={here} type="button" variant="secondary"><LocateFixed className="size-4" />Use my current location</Button>
        <label className="block"><span className="label">Radius (metres)</span><input className="field" max={5000} min={25} onChange={(event) => set({ radius_m: event.target.value })} required type="number" value={value.radius_m} /></label>
        <p className="text-xs text-task-text-muted">Stand at the entrance and press "Use my current location", or paste the position from Google Maps. 100–200 m suits most stores.</p>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy} type="submit">Save</Button></div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ Holidays
function Holidays({ setup, onChanged }: Readonly<{ setup: AttendanceSetup; onChanged: () => void }>) {
  const [day, setDay] = useState(indiaToday());
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  return (
    <SectionCard title="Holidays">
      <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        saveAttendanceHoliday(day, name, branch || null).then(() => { setName(""); onChanged(); }).catch((cause: unknown) => toast.error(errorMessage(cause)));
      }}>
        <label className="block"><span className="label">Date</span><input className="field" onChange={(event) => setDay(event.target.value)} required type="date" value={day} /></label>
        <label className="block min-w-48 flex-1"><span className="label">Name</span><input className="field" maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="e.g. Diwali" required value={name} /></label>
        <label className="block"><span className="label">For</span><select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}><option value="">All stores</option>{setup.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <Button type="submit"><Plus className="size-4" />Add</Button>
      </form>
      {!setup.holidays.length ? <EmptyState title="No holidays yet" /> : (
        <ul className="divide-y divide-task-border rounded-xl border border-task-border">
          {setup.holidays.map((holiday) => (
            <li className="flex items-center gap-3 px-3 py-2 text-sm" key={holiday.id}>
              <span className="w-36 shrink-0 text-task-text-muted">{dayLabel(holiday.day)}</span>
              <span className="flex-1 font-medium text-task-text">{holiday.name}</span>
              <span className="text-xs text-task-text-muted">{holiday.branch ?? "All stores"}</span>
              <Button aria-label={`Remove ${holiday.name}`} className="min-h-8 px-2" onClick={() => removeAttendanceHoliday(holiday.id).then(onChanged).catch((cause: unknown) => toast.error(errorMessage(cause)))} variant="ghost"><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// ------------------------------------------------------------------ Face check
const FACE_CHOICES: readonly Readonly<{ id: FaceMode; label: string; hint: string }>[] = [
  { id: "off", label: "Off", hint: "People check in with their location only." },
  { id: "record", label: "Selfie, and flag", hint: "Everyone takes a selfie. A face that does not match is accepted and shown under Audit." },
  { id: "require", label: "Selfie must match", hint: "A face that does not match cannot check in or out." },
];
function FaceRule() {
  const state = useAttendanceLoad(() => loadAttendanceFaceState(), "face-rule");
  const [busy, setBusy] = useState(false);
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={2} />;
  const mode = state.data.mode;
  const choose = async (next: FaceMode) => {
    if (next === mode || busy) return;
    setBusy(true);
    try { await saveAttendanceFaceMode(next); toast.success("Face check saved"); await state.reload(); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <SectionCard title="Face check">
    <fieldset className="grid gap-2 lg:grid-cols-3" disabled={busy}><legend className="sr-only">Face check at check-in and check-out</legend>
      {FACE_CHOICES.map((choice) => <label className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 ${mode === choice.id ? "border-gold bg-tint-gold/50" : "border-task-border"}`} key={choice.id}>
        <input checked={mode === choice.id} className="mt-1 size-4 accent-gold" name="face-check" onChange={() => void choose(choice.id)} type="radio" />
        <span className="text-sm"><span className="block font-medium text-task-text">{choice.label}</span><span className="block text-xs text-task-text-muted">{choice.hint}</span></span>
      </label>)}
    </fieldset>
    <p className="mt-3 text-xs text-task-text-muted">Each person registers their face at their next check-in; approve them under Team. Selfies are deleted after 30 days.</p>
  </SectionCard>;
}

// ------------------------------------------------------------------ Rules with a switch of their own
function RuleSwitch({ busy, label, on, onPress }: Readonly<{ busy: boolean; label: string; on: boolean; onPress: () => void }>) {
  return (
    <button aria-checked={on} aria-label={label} className="grid h-11 w-14 shrink-0 place-items-center rounded-full disabled:opacity-60" disabled={busy} onClick={onPress} role="switch" type="button">
      <span aria-hidden className={`relative block h-7 w-12 rounded-full transition-colors ${on ? "bg-success" : "bg-task-text-muted/40"}`}><span className={`absolute top-1 size-5 rounded-full bg-task-bg transition-all ${on ? "left-6" : "left-1"}`} /></span>
    </button>
  );
}

/** Whether Process Coordinators see who has checked in, under Team and on their Home (0664). */
function CoordinatorRuleCard({ rule, onChanged }: Readonly<{ rule: NonNullable<AttendanceSetup["coordinators"]>; onChanged: () => void }>) {
  const [busy, setBusy] = useState(false);
  const change = async () => {
    setBusy(true);
    try { await saveCoordinatorRule(!rule.on); toast.success("Saved"); onChanged(); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <SectionCard title="Process Coordinators">
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1 text-sm"><p className="font-medium text-task-text">See who has checked in and who has not</p>
        <p className="break-words text-xs text-task-text-muted">{!rule.on ? "Off: they see only their own attendance" : rule.names.length ? `On: ${rule.names.join(", ")}` : "On: nobody has the designation Process Coordinator yet"}</p></div>
      <RuleSwitch busy={busy} label="Process Coordinators see who has checked in" on={rule.on} onPress={() => void change()} />
    </div>
  </SectionCard>;
}

// ------------------------------------------------------------------ Check in first
/** The switch (off until someone turns it on), and the people and designations left out of check-in (0620, 0621). */
function CheckInRuleCard() {
  const state = useAttendanceLoad(() => loadCheckInRule(), "check-in-rule");
  const people = useAttendanceLoad(() => loadAttendancePeople(null), "skip-people");
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  // Null: the database does not have the rule yet.
  if (state.data === null) return state.loading ? <SkeletonRows rows={2} /> : null;
  const rule = state.data;
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); window.dispatchEvent(new Event(ATTENDANCE_PUNCHED)); await state.reload(); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  const add = () => {
    const [kind, id] = chosen.split(":");
    if (id && (kind === "person" || kind === "designation")) void run(() => saveCheckInSkip({ kind, id }), "Added").then(() => setChosen(""));
  };
  return <SectionCard title="Check in first">
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1 text-sm"><p className="font-medium text-task-text">Open only Attendance, Leave and Training Videos until the person checks in</p>
        <p className="text-xs text-task-text-muted">{rule.on ? `On: ${rule.covers} ${rule.covers === 1 ? "person has" : "people have"} to check in first today` : "Off: everything is open without a check-in"}</p></div>
      <RuleSwitch busy={busy} label="Check in first" on={rule.on} onPress={() => void run(() => saveAttendanceLock(!rule.on), rule.on ? "Check in first is off" : "Check in first is on")} />
    </div>
    <h3 className="mt-5 text-sm font-semibold text-task-text">Does not check in</h3>
    <p className="mb-3 text-xs text-task-text-muted">They see no check-in and are never marked absent for it, also while the switch is off.</p>
    <div className="flex flex-wrap items-end gap-2">
      <select aria-label="Person or designation" className="field min-w-0 flex-1 sm:max-w-sm" onChange={(event) => setChosen(event.target.value)} value={chosen}>
        <option value="">Choose a person or designation</option>
        {rule.all_stores && rule.designations.length ? <optgroup label="Everyone with a designation">{rule.designations.filter((item) => !rule.skips.some((skip) => skip.kind === "designation" && skip.name === item.name)).map((item) => <option key={item.id} value={`designation:${item.id}`}>{item.name}</option>)}</optgroup> : null}
        <optgroup label="People">{(people.data ?? []).map((person) => <option key={person.id} value={`person:${person.id}`}>{person.name}{person.branch ? ` · ${person.branch}` : ""}</option>)}</optgroup>
      </select>
      <Button disabled={!chosen || busy} onClick={add}><Plus className="size-4" />Add</Button>
    </div>
    {rule.skips.length ? <ul aria-label="Does not check in" className="mt-3 divide-y divide-task-border rounded-xl border border-task-border">
      {rule.skips.map((skip) => <li className="flex items-center gap-3 px-3 py-1.5 text-sm" key={skip.id}>
        <span className="min-w-0 flex-1"><span className="block break-words font-medium text-task-text">{skip.name}</span><span className="block text-xs text-task-text-muted">{skip.kind === "designation" ? `Designation · ${skip.people} ${skip.people === 1 ? "person" : "people"}` : skip.branch}</span></span>
        {skip.kind === "person" || rule.all_stores ? <Button aria-label={`Remove ${skip.name}`} className="min-h-11 px-3" disabled={busy} onClick={() => void run(() => removeCheckInSkip(skip.id), "Removed")} variant="ghost"><Trash2 className="size-4" /></Button> : null}
      </li>)}
    </ul> : null}
  </SectionCard>;
}

// ------------------------------------------------------------------ Rules
function Rules({ settings, onSaved, startedOn }: Readonly<{ settings: AttendanceSettings; onSaved: () => void; startedOn: string }>) {
  const [start, setStart] = useState(startedOn);
  const [value, setValue] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof AttendanceSettings>(key: K, next: AttendanceSettings[K]) => setValue((current) => ({ ...current, [key]: next }));
  const num = (key: "grace_minutes" | "default_radius_m" | "max_accuracy_m", label: string) => (
    <label className="block"><span className="label">{label}</span><input className="field" min={0} onChange={(event) => set(key, Number(event.target.value))} type="number" value={value[key]} /></label>
  );
  const hours = (key: "full_day_minutes" | "half_day_minutes", label: string) => (
    <label className="block"><span className="label">{label}</span><input className="field" min={0.5} onChange={(event) => set(key, Math.round(Number(event.target.value) * 60))} step={0.5} type="number" value={value[key] / 60} /></label>
  );
  return (
    <SectionCard title="Rules">
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setFailure(null);
        saveAttendanceSettings(value).then(() => { toast.success("Saved"); onSaved(); }).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
      }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="label">Shift start</span><input className="field" onChange={(event) => set("shift_start", event.target.value)} required type="time" value={value.shift_start} /></label>
          <label className="block"><span className="label">Shift end</span><input className="field" onChange={(event) => set("shift_end", event.target.value)} required type="time" value={value.shift_end} /></label>
          {num("grace_minutes", "Late after (minutes of grace)")}
          {hours("full_day_minutes", "Hours for a full day")}
          {hours("half_day_minutes", "Hours for a half day")}
          {num("default_radius_m", "Default radius (m)")}
          {num("max_accuracy_m", "Least location precision (m)")}
        </div>
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-task-border p-3">
          <label className="block"><span className="label">Attendance started on</span><input className="field" onChange={(event) => setStart(event.target.value)} type="date" value={start} /></label>
          <Button disabled={start === startedOn} onClick={() => saveAttendanceStart(start).then(() => { toast.success("Start date saved"); onSaved(); }).catch((cause: unknown) => toast.error(errorMessage(cause)))} type="button" variant="secondary">Save start date</Button>
          <p className="basis-full text-xs text-task-text-muted">Days before it show as “Not started”, never absent.</p>
        </div>
        <div className="space-y-2">
          <Switch checked={value.auto_absent} hint="People set to “Must check in” who have not checked in by the time below (not on week off, holiday or approved leave) are marked absent; their tasks, CRM follow-ups and FMS steps for the day go to their buddy. A later check-in gives the work back." label="Mark absent when nobody checks in" onChange={(next) => set("auto_absent", next)} />
          <label className="block max-w-xs"><span className="label">Mark absent after</span><input className="field" onChange={(event) => set("absent_after", event.target.value)} type="time" value={value.absent_after} /></label>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-task-text">Salary</h3>
          <label className="block max-w-sm"><span className="label">Rate per day</span>
            <select className="field" onChange={(event) => set("month_days", event.target.value === "fixed_30" ? "fixed_30" : "calendar")} value={value.month_days}>
              <option value="calendar">Salary ÷ days in the month</option><option value="fixed_30">Salary ÷ 30</option>
            </select>
          </label>
          <Switch checked={value.paid_leave} hint="Only while no leave day is credited every month (Salary > Slip details)." label="Leave is paid" onChange={(next) => set("paid_leave", next)} />
          <Switch checked={value.pay_off_day_work} hint="A day worked on a week off or holiday is added to the slip under OT." label="Pay extra for working on a week off or holiday" onChange={(next) => set("pay_off_day_work", next)} />
        </div>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end"><Button disabled={busy} type="submit">{busy ? "Saving…" : "Save rules"}</Button></div>
      </form>
    </SectionCard>
  );
}

// ------------------------------------------------------------------ Approvers
function Approvers({ setup, onChanged }: Readonly<{ setup: AttendanceSetup; onChanged: () => void }>) {
  const people = useAttendanceLoad(() => loadAttendancePeople(null), "approver-people");
  const [approver, setApprover] = useState("");
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState(false);
  const add = () => {
    if (!approver) return;
    setBusy(true);
    saveAttendanceApprover(approver, branch || null, department || null).then(() => { toast.success("Approver added"); setBranch(""); setDepartment(""); onChanged(); })
      .catch((cause: unknown) => toast.error(errorMessage(cause))).finally(() => setBusy(false));
  };
  return (
    <SectionCard title="Who approves whom">
      <p className="mb-3 text-sm text-task-text-muted">Requests go to the approvers covering the person's store and department.</p>
      <div className="mb-4 grid gap-2 rounded-xl border border-task-border p-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
        <label className="block"><span className="label">Approver</span>
          <select className="field" onChange={(event) => setApprover(event.target.value)} value={approver}>
            <option value="">Choose a person</option>
            {(people.data ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}{person.branch ? ` · ${person.branch}` : ""}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">For store</span>
          <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}><option value="">Every store</option>{setup.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">For department</span>
          <select className="field" onChange={(event) => setDepartment(event.target.value)} value={department}><option value="">Every department</option>{setup.departments.map((item) => <option key={item.id} value={item.id}>{item.name}{item.branch ? ` · ${item.branch}` : ""}</option>)}</select>
        </label>
        <Button disabled={!approver || busy} onClick={add}><Plus className="size-4" />Add</Button>
      </div>
      {!setup.approvers.length ? <EmptyState title="No approvers yet">Example: the Bandra store manager for Bandra, every department; the HR manager for the back office departments; the CRM lead for the CRM department.</EmptyState> : (
        <ul className="divide-y divide-task-border rounded-xl border border-task-border">
          {setup.approvers.map((rule) => (
            <li className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm" key={rule.id}>
              <ShieldCheck aria-hidden className="size-4 text-gold-secondary" />
              <span className="font-medium text-task-text">{rule.approver}</span>
              <span className="flex-1 text-task-text-muted">approves {rule.department ?? "every department"} · {rule.branch ?? "every store"}</span>
              <Button aria-label={`Remove ${rule.approver}`} className="min-h-8 px-2" onClick={() => removeAttendanceApprover(rule.id).then(onChanged).catch((cause: unknown) => toast.error(errorMessage(cause)))} variant="ghost"><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
