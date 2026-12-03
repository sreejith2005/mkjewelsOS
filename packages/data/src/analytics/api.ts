import { getSupabase as db } from "@jewelos/api-client/client";
import { presentFmsWorkContext, type FmsWorkContext } from "@jewelos/core";
import { loadFmsTaskContexts } from "../fms/work";
import type {DashboardPayload,EmployeeProgress,HomeSummary} from "./types";

/**
 * `get_home_summary` returns runtime stages without the form their definition
 * pins, so Home alone could not tell "open the workflow" from "complete this
 * exact form". Resolve the pinned template here, once, so every client routes
 * assigned FMS work through the same identity (see `fmsAssignedWorkPath`).
 */
export async function fetchHomeSummary():Promise<HomeSummary>{
  const [summary,starters]=await Promise.all([db().rpc("get_home_summary",{p_context:{}}),db().rpc("get_my_fms_starter_assignments")]);
  if(summary.error)throw summary.error;
  if(starters.error)throw starters.error;
  const base=summary.data as unknown as HomeSummary;
  const starterRows=(starters.data??[]) as Array<{id:string;form_template_id:string}>;

  const runtimeStageIds=base.fms_stages.map((stage)=>stage.stage_id);
  const displayContextsPromise=loadFmsTaskContexts(runtimeStageIds.slice(0,Math.max(0,4-starterRows.length)))
    .catch(()=>new Map<string,FmsWorkContext>());
  const starterFormIds = [...new Set(starterRows.map((starter) => starter.form_template_id))];
  // Both relationships are many-to-one. Left embeds preserve the runtime
  // assignment even if its stage definition or pinned form is not readable.
  const [runtime, starterForms, displayContexts] = await Promise.all([
    runtimeStageIds.length
      ? db().from("fms_instance_stages").select(
        "id,definition:fms_stages!fms_instance_stages_fms_stage_id_fkey(form_template_id,form:form_templates!fms_stages_form_template_id_fkey(name))",
      ).in("id", runtimeStageIds)
      : { data: [], error: null },
    starterFormIds.length
      ? db().from("form_templates").select("id,name").in("id", starterFormIds)
      : { data: [], error: null },
    displayContextsPromise,
  ]);
  if (runtime.error) throw runtime.error;
  if (starterForms.error) throw starterForms.error;
  const definitionByRuntime = new Map((runtime.data ?? []).map((row) => [row.id, row.definition]));
  const starterNames = new Map((starterForms.data ?? []).map((form) => [form.id, form.name]));

  return {
    ...base,
    fms_stages:base.fms_stages.map((stage)=>{
      const definition = definitionByRuntime.get(stage.stage_id);
      const context=displayContexts.get(stage.stage_id);
      const work=context?.recordName?presentFmsWorkContext(context):null;
      return {...stage,record_name:work?.title??null,record_name_generic:work?.generic??true,form_template_id:definition?.form_template_id??null,form_name:definition?.form?.name??null};
    }),
    fms_starters:starterRows.map((starter)=>({
      ...starter,
      form_name:starterNames.get(starter.form_template_id)??"Pinned form unavailable",
    })) as HomeSummary["fms_starters"],
  };
}
export async function fetchDashboardMetrics(context:Readonly<Record<string,string>>):Promise<DashboardPayload>{const {data,error}=await db().rpc("get_dashboard_metrics",{p_context:context});if(error)throw error;return data as unknown as DashboardPayload;}
export async function fetchEmployeeTaskProgress(context:Readonly<Record<string,string>>):Promise<EmployeeProgress>{const {data,error}=await db().rpc("get_employee_task_progress" as never,{p_context:context} as never);if(error)throw error;return data as EmployeeProgress;}

export type ReportingOptions = {
  branches: Array<{id:string;name:string}>;
  departments: Array<{id:string;name:string;branch_id:string|null}>;
};

export async function fetchReportingOptions():Promise<ReportingOptions>{
  const [branches,departments]=await Promise.all([
    db().from("branches").select("id,name").eq("is_active",true).order("name"),
    db().from("departments").select("id,name,branch_id").eq("is_active",true).order("name"),
  ]);
  const error=branches.error??departments.error;
  if(error)throw error;
  return {branches:branches.data??[],departments:departments.data??[]};
}
