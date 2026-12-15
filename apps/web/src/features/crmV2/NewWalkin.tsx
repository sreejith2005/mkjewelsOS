import { useState } from "react";
import { Modal } from "@/components/ui";
import type { CrmWorkspaceInfo } from "@/features/crm/api";
import { WalkinBox } from "./WalkinBox";
import { WalkinDialer } from "./WalkinDialer";

export type NewWalkinStart = "dial" | "find";

/**
 * The New Walk-in dialog over any CRM V2 page. It starts on the dialer, or on the search by name or ID when it
 * opens with something already typed (a Client 360's Add walk-in, Purchase shifted) or for someone who may only
 * look people up. Adding a walk-in opens its form, which closes this.
 */
export function NewWalkin({ info, canRegister, start, search, navigate, onClose }: {
  info: CrmWorkspaceInfo; canRegister: boolean; start: NewWalkinStart; search: string; navigate: (to: string) => void; onClose: () => void;
}) {
  const params = new URLSearchParams(search);
  const origin = params.get("origin");
  const stores = info.register_branches;
  const [branch, setBranch] = useState(() => [params.get("branch"), info.home_branch_id].find((id) => stores.some((item) => item.id === id)) ?? stores[0]?.id ?? "");
  // The dialog closes when the page changes; there is no list here to refresh.
  const registered = () => undefined;
  const find = <WalkinBox branch={branch} canRegister={canRegister} initial={params.get("q") ?? ""} navigate={navigate} onBranch={setBranch} onRegistered={registered} origin={origin} stores={stores} />;
  if (!canRegister || !stores.length) return <Modal onClose={onClose} title="Find a client" tone="light" wide>{find}</Modal>;
  return <WalkinDialer branch={branch} find={find} navigate={navigate} onBranch={setBranch} onClose={onClose} onRegistered={registered} origin={origin} startOnFind={start === "find"} stores={stores} />;
}
