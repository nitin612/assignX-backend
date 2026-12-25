import { Injectable } from '@nestjs/common';
import { CurrencyCode, Prisma, ProjectStatus, TaskCategory } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { categoryRuleByCategory } from '../task-drafts/task-form.catalog';
import { ListFilter, ListProjectsQuery } from './dto/list-projects.dto';
import { QuickAction, quickAction, statusLabel, toWireStatus, WireStatus } from './project-status';
import { unreadProjectIds } from './project-unread';

export interface ProjectListItem {
  id: string;
  code: string;
  title: string;
  category: { slug: string; name: string };
  status: WireStatus;
  statusLabel: string;
  quote: { amountMinor: number; currency: CurrencyCode } | null;
  deadlineUtc: string | null;
  createdAt: string;
  updatedAt: string;
  hasUnread: boolean;
  actionRequired: boolean;
  quickAction: QuickAction;
}

export interface ProjectList {
  attention: { quotesAwaitingPayment: number; deliveriesAwaitingApproval: number };
  items: ProjectListItem[];
  page: number;
  pageSize: number;
  total: number;
}

interface ListRow {
  id: string;
  projectCode: string;
  title: string;
  taskCategory: TaskCategory | null;
  status: ProjectStatus;
  quoteAmountMinor: number | null;
  quoteCurrency: CurrencyCode | null;
  deadlineAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  actionRequired: boolean;
}

interface CountsRow {
  total: number;
  quotesAwaitingPayment: number;
  deliveriesAwaitingApproval: number;
}

/** Work spec 5.7. */
const FILTER_STATUSES: Record<Exclude<ListFilter, 'all'>, readonly WireStatus[]> = {
  awaiting_payment: ['awaiting_payment'],
  in_progress: ['awaiting_quote', 'in_progress', 'in_review'],
  ready_for_approval: ['delivered'],
  completed: ['completed'],
  cancelled: ['cancelled'],
};

/** Past this row the page is empty anyway, and the database takes no larger 4-byte number. */
const MAX_OFFSET = 2 ** 31 - 1;

/** The database statuses a filter shows. DRAFT is never one of them. */
export function statusesFor(filter: ListFilter): ProjectStatus[] {
  return Object.values(ProjectStatus).filter(
    (status) =>
      status !== ProjectStatus.DRAFT &&
      (filter === 'all' || FILTER_STATUSES[filter].includes(toWireStatus(status))),
  );
}

/** A LIKE pattern that finds the text anywhere, with `%`, `_` and `\` as plain characters. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

/** Work spec 5.4. Saved times are UTC without a zone, so the current time is made the same. */
const ACTION_REQUIRED = Prisma.sql`(
  p.status = 'DELIVERED'
  OR (p.status = 'AWAITING_PAYMENT'
    AND p.quote_amount_minor IS NOT NULL AND p.quote_currency IS NOT NULL
    AND (p.quote_expires_at IS NULL OR p.quote_expires_at > now() AT TIME ZONE 'UTC')))`;

/** The search and the filter together (work spec 5.7 to 5.11). */
function matches({ filter, q }: ListProjectsQuery): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`p.status <> 'DRAFT'`];
  if (filter !== 'all') {
    const statuses = statusesFor(filter).map((s) => Prisma.sql`${s}::"ProjectStatus"`);
    conditions.push(Prisma.sql`p.status IN (${Prisma.join(statuses)})`);
  }
  if (q !== '') {
    const pattern = containsPattern(q);
    conditions.push(Prisma.sql`(p.title ILIKE ${pattern} OR p.project_code ILIKE ${pattern})`);
  }
  return Prisma.join(conditions, ' AND ');
}

function toListItem(row: ListRow, hasUnread: boolean): ProjectListItem {
  const rule = categoryRuleByCategory(row.taskCategory ?? TaskCategory.SOMETHING_ELSE);
  return {
    id: row.id,
    code: row.projectCode,
    title: row.title,
    category: { slug: rule?.slug ?? 'other', name: rule?.label ?? 'Something Else' },
    status: toWireStatus(row.status),
    statusLabel: statusLabel(row.status),
    quote:
      row.quoteAmountMinor === null || row.quoteCurrency === null
        ? null
        : { amountMinor: row.quoteAmountMinor, currency: row.quoteCurrency },
    deadlineUtc: row.deadlineAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    hasUnread,
    actionRequired: row.actionRequired,
    quickAction: quickAction(row.status),
  };
}

@Injectable()
export class ProjectsListService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * My tasks (work spec section 5). Every query is tied to the caller's own id, whatever their
   * role, so a founder also sees only the tasks they created (1.6).
   */
  async list(user: JwtPayload, query: ListProjectsQuery): Promise<ProjectList> {
    const { page, pageSize } = query;
    const match = matches(query);
    const offset = Math.min((page - 1) * pageSize, MAX_OFFSET);

    const [rows, [counts]] = await Promise.all([
      this.prisma.$queryRaw<ListRow[]>`
        SELECT p.id, p.project_code AS "projectCode", p.title,
          p.task_category AS "taskCategory", p.status,
          p.quote_amount_minor AS "quoteAmountMinor", p.quote_currency AS "quoteCurrency",
          p.deadline_at AS "deadlineAt", p.created_at AS "createdAt", p.updated_at AS "updatedAt",
          ${ACTION_REQUIRED} AS "actionRequired"
        FROM projects p
        WHERE p.client_id = ${user.sub}::uuid AND ${match}
        ORDER BY "actionRequired" DESC, p.updated_at DESC, p.id
        LIMIT ${pageSize} OFFSET ${offset}`,
      // Only the total follows the search and the filter (work spec 5.12).
      this.prisma.$queryRaw<CountsRow[]>`
        SELECT (count(*) FILTER (WHERE ${match}))::int AS "total",
          (count(*) FILTER (WHERE p.status = 'AWAITING_PAYMENT'))::int AS "quotesAwaitingPayment",
          (count(*) FILTER (WHERE p.status = 'DELIVERED'))::int AS "deliveriesAwaitingApproval"
        FROM projects p
        WHERE p.client_id = ${user.sub}::uuid`,
    ]);
    const unread = await unreadProjectIds(
      this.prisma,
      user.sub,
      rows.map((row) => row.id),
    );

    return {
      attention: {
        quotesAwaitingPayment: counts.quotesAwaitingPayment,
        deliveriesAwaitingApproval: counts.deliveriesAwaitingApproval,
      },
      items: rows.map((row) => toListItem(row, unread.has(row.id))),
      page,
      pageSize,
      total: counts.total,
    };
  }
}
