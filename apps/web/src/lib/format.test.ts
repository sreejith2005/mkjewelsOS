import { describe, expect, it } from "vitest";
import { edgeFunctionErrorMessage, errorMessage } from "./format";

describe("edgeFunctionErrorMessage", () => {
  it("uses the safe error returned by an Edge Function", async () => {
    const error = {
      message: "Edge Function returned a non-2xx status code",
      context: new Response(JSON.stringify({ error: "The selected primary buddy is not available." }), {
        headers: { "Content-Type": "application/json" },
      }),
    };

    await expect(edgeFunctionErrorMessage(error)).resolves.toBe(
      "The selected primary buddy is not available.",
    );
  });

  it("falls back to the ordinary error message when no safe response is available", async () => {
    await expect(edgeFunctionErrorMessage(new Error("Network unavailable"))).resolves.toBe(
      "Network unavailable",
    );
  });

  it("reads a safe response even when the Edge client cannot clone it", async () => {
    const error = {
      message: "Edge Function returned a non-2xx status code",
      context: {
        json: async () => ({ error: "Only a Super Admin can reset this password." }),
      },
    };

    await expect(edgeFunctionErrorMessage(error)).resolves.toBe(
      "Only a Super Admin can reset this password.",
    );
  });

  it("reads the message returned by the Supabase Function gateway", async () => {
    const error = {
      message: "Edge Function returned a non-2xx status code",
      context: new Response(JSON.stringify({ code: "JWTExpired", message: "Your session has expired. Please sign in again." }), {
        headers: { "Content-Type": "application/json" },
      }),
    };

    await expect(edgeFunctionErrorMessage(error)).resolves.toBe(
      "Your session has expired. Please sign in again.",
    );
  });
});

describe("errorMessage for a CRM function the database does not have yet", () => {
  const missing = (name: string) => new Error(`Could not find the function public.${name}(p_filters, p_limit, p_offset) in the schema cache`);
  it("names the update that adds it", () => {
    expect(errorMessage(missing("crm_v1_walkin_list"))).toBe("This part of the CRM needs the database update 0577. Ask the person who runs JewelOS updates to apply it.");
    expect(errorMessage(missing("crm_walkin_list"))).toContain("0577");
    // JewelOS Calling: phase 2 functions name 0590, the rest 0588.
    expect(errorMessage(missing("crm_v1_call_performance"))).toBe("This part of the CRM needs the database update 0590. Ask the person who runs JewelOS updates to apply it.");
    expect(errorMessage(missing("crm_v2_call_insights_setup"))).toContain("0590");
    expect(errorMessage(missing("crm_v1_call_upload"))).toContain("0590");
    expect(errorMessage(missing("crm_v1_call_queue"))).toContain("0588");
  });
  it("keeps 0567 for the other CRM V1 functions and leaves other errors as they are", () => {
    expect(errorMessage(missing("crm_v1_dashboard"))).toContain("0567");
    expect(errorMessage(missing("crm_dashboard"))).toBe(missing("crm_dashboard").message);
    expect(errorMessage(new Error("Down"))).toBe("Down");
  });
});
