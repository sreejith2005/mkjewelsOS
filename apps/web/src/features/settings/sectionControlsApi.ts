import { supabase } from "@jewelos/api-client";
import { validateSectionControls, type SectionControls } from "@jewelos/core";

// Kept apart from ./api so the app's first screen, which saves Developer Mode, does not carry the Settings page's data
// functions (purge, retirement, organization saves).
/**
 * Saves the sections and Developer Mode's parts together (0607). Until the database has 0607 the old save is used: it
 * keeps the sections and cannot store parts, so a part switched off then stays on.
 */
export async function saveSectionControls(controls:SectionControls):Promise<SectionControls>{
  const requestKey=crypto.randomUUID();
  const saved=await supabase.rpc("save_section_controls_with_audit",{p_developer_mode_enabled:controls.developer_mode_enabled,p_section_availability:controls.section_availability,p_feature_availability:controls.feature_availability,p_expected_version:controls.settings_version,p_request_key:requestKey});
  if(saved.error?.code!=="PGRST202"){if(saved.error)throw saved.error;return validateSectionControls(saved.data);}
  const {data,error}=await supabase.rpc("save_section_availability_with_audit",{p_developer_mode_enabled:controls.developer_mode_enabled,p_section_availability:controls.section_availability,p_expected_version:controls.settings_version,p_request_key:requestKey});
  if(error)throw error;return validateSectionControls(data);
}
