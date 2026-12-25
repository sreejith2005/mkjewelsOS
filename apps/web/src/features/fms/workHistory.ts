/** An answer of an earlier form as it is shown. */
export type ShownAnswer = Readonly<{ label: string; display: string; type: string }>;

const REMARK = /\b(remarks?|comments?|notes?|discussion|discussed|conversation|feedback|reason)\b/i;
const OUTCOME = /^\W*(status|outcome|result|response|call status|follow[- ]?up status|customer status|lead status)\b/i;

/** How the step went: the answer to its status question. */
export const formOutcome = <T extends ShownAnswer>(answers: readonly T[]): T | undefined => answers.find((answer) => OUTCOME.test(answer.label) && answer.type !== "file");
/** What somebody wrote in their own words. A chosen option is not a remark, whatever its question is called. */
export const formRemarks = <T extends ShownAnswer>(answers: readonly T[]): readonly T[] =>
  answers.filter((answer) => answer.type === "textarea" || (answer.type === "text" && REMARK.test(answer.label)));
