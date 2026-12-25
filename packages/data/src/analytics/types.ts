export type HomeTask={id:string;title:string;task_type:string;priority:"high"|"medium"|"low";status:string;due_at:string;overdue:boolean;checklist_completion:number|null};
export type HomeFms={record_name?:string|null;record_name_generic?:boolean;stage_id:string;instance_id:string;form_template_id:string|null;form_name:string|null;reference_number:string;instance_title:string;stage_name:string;status:string;planned_datetime:string|null;sla_breached:boolean};
export type HomeFmsStarter={id:string;fms_flow_id:string;form_template_id:string;form_name:string;flow_name:string;stage_name:string;assigned_at:string};
export type HomeForm={task_id:string;form_template_id:string;form_name:string;task_title:string;due_at:string};
export type HomeFollowup={id:string;client_id:string;subject:string|null;due_date:string;status:string;overdue:boolean};
export type HomeActivity={id:string;action:string;module:string;created_at:string};
export type HomeSummary={generated_at:string;tenant_local_date:string;timezone:string;profile:{id:string;name:string;role:string;branch_id:string;branch_name:string|null;department_id:string;department_name:string|null;working_status:string};tasks:HomeTask[];fms_stages:HomeFms[];fms_starters:HomeFmsStarter[];forms_awaiting_submission:HomeForm[];crm_followups:HomeFollowup[];unread_notifications:number;availability_status:string|null;recent_activity:HomeActivity[];quick_actions:string[]};
export type DashboardPayload={generated_at:string;freshness:"live";context:{timezone:string;local_start:string;local_end_exclusive:string;branch_id:string|null;department_id:string|null};metrics:Record<string,number|null>;previous:Record<string,number|null>;task_completion_trend:Array<{local_date:string;completed:number}>;task_status_distribution:Record<string,number>};
export type ProgressCounts={assigned:number;completed:number;remaining:number;overdue:number;on_time_completed?:number};
export type EmployeeProgressRow=ProgressCounts&{user_profile_id:string;employee_name:string;branch_id:string;branch_name:string;department_id:string|null;department_name:string|null};
export type DepartmentProgressRow=ProgressCounts&{department_id:string;department_name:string};
export type BranchProgressRow=ProgressCounts&{branch_id:string;branch_name:string};
/** The same assignments added up once (0618). `unique_tasks` counts a shared task once; every other figure counts one person on one task. */
export type ProgressSummary={assigned:number;unique_tasks:number;on_time:number;late:number;completed_untimed:number;pending:number;in_progress:number;overdue:number};
export type EmployeeProgress={employees:EmployeeProgressRow[];departments:DepartmentProgressRow[];branches:BranchProgressRow[];summary?:ProgressSummary;as_of?:string;statistics_since?:string|null};
