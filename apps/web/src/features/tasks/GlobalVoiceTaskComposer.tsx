import { syncGoogleCalendars } from "@jewelos/data/calendar/google";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { UserProfile } from "@/types";
import { createDelegationTask, loadTaskAuthoringReferenceData, uploadTaskAttachment, type TaskReferenceData } from "./api";
import { createScheduledTask } from "@/features/recurringTodo/api";
import { TaskComposer } from "./TaskComposer";
import type { VoiceTaskInterpretation } from "./voiceApi";

/**
 * The Tasks page composer, opened from the app-wide voice button or from a
 * person's microphone on Home. It uses the same reference data, save path, and
 * attachment upload as the Tasks page, so a task assigned from here is
 * indistinguishable from one assigned there.
 */
export function GlobalVoiceTaskComposer({ canUseVoice = true, initialVoice, onClose, onCreated, onReady, presetAssigneeId, profile }: {
  /** False for Quick delegation users without tasks.voice_assign; the server checks it again. */
  canUseVoice?: boolean;
  /** Home quick delegation: the interpreted note, shown as the task preview. */
  initialVoice?: VoiceTaskInterpretation | undefined;
  onClose: () => void;
  /** Called after a task is saved; defaults to onClose. */
  onCreated?: (() => void) | undefined;
  onReady: () => void;
  /** Home quick delegation: the person whose microphone was tapped. */
  presetAssigneeId?: string | undefined;
  profile: UserProfile;
}) {
  const [references, setReferences] = useState<TaskReferenceData | null>(null);

  useEffect(() => {
    let active = true;
    loadTaskAuthoringReferenceData()
      .then((data) => { if (active) setReferences(data); })
      .catch((caught: unknown) => {
        if (!active) return;
        toast.error(caught instanceof Error ? caught.message : "Unable to load task authoring options");
        onClose();
      })
      .finally(() => { if (active) onReady(); });
    return () => { active = false; };
  }, [onClose, onReady]);

  if (!references) return null;
  return <TaskComposer key={profile.id} canUseVoice={canUseVoice} data={references} initialVoice={initialVoice} onClose={onClose} onCreated={onCreated ?? onClose} onSave={async (...args: Parameters<typeof createDelegationTask>) => { const result = await createDelegationTask(...args); void syncGoogleCalendars().catch(() => undefined); return result; }} onSaveSchedule={createScheduledTask} onUploadAttachment={(taskId, file) => uploadTaskAttachment(profile.tenant_id, taskId, file)} presetAssigneeId={presetAssigneeId} profile={profile} />;
}
