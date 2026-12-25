import { BadRequestException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { LIST_FILTERS, ListFilter, parseListQuery } from './dto/list-projects.dto';
import { toWireStatus } from './project-status';
import { containsPattern, ProjectsListService, statusesFor } from './projects-list.service';

const DEFAULTS = { filter: 'all', q: '', page: 1, pageSize: 10 };

/** The wrong fields the query is refused for. */
function refusedFields(query: Record<string, unknown>): string[] {
  try {
    parseListQuery(query);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const { errors } = (error as BadRequestException).getResponse() as {
      errors: { field: string; reason: string }[];
    };
    return errors.map((e) => e.field);
  }
  return [];
}

describe('parseListQuery', () => {
  it('AC6: starts with every task, no search, page 1 and 10 tasks', () => {
    expect(parseListQuery({})).toEqual(DEFAULTS);
  });

  it('reads every value at its limits', () => {
    for (const filter of LIST_FILTERS) expect(parseListQuery({ filter }).filter).toBe(filter);
    expect(parseListQuery({ page: '7', pageSize: '1' })).toMatchObject({ page: 7, pageSize: 1 });
    expect(parseListQuery({ pageSize: '50' }).pageSize).toBe(50);
    expect(parseListQuery({ q: 'x'.repeat(100) }).q).toHaveLength(100);
  });

  it('AC10: ignores spaces around the search, also when counting its length', () => {
    expect(parseListQuery({ q: '  my bakery \t' }).q).toBe('my bakery');
    expect(parseListQuery({ q: '   ' }).q).toBe('');
    expect(parseListQuery({ q: ` ${'x'.repeat(100)} ` }).q).toHaveLength(100);
  });

  it.each([
    ['filter', ['unknown', '', 'ALL', 'DRAFT', 'toString', '__proto__']],
    ['page', ['0', '-1', '1.5', '', ' 1', '1e3', '0x1', 'NaN', 'Infinity', '9'.repeat(400)]],
    ['pageSize', ['0', '51', '-5', '10.0', '', 'ten', '1;DROP']],
    ['q', ['x'.repeat(101), 'a\0b']],
  ])('AC15: refuses a wrong %s and names it', (field, values) => {
    for (const value of [...values, ['a', 'b'], ['1', '1'], [], { a: '1' }, null, 5]) {
      expect([value, refusedFields({ [field]: value })]).toEqual([value, [field]]);
    }
  });

  it('AC15: names every wrong field at once, unknown fields too, and never repeats a value', () => {
    const query = {
      filter: 'secret',
      q: ['secret'],
      page: '0',
      pageSize: '51',
      clientId: 'secret',
    };
    expect(refusedFields(query).sort()).toEqual(['clientId', 'filter', 'page', 'pageSize', 'q']);
    try {
      parseListQuery(query);
    } catch (error) {
      expect(JSON.stringify((error as BadRequestException).getResponse())).not.toContain('secret');
    }
  });
});

describe('statusesFor', () => {
  it.each<[ListFilter, string[]]>([
    ['awaiting_payment', ['AWAITING_PAYMENT']],
    [
      'in_progress',
      ['AWAITING_QUOTE', 'IN_PROGRESS', 'IN_REVIEW', 'REVISION_REQUESTED', 'UNDER_REVIEW'],
    ],
    ['ready_for_approval', ['DELIVERED']],
    ['completed', ['COMPLETED']],
    ['cancelled', ['CANCELLED']],
  ])('AC7: %s', (filter, statuses) => {
    expect(statusesFor(filter).sort()).toEqual(statuses);
  });

  it('AC7: all has every status except a draft, and each has a name', () => {
    expect(statusesFor('all')).toHaveLength(9);
    expect(() => statusesFor('all').map(toWireStatus)).not.toThrow();
  });
});

describe('containsPattern', () => {
  it('AC10: keeps %, _ and \\ as plain characters', () => {
    expect(containsPattern('bakery')).toBe('%bakery%');
    expect(containsPattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });
});

describe('ProjectsListService', () => {
  const list = async (rows: unknown[], page = 1) => {
    const $queryRaw = jest
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([
        { total: 3, quotesAwaitingPayment: 1, deliveriesAwaitingApproval: 2 },
      ])
      .mockResolvedValue([]);
    const service = new ProjectsListService({ $queryRaw } as never);
    const user = { sub: 'client-1', role: Role.CLIENT, email: 'x@test.dev' };
    const query = { ...DEFAULTS, filter: 'all' as const, page };
    return { result: await service.list(user, query), $queryRaw };
  };
  const row = (id: string) => ({
    id,
    projectCode: 'AX-4B9F21',
    title: 'Bakery',
    taskCategory: null,
    status: 'UNDER_REVIEW',
    quoteAmountMinor: null,
    quoteCurrency: null,
    deadlineAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    actionRequired: false,
  });

  it('asks the database 3 times, however many tasks there are', async () => {
    expect((await list([row('a')])).$queryRaw).toHaveBeenCalledTimes(3);
    const many = await list(Array.from({ length: 50 }, (_, i) => row(String(i))));
    expect(many.$queryRaw).toHaveBeenCalledTimes(3);
    expect(many.result.items).toHaveLength(50);
  });

  it('AC14: an empty page keeps the total and does not ask about unread messages', async () => {
    const { result, $queryRaw } = await list([], 999_999_999_999_999);
    expect(result).toEqual({
      attention: { quotesAwaitingPayment: 1, deliveriesAwaitingApproval: 2 },
      items: [],
      page: 999_999_999_999_999,
      pageSize: 10,
      total: 3,
    });
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });
});
