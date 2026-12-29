import { getSupabase } from "@jewelos/api-client/client";

/**
 * Phone alerts without Firebase (migration 0600). The signed-in page registers this phone; the server answers with a
 * device id and a secret that only lets the phone read this person's new notifications. Signing out unregisters it.
 */
export async function registerPushDevice(installationId: string): Promise<{ deviceId: string; secret: string }> {
  const { data, error } = await getSupabase().rpc("register_push_device_v1", { p_installation_id: installationId, p_platform: "android" });
  if (error) throw new Error(error.message);
  const value = data as Record<string, unknown> | null;
  const deviceId = value?.device_id; const secret = value?.secret;
  if (typeof deviceId !== "string" || typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) throw new Error("The phone could not be registered");
  return { deviceId, secret };
}

export async function revokeOtherAlertRegistrations(current: Readonly<{ deviceId: string | null; endpoint: string | null }>): Promise<void> {
  const { error } = await getSupabase().rpc("revoke_other_alert_registrations_v1", {
    ...(current.deviceId ? { p_keep_device_id: current.deviceId } : {}),
    ...(current.endpoint ? { p_keep_endpoint: current.endpoint } : {}),
  });
  if (error) throw new Error(error.message);
}

export async function unregisterPushDevice(installationId: string): Promise<void> {
  const { error } = await getSupabase().rpc("unregister_push_device_v1", { p_installation_id: installationId });
  if (error) throw new Error(error.message);
}
