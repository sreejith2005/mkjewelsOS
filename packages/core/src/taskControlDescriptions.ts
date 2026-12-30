// Task Control's tab descriptions, apart from taskControlView.ts: Home reads that module on the first screen, and
// these texts are needed only on Task Control's own (lazy) page.
export const TASK_CONTROL_TAB_DESCRIPTIONS: Readonly<Record<string, string>> = {
  overview: "Today at a glance: who is behind, what is overdue, and proof still missing. Click a name for their full report.",
  people: "Everyone's work in one list. Click a name to see their tasks, delays and scores.",
  assigned: "Who has which tasks: recurring, one-time and as needed, and who has none.",
  tasks: "Every task in one list. Tick tasks to reassign or delete them; \"All matching\" acts on everything the filters show.",
  review: "Check recurring work, rejected work and follow-ups.",
  templates: "Repeating tasks: what repeats, how often and for whom.",
};
