export * from "./list";
export * from "./activity";
export * from "./calls";
export * from "./paths";
export * from "./crmMenu";
export * from "./sheetErrors";
export type { CustomerMasterFunctions } from "./rpc";
export * from "./tags";
export * from "./table";
export * from "./stdAi";
export * from "./verification";
export * from "./reviewRules";
export * from "./dupAi";
export * from "./consent";
export * from "./search";
export * from "./edits";
export * from "./merge";
export * from "./relationships";
export * from "./view";
// The CRM workspace rules are imported from "@jewelos/core/crmWorkspace", so the
// lazy CRM pages carry them instead of the startup bundle.
export * from "./activityRecord";
// So are choosing columns ("@jewelos/core/customerColumns") and files ("@jewelos/core/customerExport"), the short client summary ("@jewelos/core/activityBrief") and the walk-in dialer ("@jewelos/core/walkinDial").
