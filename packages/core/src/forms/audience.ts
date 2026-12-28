// Who can see a form (owner request 2026-12-28, migration 0654): everyone, or chosen departments and people. What wins is
// the person's own rule, then their department's, then "everyone": form_seen_by in the database decides, this mirrors it
// for the screens that set it.

export type FormAudience = Readonly<{
  everyone: boolean;
  /** Department id -> let in or left out. */
  departments: Readonly<Record<string, boolean>>;
  /** Person id -> let in or left out. */
  people: Readonly<Record<string, boolean>>;
}>;
export type FormAudienceDepartment = Readonly<{ id: string; name: string; people: readonly Readonly<{ id: string; name: string }>[] }>;

export const departmentSees = (audience: FormAudience, department: string): boolean => audience.departments[department] ?? audience.everyone;
export const personSees = (audience: FormAudience, person: string, department: string): boolean => audience.people[person] ?? departmentSees(audience, department);

const without = (record: Readonly<Record<string, boolean>>, keys: readonly string[]) => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

/** Everyone, or nobody until chosen: earlier choices are cleared, so the list shows what the choice means. */
export const setEveryone = (everyone: boolean): FormAudience => ({ everyone, departments: {}, people: {} });

/** Ticking a department means all of it: its people's own rules go. */
export function setDepartment(audience: FormAudience, department: FormAudienceDepartment, visible: boolean): FormAudience {
  const departments = without(audience.departments, [department.id]);
  return { ...audience, people: without(audience.people, department.people.map((person) => person.id)),
    departments: visible === audience.everyone ? departments : { ...departments, [department.id]: visible } };
}

/** One person, only when they differ from their department. */
export function setPerson(audience: FormAudience, person: string, department: string, visible: boolean): FormAudience {
  const people = without(audience.people, [person]);
  return { ...audience, people: visible === departmentSees(audience, department) ? people : { ...people, [person]: visible } };
}

export const peopleSeeing = (audience: FormAudience, department: FormAudienceDepartment): number => department.people.filter((person) => personSees(audience, person.id, department.id)).length;

export function sameAudience(left: FormAudience, right: FormAudience): boolean {
  const same = (a: Readonly<Record<string, boolean>>, b: Readonly<Record<string, boolean>>) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => a[key] === b[key]);
  return left.everyone === right.everyone && same(left.departments, right.departments) && same(left.people, right.people);
}

/** "Everyone", "Everyone, except Sales and 2 people", "Only CRM and 1 person", "Nobody yet". */
export function audienceSummary(audience: FormAudience, departments: readonly FormAudienceDepartment[]): string {
  const names = departments.filter((department) => departmentSees(audience, department.id) !== audience.everyone).map((department) => department.name);
  const people = departments.flatMap((department) => department.people.filter((person) => audience.people[person.id] !== undefined && audience.people[person.id] !== departmentSees(audience, department.id)).map((person) => audience.people[person.id]));
  const count = (visible: boolean) => { const n = people.filter((item) => item === visible).length; return n ? [`${n} ${n === 1 ? "person" : "people"}`] : []; };
  const list = (items: readonly string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  const [inside, outside] = audience.everyone ? [count(true), [...names, ...count(false)]] : [[...names, ...count(true)], count(false)];
  if (audience.everyone) return `Everyone${outside.length ? `, except ${list(outside)}` : ""}${inside.length ? `, and ${list(inside)}` : ""}`;
  return inside.length ? `Only ${list(inside)}${outside.length ? `, without ${list(outside)}` : ""}` : "Nobody yet";
}

export type PersonFormAccess = Readonly<{ id: string; name: string; fms: boolean; visible: boolean; /** What they would see without a setting of their own. */ usual: boolean; own: boolean | null }>;
