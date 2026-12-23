/**
 * The only way task-drafts code writes to the logs (spec 8.6 and 8.7).
 *
 * A line holds the draft id, the action, the time and whether it worked, nothing else.
 * The draft key, description, answers, notes, file names and file contents must never be
 * passed here. The action and id are checked at run time too, so free text cannot slip in.
 */
export interface DraftLogger {
  log(message: string): void;
  warn(message: string): void;
}

export interface DraftLogEntry {
  /** The draft's id, or null when no draft was found or created. */
  draftId: string | null;
  /** A short code such as "create", "update", "file.add", "submit", "cleanup.delete". */
  action: string;
  ok: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z0-9_.-]{0,39}$/;

export function logDraftAction(logger: DraftLogger, entry: DraftLogEntry): void {
  const line = JSON.stringify({
    event: 'task_draft',
    draftId: entry.draftId === null ? null : UUID.test(entry.draftId) ? entry.draftId : 'invalid',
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
