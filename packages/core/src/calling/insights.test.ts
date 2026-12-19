import { describe, expect, it } from "vitest";
import { readCallTranscript, transcriptLines } from "./insights";

describe("reading a call without AI", () => {
  it("finds a visit and its day in Hinglish", () => {
    const read = readCallTranscript("Hello sir, MK Jewels se bol rahe hain. Haan ji, bridal set pasand aaya. Main kal shaam ko aaunga store pe.");
    expect(read.interest).toBe("hot");
    expect(read.visitIntent).toBe(true);
    expect(read.visitWhen).toBe("kal");
    expect(read.outcome).toBe("connected");
    expect(read.summary).toBe("Plans to visit (kal).");
    expect(read.evidence.length).toBeGreaterThan(0);
  });

  it("reads Devanagari", () => {
    expect(readCallTranscript("नमस्ते जी। मुझे अभी नहीं चाहिए, धन्यवाद। फिर कभी देखेंगे।").interest).toBe("not_interested");
    expect(readCallTranscript("हाँ जी, मैं रविवार को शोरूम आऊंगा, फोटो भेज दो").interest).toBe("hot");
  });

  it("turns a negated positive around", () => {
    expect(readCallTranscript("Sorry, I am not interested in the offer right now thank you").interest).toBe("not_interested");
    expect(readCallTranscript("Main interested nahi hoon, please call mat karo").interest).toBe("not_interested");
  });

  it("knows asked-for-details and price as interest, and budget as not now", () => {
    expect(readCallTranscript("Ok, details bhejo WhatsApp pe, aur kitne ka hai ye necklace?")).toMatchObject({ interest: "warm", summary: "Interested; asked for details; asked about price." });
    expect(readCallTranscript("Price kya hai? Bahut mehenga hai yaar, abhi nahi.").interest).toBe("cold");
  });

  it("finds call back and wrong number", () => {
    expect(readCallTranscript("Abhi busy hoon, baad mein call karna.").outcome).toBe("call_back");
    expect(readCallTranscript("Sorry, this is a wrong number. Koi Ravi nahi hai yahan.")).toMatchObject({ outcome: "wrong_number", interest: "unknown" });
  });

  it("says nothing when too little was said", () => {
    expect(readCallTranscript("Hello? Hello?")).toMatchObject({ interest: "unknown", outcome: "unknown", summary: "Too little was said to read." });
  });

  it("splits lines on full stops and the danda", () => {
    expect(transcriptLines("Haan ji। Kal aaunga. Thanks!")).toEqual(["Haan ji।", "Kal aaunga.", "Thanks!"]);
  });
});
