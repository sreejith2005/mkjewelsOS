import { useState } from "react";
import { Mic } from "@/components/icons";
import type { InteractionCall } from "@jewelos/core";
import { callRecordingPlayUrl, loadInteractionCall } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";

/** A call's recording on the Timeline: the caller and people who review calls can play it. */
export function CallRecordingPlayer({ interactionId, clientCode }: { interactionId: string; clientCode: string }) {
  const [call, setCall] = useState<InteractionCall | null | undefined>(undefined);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true); setError(null);
    try {
      const found = call === undefined ? await loadInteractionCall(interactionId, clientCode) : call;
      setCall(found);
      if (found?.can_play && found.recording_path) setUrl(await callRecordingPlayUrl(found.recording_path));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  if (url) return <audio aria-label="Call recording" className="my-2 w-full" controls preload="none" src={url} />;
  const note = call === null ? "This call has no details." : call && !call.can_play
    ? call.recording_status === "pending" ? "The recording is still uploading from the phone."
      : call.recording_status === "uploaded" ? "Only the caller and people who review calls can play this recording."
      : "This call has no recording." : null;
  return (
    <div className="my-2 flex flex-wrap items-center gap-2">
      {note ? <p className="text-xs text-task-text-muted">{note}</p>
        : <Button className="min-h-11 px-2 text-xs sm:min-h-9" disabled={busy} onClick={() => void open()} type="button" variant="secondary"><Mic aria-hidden className="h-4 w-4" />{busy ? "Opening…" : "Play recording"}</Button>}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
