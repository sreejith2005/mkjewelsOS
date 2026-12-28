import { getSupabase } from "@jewelos/api-client/client";

/** Who published the version everyone has, and when (0650); nulls when nothing was published yet. */
export type WebReleaseStatus = Readonly<{ buildId: string | null; publishedAt: string | null; publishedBy: string | null }>;
export async function loadWebReleaseStatus(): Promise<WebReleaseStatus> {
  const { data, error } = await getSupabase().rpc("web_release_status");
  if (error) throw error;
  const row = data !== null && typeof data === "object" && !Array.isArray(data) ? data : {};
  const text = (key: string) => typeof row[key] === "string" ? row[key] : null;
  return { buildId: text("build_id"), publishedAt: text("published_at"), publishedBy: text("published_by") };
}
/** Everyone gets this version. Refused (PT409) when another Super Admin published meanwhile. */
export async function publishWebRelease(build: string, expected: string | null): Promise<void> {
  const { error } = await getSupabase().rpc("publish_web_release_with_audit", { p_build: build, p_expected: expected });
  if (error) throw error;
}
