// Types for the Gantt screens (timeline, calendar and workload views).
// Dates are 'YYYY-MM-DD' text; ids are text even though the backend uses numbers.

export type GanttPriority = 'low' | 'medium' | 'high' | 'milestone';

/** A task as the Gantt screens use it (mapped from a backend task by ganttClient). */
export interface GanttScheduleItem {
  id: string;
  title: string;
  /** Name of the team member the task is assigned to. */
  resource: string;
  owner_image: string;
  project_id: string;
  parent_id: string;
  start_date: string;
  end_date: string;
  priority: GanttPriority | string;
  progress: number;
  description: string;
  /** Ids of the tasks this task waits for. */
  depends_on: string[];
}

/** A Gantt project (a group of tasks with an owner and a date range). */
export interface GanttProject {
  id: string;
  title: string;
  owner: string;
  owner_image: string;
  start_date: string;
  end_date: string;
  description: string;
}

/** One entry of the task tree: a project or a task, with the fields both share. */
export interface GanttNode {
  /** 'p:<id>' for a project, 't:<id>' for a task. */
  key: string;
  id: string;
  kind: 'project' | 'task';
  depth: number;
  title: string;
  owner: string;
  owner_image: string;
  start_date: string;
  end_date: string;
  priority: GanttPriority | string;
  progress: number;
  description: string;
  project_id: string;
  parent_id: string;
  depends_on: string[];
}

/** A visible row of the sidebar and timeline: a node with its rolled-up dates and expand state. */
export interface GanttRow {
  key: string;
  id: string;
  kind: 'project' | 'task';
  depth: number;
  title: string;
  owner: string;
  owner_image: string;
  start_date: string;
  end_date: string;
  priority: GanttPriority | string;
  progress: number;
  depends_on: string[];
  isSummary: boolean;
  hasChildren: boolean;
  isExpanded: boolean;
  childCount: number;
}

/** A task row from GET /api/tasks/gantt. */
export interface GanttTaskRecord {
  id: number | string;
  title: string;
  assigned_to_first_name?: string | null;
  assigned_to_last_name?: string | null;
  gantt_project_id?: number | string | null;
  parent_task_id?: number | string | null;
  start_date?: string | null;
  due_date?: string | null;
  created_date?: string | null;
  priority?: string | null;
  progress?: number | string | null;
  description?: string | null;
  depends_on?: Array<number | string> | null;
}

/** A project row from GET /api/gantt/projects. */
export interface GanttProjectRecord {
  id: number | string;
  title: string;
  owner_first_name?: string | null;
  owner_last_name?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
}
