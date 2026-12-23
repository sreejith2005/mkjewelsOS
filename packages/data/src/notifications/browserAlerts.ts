import { getSupabase } from "@jewelos/api-client/client";

/** Web push for iPhone and browsers (migration 0603). The server keeps one registration per browser and person. */
export async function loadBrowserAlertKey(): Promise<string | null> {
  const { data, error } = await getSupabase().rpc("get_web_push_key_v1");
  if (error) throw new Error(error.message);
  return data || null;
}

export async function registerBrowserAlerts(value: Readonly<{ endpoint: string; p256dh: string; auth: string }>): Promise<void> {
  const { error } = await getSupabase().rpc("register_web_push_v1", { p_endpoint: value.endpoint, p_p256dh: value.p256dh, p_auth: value.auth });
  if (error) throw new Error(error.message);
}

export async function unregisterBrowserAlerts(endpoint: string): Promise<void> {
  const { error } = await getSupabase().rpc("unregister_web_push_v1", { p_endpoint: endpoint });
  if (error) throw new Error(error.message);
}
