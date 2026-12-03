export async function prepareRecurringTasksThenLoad<T>(
  prepare: () => Promise<{ created?: number } | void>,
  load: () => Promise<T>,
  onRecurringTasksCreated?: (tasks: T) => void | Promise<void>,
  isCurrent = () => true,
): Promise<T> {
  const initialTasks = await load();
  // Finish the visible read before starting a write that can compete with it.
  // Reload only when the catch-up creates a due occurrence.
  if (!isCurrent()) return initialTasks;
  void prepare().then(async (outcome) => {
    if (outcome?.created && onRecurringTasksCreated && isCurrent()) await onRecurringTasksCreated(await load());
  }).catch(() => undefined);
  return initialTasks;
}
