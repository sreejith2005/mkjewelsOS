import { supabase } from "@jewelos/api-client";
import { parseFmsBuiltForms, type FmsBuiltForm } from "@jewelos/core";
import { validateFormUploadFile } from "@jewelos/data/forms/api";

/** Reading, saving and sending forms is one shared implementation (packages/data); below is what only this app does. */
export {
  toDefinition, deletedFormBundle, loadForms, loadTaskForms, loadFormDynamicOptions, saveDraft, savePublishedForm, formUsageImpact, reviseForm, publishForm, archiveForm,
  formDeletionImpact, deleteForm, duplicateForm, publishAsNewForm, submitForm, startFmsFromFormSubmission, submitStandaloneFormAndStartFms, submitFmsStarterAssignment,
  readFmsStarterResult, reviewSubmission, validateFormUploadFile, signedFormFileUrl,
} from "@jewelos/data/forms/api";
export type { FormTemplate, FormField, FormSubmission, FormBundle, FormDeletionImpact, FmsStarterResult } from "@jewelos/data/forms/api";

const fail = (label: string, error: { message: string } | null) => { if (error) throw new Error(`${label}: ${error.message}`); };

export const setFormLibraryVisibility = async (id: string, visible: boolean): Promise<void> => {
  const { data, error } = await supabase.rpc("set_form_library_visibility_with_audit", { p_template_id: id, p_visible: visible });
  fail("Change form visibility", error);
  if (data !== id) throw new Error("Change form visibility: the server did not confirm the change");
};
/** Lists a form family under FMS workflow forms or Forms Library (migration 0399; form authors, audited). */
export const setFormFamilyPlacement = async (templateId: string, placement: "fms" | "library"): Promise<void> => {
  const { error } = await supabase.rpc("set_form_family_placement", { p_template_id: templateId, p_placement: placement });
  fail("Move form", error);
};
/** Which form families were built inside FMS workflow steps, so Forms Library can list them apart. */
export const loadFmsBuiltForms = async (): Promise<ReadonlyMap<string, FmsBuiltForm>> => {
  const { data, error } = await supabase.rpc("list_fms_built_forms");
  fail("Load FMS forms", error);
  return parseFmsBuiltForms(data);
};
/**
 * The forms this person may fill from the Library (migration 0623): the same check the save uses. Null when it cannot
 * be read (for example before the database has 0623): the page then behaves as before and the save still decides.
 */
export async function loadFillableFormIds(): Promise<ReadonlySet<string> | null> {
  const { data, error } = await supabase.rpc("form_library_fillable_ids");
  return error || !Array.isArray(data) ? null : new Set(data);
}
/** Only names and IDs authorized for this saved question; directory RLS stays intact. */
export async function loadFormUserOptions(templateId: string, fieldKey: string, expanded: boolean, selectedUserId?: string): Promise<{ id: string; label: string }[]> {
  const { data, error } = await supabase.rpc("list_form_user_options", { p_template_id: templateId, p_field_key: fieldKey, p_expanded: expanded, ...(selectedUserId ? { p_selected_user_id: selectedUserId } : {}) });
  fail("Load form users", error);
  return data ?? [];
}

const PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
/** A CRM photo / video question in a JewelOS form (migration 0399): the same types CRM accepts. */
export function validateFormPhotoFile(file: Pick<File, "name" | "size" | "type">, video: boolean): string | null {
  const photo = PHOTO_MIME_TYPES.has(file.type) && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
  const clip = video && VIDEO_MIME_TYPES.has(file.type) && /\.(mp4|webm|mov)$/i.test(file.name);
  return (photo || clip) && file.size >= 1 && file.size <= 10 * 1024 * 1024
    ? null
    : `Use a JPEG, PNG, WebP, HEIC or HEIF image${video ? ", or an MP4, MOV or WebM video" : ""} up to 10 MB.`;
}

/**
 * Uploaded before the form is submitted; `submit_form_with_audit` links the file to the submission it ends up in.
 * `photo` is set for a CRM photo / video question, which accepts photos (and videos when allowed) instead of PDFs.
 */
export async function uploadFormFile(templateId: string, fieldKey: string, file: File, photo?: Readonly<{ video: boolean }>): Promise<{ id: string; name: string }> {
  const validationError = photo ? validateFormPhotoFile(file, photo.video) : validateFormUploadFile(file); if (validationError) throw new Error(validationError);
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120);
  const tenant = (await supabase.rpc("current_tenant_id")).data; if (!tenant) throw new Error("Tenant context is unavailable.");
  const path = `${tenant}/${templateId}/${crypto.randomUUID()}_${safeName}`;
  const upload = await supabase.storage.from("form-uploads").upload(path, file, { contentType: file.type, upsert: false });
  fail("Upload file", upload.error);
  try {
    const { data, error } = await supabase.rpc("register_form_upload", { p_form_template_id: templateId, p_field_key: fieldKey, p_storage_path: path, p_original_filename: safeName, p_mime_type: file.type, p_size_bytes: file.size });
    fail("Register uploaded file", error);
    return { id: data as string, name: safeName };
  } catch (error) {
    try { await supabase.storage.from("form-uploads").remove([path]); } catch { /* registration error remains authoritative */ }
    throw error;
  }
}
