import { BadRequestException } from '@nestjs/common';
import { ProjectUrgency, TaskCategory, TaskDraft, TaskTiming } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma/prisma.service';
import { DraftIdentityService } from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';
import { DraftsService } from './drafts.service';
import { stepToShow, toDraftResponse } from './dto/draft.dto';

const draft = (over: Partial<TaskDraft> = {}): TaskDraft => ({
  id: '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
  keyHash: 'h',
  clientId: null,
  category: TaskCategory.CREATIVE_MEDIA,
  description: 'Edit my wedding video',
  answers: { mediaKind: 'Video editing' },
  extraNotes: null,
  timing: TaskTiming.TWO_TO_THREE_DAYS,
  customDate: new Date('2027-01-15T00:00:00Z'),
  urgency: ProjectUrgency.EXPRESS,
  termsAcceptedAt: null,
  termsVersion: null,
  refundPolicyVersion: null,
  step: 3,
  submittedAt: null,
  submittedProjectId: null,
  createdAt: new Date('2026-12-23T10:00:00Z'),
  lastChangedAt: new Date('2026-12-23T11:00:00Z'),
  ...over,
});

async function errorsOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return ((e as BadRequestException).getResponse() as { errors: { field: string }[] }).errors.map(
      (x) => x.field,
    );
  }
  throw new Error('expected a 400');
}

describe('draft response (dto)', () => {
  it('AC7 (3.6): a guest at step 6 comes back at step 5; a signed-in client at 5 or 6 comes back at 4', () => {
    expect([1, 2, 3, 4, 5, 6].map((s) => stepToShow(s, false))).toEqual([1, 2, 3, 4, 5, 5]);
    expect([1, 2, 3, 4, 5, 6].map((s) => stepToShow(s, true))).toEqual([1, 2, 3, 4, 4, 4]);
  });

  it("AC4 (3.3): uses the form's own names and lists the files", () => {
    const res = toDraftResponse(
      draft(),
      [
        {
          id: 'f1',
          draftId: 'd',
          fileName: 'brief.pdf',
          fileType: 'application/pdf',
          sizeBytes: 10,
          storageKey: 'task-drafts/x/y.pdf',
          createdAt: new Date('2026-12-23T10:30:00Z'),
        },
      ],
      false,
    );
    expect(res).toMatchObject({
      category: 'creative',
      timing: '2_3_days',
      urgency: 'express',
      customDate: '2027-01-15',
      step: 3,
      agreement: { accepted: false, acceptedAt: null },
      files: [
        {
          id: 'f1',
          name: 'brief.pdf',
          type: 'application/pdf',
          sizeBytes: 10,
          addedAt: '2026-12-23T10:30:00.000Z',
        },
      ],
      lastChangedAt: '2026-12-23T11:00:00.000Z',
    });
    expect(JSON.stringify(res)).not.toContain('storage');
  });

  it('AC17 (4.4): never shows a price or surcharge', () => {
    for (const urgency of Object.values(ProjectUrgency)) {
      const text = JSON.stringify(toDraftResponse(draft({ urgency }), [], true)).toLowerCase();
      for (const word of ['price', 'surcharge', 'amount', 'fee', 'cost', 'budget']) {
        expect(text).not.toContain(word);
      }
    }
  });
});

describe('DraftsService: start checks (no database needed)', () => {
  const identity = { findCurrent: jest.fn() } as unknown as DraftIdentityService;
  const service = new DraftsService({} as PrismaService, identity, {} as DraftStorageService);
  const res = {} as Response;

  it('AC2 (3.1): refuses a description of only spaces', async () => {
    expect(await errorsOf(service.start({}, { description: '    ' }, res))).toEqual([
      'description',
    ]);
  });

  it('AC2 (3.1): needs a description, a category, or both', async () => {
    expect(await errorsOf(service.start({}, {}, res))).toEqual(['description']);
  });

  it('refuses other fields, a wrong category and contact details when starting', async () => {
    expect(
      await errorsOf(service.start({}, { category: 'cooking', email: 'a@b.com', step: 2 }, res)),
    ).toEqual(['email', 'step', 'category']);
  });

  it('refuses a body that is not an object', async () => {
    expect(await errorsOf(service.start({}, ['x'], res))).toEqual(['body']);
  });
});
