import type { AnalysisTranscriptSegment } from "./analysis";

/** recording_chat_people (migration 0684): a customer's name as it was said, and who settles the purchase. Each with the words that show it. */
export type ChatPerson = Readonly<{ person: number; name: string; confirmed: boolean; quote: string | null }>;
export type Decides = Readonly<{ who: "person" | "absent" | "shared"; person: number | null; quote: string | null }>;
export type ChatPeople = Readonly<{ people: readonly ChatPerson[]; decides: Decides | null }>;

type Said = Pick<AnalysisTranscriptSegment, "speaker" | "voice" | "person">;
/** What a screen knows about the people of one chat. */
export type Naming = Readonly<{ salesperson?: string | null; people?: readonly ChatPerson[] }>;

/** "Customer 2", or the name once a person confirmed it. */
export const customerName = (person: number, people: readonly ChatPerson[] = []): string => people.find((one) => one.person === person && one.confirmed)?.name ?? `Customer ${person}`;

/** Who said a line. The salesperson has the name of whoever is signed in on that phone; without certainty only the side is said. */
export function speakerName(line: Said, { salesperson, people }: Naming = {}): string {
  if (line.speaker === "employee") return line.person === 2 ? "Colleague" : salesperson || "Salesperson";
  if (line.speaker === "customer") return line.person ? customerName(line.person, people) : "Customer";
  return line.voice ? `Voice ${line.voice}` : "Not sure who";
}

export const decidesLabel = (decides: Decides, people?: readonly ChatPerson[]): string =>
  decides.who === "absent" ? "Somebody who is not here" : decides.who === "shared" || !decides.person ? "Together" : customerName(decides.person, people);
