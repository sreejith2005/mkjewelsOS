import { useCallback, useEffect, useState } from "react";
import { isStaleSaveError } from "@jewelos/core";
import { loadWebReleaseStatus, publishWebRelease, type WebReleaseStatus } from "@jewelos/data/settings/webRelease";
import { ArrowLeft, CheckCircle2, RefreshCw, Rocket } from "@/components/icons";
import { PageHeader } from "@/components/ds";
import { Button, Notice } from "@/components/ui";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { errorMessage } from "@/lib/format";
import { chooseBuild, isRunning, readReleases, releaseWaiting, setReleaseWaiting, type Releases, type WebBuild } from "@/lib/release";

/**
 * Publish update (owner 2026-12-26, migration 0651), below Settings for Super Admins: a new version reaches them first; everyone else
 * gets it, with "Update now", once it is published here. Only the version the Super Admin is using can be published.
 * The button is always there (owner 2026-12-28): off while no version waits, so nobody has to guess where publishing is.
 */
export function PublishUpdatePage({ onBack, reload = () => window.location.reload() }: Readonly<{ onBack: () => void; reload?: () => void }>) {
  const [read, setRead] = useState<Readonly<{ releases: Releases | null; status: WebReleaseStatus }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try {
      const [releases, status] = await Promise.all([readReleases(), loadWebReleaseStatus()]);
      setRead({ releases, status });
      if (releases) setReleaseWaiting(releaseWaiting(releases));
    } catch (cause) { setError(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const publish = async (build: WebBuild, expected: string | null) => {
    if (!window.confirm("Publish this update for everyone? They are asked to update within a few minutes.")) return;
    setBusy(true); setError(null);
    try { await publishWebRelease(build.id, expected); setDone(true); await load(); }
    catch (cause) { await load(); setError(isStaleSaveError(cause) ? "Another Super Admin published an update meanwhile. Check it and try again." : errorMessage(cause)); }
    finally { setBusy(false); }
  };
  const releases = read?.releases;
  const waiting = releases ? releaseWaiting(releases) : false;
  return <section className="mx-auto max-w-3xl space-y-4">
    <PageHeader actions={<Button onClick={onBack} variant="secondary"><ArrowLeft className="size-4" />Settings</Button>} icon={Rocket} title="Publish update" />
    {error && !read ? <ErrorPanel message={error} onRetry={() => void load()} /> : null}
    {error && read ? <Notice tone="danger">{error}</Notice> : null}
    {!read && !error ? <SkeletonRows label="Loading versions" rows={2} /> : null}
    {read && !releases ? <Notice>This site has one version, so there is nothing to publish.</Notice> : null}
    {read && releases ? <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Version name="Everyone has" build={releases.everyone} detail={read.status.buildId === releases.everyone.id && read.status.publishedAt ? `Published ${formatDateTime(read.status.publishedAt)}${read.status.publishedBy ? ` by ${read.status.publishedBy}` : ""}` : null} />
        {waiting ? <Version name="Only Super Admins see" build={releases.newest} detail="Not published yet" /> : null}
      </div>
      {!waiting ? <Notice tone="success"><span className="inline-flex items-center gap-2"><CheckCircle2 aria-hidden className="size-4 shrink-0" />{done ? "Published. Everyone is asked to update within a few minutes." : "Everyone has the newest version. The next one waits here until you publish it."}</span></Notice> : null}
      {!waiting || isRunning(releases.newest) ? <Button className="min-h-12 w-full sm:w-auto" disabled={busy || !waiting} onClick={() => void publish(releases.newest, releases.published)}><Rocket />{busy ? "Publishing…" : "Publish for everyone"}</Button>
        : <div className="space-y-3"><Notice>Open the new version and check it first.</Notice><Button className="min-h-12 w-full sm:w-auto" onClick={() => { if (chooseBuild(releases.newest)) reload(); else setError("This browser does not keep site data, so it cannot open the new version."); }}><RefreshCw />Open the new version</Button></div>}
      <p className="text-sm text-task-text-muted">Changes to data and rules on the server reach everyone at once. Only screens wait here.</p>
    </> : null}
  </section>;
}

function Version({ name, build, detail }: Readonly<{ name: string; build: WebBuild; detail: string | null }>) {
  return <div className="ds-card p-4"><p className="text-sm text-task-text-muted">{name}</p><p className="mt-1 text-lg font-bold text-task-text">Version of {formatDateTime(build.at)}</p>
    <p className="text-xs tabular-nums text-task-text-muted">{build.id.slice(0, 7)}{detail ? ` · ${detail}` : ""}</p></div>;
}
