import { expect, it } from "vitest";
import { checklistChanges, checklistFault, type ChecklistArea, type ChecklistStep } from "./checklist";

const step = (key: string, label = key, more: Partial<ChecklistStep> = {}): ChecklistStep => ({ key, label, must: false, how: "recording", when: null, source: null, ...more });
const area = (label: string, ...steps: ChecklistStep[]): ChecklistArea => ({ label, steps });
it("stops what the server would refuse", () => {
  expect(checklistFault([area("A", step("a"))])).toBeNull();
  for (const wrong of [[], [area("A")], [area(" ", step("a"))], [area("A", step("a")), area("a ", step("b"))], [area("A", ...Array.from({ length: 9 }, (_, i) => step(`s${i}`)))], [area("A", step("a", " "))], [area("A", step("a", "a", { how: "manager" }))], Array.from({ length: 13 }, (_, i) => area(`A${i}`, step(`s${i}`)))]) expect(checklistFault(wrong)).not.toBeNull();
});
it("finds new, changed and dropped steps by key, else by words", () => {
  const now = [area("A", step("a", "Greeted"), step("b", "Asked the budget"), step("c", "Said goodbye"))];
  const { of, gone } = checklistChanges(now, [area("B", step("x", "greeted "), step("b", "Asked the budget", { must: true }), step("n", "Offered water"))]);
  expect([...of]).toEqual([["b", "changed"], ["n", "new"]]); expect(gone).toEqual(["Said goodbye"]);
});
