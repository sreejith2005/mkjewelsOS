import { PerformanceDashboard } from "./performance/PerformanceDashboard";

/** The last part of Home, and /dashboard for people without Home: the person's own performance, nobody else's. */
export function DashboardView() {
  return <PerformanceDashboard mode="me" />;
}
