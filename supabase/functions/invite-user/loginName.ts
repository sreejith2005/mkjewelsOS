export function employeeLoginName(firstName: string, lastName: string | null): string {
  const parts = [firstName, lastName].join(" ").trim().split(/\s+/);
  const name = parts.length > 1 ? parts[0] + parts[parts.length - 1] : parts[0];
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}
