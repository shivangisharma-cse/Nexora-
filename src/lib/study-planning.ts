export interface DeadlineTask {
  id: string;
  title: string;
  due_date: string | null;
  priority: string;
  status: string;
}

export type WorkloadLevel = "clear" | "green" | "yellow" | "red";

export interface DeadlineConflict<T extends DeadlineTask = DeadlineTask> {
  date: string;
  tasks: T[];
}

export interface WorkloadDay<T extends DeadlineTask = DeadlineTask> {
  date: string;
  tasks: T[];
  level: WorkloadLevel;
}

export function getWorkloadLevel(taskCount: number): WorkloadLevel {
  if (taskCount < 1) return "clear";
  if (taskCount === 1) return "green";
  if (taskCount === 2) return "yellow";
  return "red";
}

export function findDeadlineConflicts<T extends DeadlineTask>(tasks: T[]): DeadlineConflict<T>[] {
  const grouped = new Map<string, T[]>();
  for (const task of tasks) {
    if (task.status === "completed" || !task.due_date) continue;
    const sameDay = grouped.get(task.due_date) ?? [];
    sameDay.push(task);
    grouped.set(task.due_date, sameDay);
  }
  return [...grouped.entries()]
    .filter(([, sameDay]) => sameDay.length >= 2)
    .map(([date, sameDay]) => ({ date, tasks: sortRecommendedTasks(sameDay) }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

export function getUrgentTasks<T extends DeadlineTask>(tasks: T[], today: string): T[] {
  return sortRecommendedTasks(tasks.filter((task) =>
    task.status !== "completed" && Boolean(task.due_date && task.due_date <= today),
  ));
}

export function sortRecommendedTasks<T extends DeadlineTask>(tasks: T[]): T[] {
  const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
  return [...tasks].sort((left, right) => {
    const dateOrder = (left.due_date ?? "9999-12-31").localeCompare(right.due_date ?? "9999-12-31");
    if (dateOrder !== 0) return dateOrder;
    return (priorityOrder[left.priority] ?? 3) - (priorityOrder[right.priority] ?? 3);
  });
}

function addIsoDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function getUpcomingWorkload<T extends DeadlineTask>(tasks: T[], startDate: string, dayCount = 14): WorkloadDay<T>[] {
  return Array.from({ length: dayCount }, (_, index) => {
    const date = addIsoDays(startDate, index);
    const dueTasks = sortRecommendedTasks(tasks.filter((task) => task.status !== "completed" && task.due_date === date));
    return { date, tasks: dueTasks, level: getWorkloadLevel(dueTasks.length) };
  });
}