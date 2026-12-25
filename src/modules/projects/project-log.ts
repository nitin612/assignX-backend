/**
 * The only way the projects module writes to the logs (work spec 9.4).
 *
 * A line holds the task id, the action, the time and whether it worked, nothing else.
 * Descriptions, answers, notes, cancel reasons, search text, file names and links must never
 * be passed here. The id and action are checked at run time too, so free text cannot slip in.
 */
export interface ProjectLogger {
  log(message: string): void;
  warn(message: string): void;
}

export interface ProjectLogEntry {
  /** The task's id, or null when there is no task yet (an upload, a refused create). */
  projectId: string | null;
  /** A short code such as "create", "edit", "cancel", "file.upload", "cleanup.delete". */
  action: string;
  ok: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z0-9_.-]{0,39}$/;

export function logProjectAction(logger: ProjectLogger, entry: ProjectLogEntry): void {
  const { projectId } = entry;
  const line = JSON.stringify({
    event: 'project',
    projectId: projectId === null ? null : UUID.test(projectId) ? projectId : 'invalid',
    action: ACTION.test(entry.action) ? entry.action : 'invalid',
    ok: entry.ok === true,
    at: new Date().toISOString(),
  });
  if (entry.ok === true) {
    logger.log(line);
  } else {
    logger.warn(line);
  }
}
