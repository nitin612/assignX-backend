import { ProjectUrgency, TaskCategory, TaskTiming } from '@prisma/client';
import {
  TASK_CATEGORIES,
  TIMING_BY_FORM_VALUE,
  URGENCY_BY_FORM_VALUE,
  categoryRuleBySlug,
  formValueForTiming,
  formValueForUrgency,
} from './task-form.catalog';
import { DraftValues, FieldError, checkDraftChange, checkForSubmit } from './task-form.validator';

const fields = (errors: FieldError[]) => errors.map((e) => e.field).sort();
const reasonFor = (errors: FieldError[], field: string) =>
  errors.find((e) => e.field === field)?.reason;

const NOW = new Date('2026-12-23T10:00:00Z');
const text = (n: number) => 'a'.repeat(n);

/** A draft that passes the submit check: Writing & Content with every required answer. */
function validDraft(over: Partial<DraftValues> = {}): DraftValues {
  return {
    category: TaskCategory.WRITING_CONTENT,
    description: text(30),
    answers: { writingKind: 'Script', audience: 'Founders', tone: 'Formal' },
    extraNotes: null,
    timing: TaskTiming.NO_FIXED_DEADLINE,
    customDate: null,
    urgency: ProjectUrgency.STANDARD,
    termsAcceptedAt: new Date('2026-12-23T09:00:00Z'),
    ...over,
  };
}

/**
 * Spec 5.1, written out independently of the catalogue so a drift from the spec fails.
 * [key, label, kind, required, options or max length]
 */
type Row = [string, string, string, boolean, readonly string[] | number | null];
const YN = ['Yes', 'No'];
const YNS = ['Yes', 'No', 'Not sure'];
const SPEC_5_1: Record<string, { label: string; enum: TaskCategory; rows: Row[] }> = {
  writing: {
    label: 'Writing & Content',
    enum: TaskCategory.WRITING_CONTENT,
    rows: [
      [
        'writingKind',
        'What kind of writing',
        'oneOf',
        true,
        [
          'Blog or article',
          'Website copy',
          'Ad or sales copy',
          'Script',
          'Ghostwriting',
          'Product descriptions',
          'Technical documentation',
          'Editing or proofreading',
          'Other',
        ],
      ],
      ['wordCount', 'Approximate word count', 'number', false, null],
      ['audience', 'Who is the audience', 'text', true, 300],
      [
        'tone',
        'Tone',
        'oneOf',
        true,
        ['Formal', 'Conversational', 'Technical', 'Persuasive', 'Playful', 'Not sure'],
      ],
      ['brandVoiceGuide', 'Do you have a brand voice guide', 'oneOf', false, YN],
      ['keywords', 'Keywords or SEO targets', 'text', false, 300],
      [
        'outputFormat',
        'Do you need this in a specific format',
        'oneOf',
        false,
        ['Google Doc', 'Word', 'Markdown', 'Direct to CMS', 'Not fussed'],
      ],
    ],
  },
  design: {
    label: 'Design',
    enum: TaskCategory.DESIGN,
    rows: [
      [
        'designKind',
        'What are we designing',
        'oneOf',
        true,
        [
          'Logo',
          'Full brand identity',
          'Social media graphics',
          'Website or app UI',
          'Print material',
          'Packaging',
          'Presentation',
          'Illustration',
          'Other',
        ],
      ],
      ['deliverableCount', 'How many deliverables', 'number', true, null],
      ['dimensions', 'Dimensions or format needed', 'text', false, 300],
      [
        'brandAssets',
        'Do you have brand assets',
        'oneOf',
        true,
        ['Full brand guide', 'Logo only', 'Colours only', 'Nothing yet'],
      ],
      ['styleReferences', 'Any styles or references you like', 'text', false, 1000],
      ['editableSourceFiles', 'Do you need editable source files', 'oneOf', true, YNS],
      [
        'outputFormats',
        'Output formats required',
        'anyOf',
        false,
        ['PNG', 'JPG', 'SVG', 'PDF', 'Figma', 'AI', 'PSD', 'Not sure'],
      ],
    ],
  },
  creative: {
    label: 'Creative & Media',
    enum: TaskCategory.CREATIVE_MEDIA,
    rows: [
      [
        'mediaKind',
        'What kind of media work',
        'oneOf',
        true,
        [
          'Video editing',
          'Motion graphics',
          'Audio or podcast editing',
          'Photo retouching',
          'Social media video',
          'Subtitles',
          'Other',
        ],
      ],
      [
        'rawFootage',
        'Do you have the raw footage or audio',
        'oneOf',
        true,
        ['Yes', 'No, we need to source it'],
      ],
      ['rawFootage__link', 'Link to the raw footage or audio', 'text', false, 2000],
      ['finalLength', 'Approximate final length', 'text', false, 200],
      [
        'aspectRatio',
        'Aspect ratio or platform',
        'anyOf',
        false,
        ['16:9', '9:16', '1:1', 'YouTube', 'Instagram', 'TikTok', 'LinkedIn', 'Other'],
      ],
      ['stockNeeded', 'Do you need music or stock footage sourced', 'oneOf', true, YNS],
      ['referenceVideos', 'Any reference videos', 'text', false, 400],
    ],
  },
  it: {
    label: 'IT & Software',
    enum: TaskCategory.IT_SOFTWARE,
    rows: [
      [
        'itKind',
        'What kind of work',
        'oneOf',
        true,
        [
          'New website',
          'New app',
          'New feature',
          'Bug fix',
          'Integration',
          'Script or automation',
          'Database work',
          'QA and testing',
          'Other',
        ],
      ],
      ['existingCodebase', 'Is there an existing codebase', 'oneOf', true, YN],
      ['techStack', 'Tech stack if known', 'text', false, 300],
      ['repoUrl', 'Repository or documentation link', 'link', false, null],
      ['systemAccess', 'Will access to your systems be required', 'oneOf', true, YNS],
      ['deploymentTarget', 'Where should this be deployed', 'text', false, 300],
    ],
  },
  ai: {
    label: 'AI Agents & Automations',
    enum: TaskCategory.AI_AUTOMATION,
    rows: [
      ['automationGoal', 'What do you want automated or built', 'text', true, 1500],
      ['connectedTools', 'What tools does this need to connect to', 'text', false, 300],
      ['apiAccess', 'Do you have accounts and API access for those tools', 'oneOf', true, YNS],
      [
        'runFrequency',
        'Roughly how often will this run',
        'oneOf',
        false,
        ['Continuously', 'Daily', 'Weekly', 'On demand', 'Not sure'],
      ],
      [
        'maintainer',
        'Who will use or maintain it',
        'oneOf',
        false,
        ['Just me', 'My team', 'Our customers', 'Not sure'],
      ],
      ['handoverTraining', 'Do you need documentation or handover training', 'oneOf', false, YN],
    ],
  },
  marketing: {
    label: 'Marketing',
    enum: TaskCategory.MARKETING,
    rows: [
      [
        'marketingAreas',
        'What do you need help with',
        'anyOf',
        true,
        [
          'SEO',
          'Paid advertising',
          'Social media',
          'Email marketing',
          'Content strategy',
          'Brand strategy',
          'Influencer marketing',
          'Other',
        ],
      ],
      [
        'marketingGoal',
        'What is the goal',
        'oneOf',
        true,
        [
          'More traffic',
          'More leads',
          'More sales',
          'Brand awareness',
          'Launch a product',
          'Other',
        ],
      ],
      ['websiteLink', 'Website or brand link', 'link', false, null],
      ['targetAudience', 'Who are you trying to reach', 'text', true, 300],
      [
        'engagementType',
        'Is this a one-off or ongoing',
        'oneOf',
        true,
        ['One-off', 'Ongoing', 'Not sure'],
      ],
      ['existingAnalytics', 'Do you have existing analytics or ad accounts', 'oneOf', false, YN],
      ['competitors', 'Any competitors we should look at', 'text', false, 300],
    ],
  },
  research: {
    label: 'Research & Business',
    enum: TaskCategory.RESEARCH_BUSINESS,
    rows: [
      [
        'researchKind',
        'What kind of work',
        'oneOf',
        true,
        [
          'Market research',
          'Competitor analysis',
          'Business plan',
          'Financial model',
          'Data analysis',
          'Pitch deck',
          'Report',
          'Other',
        ],
      ],
      ['decisionInformed', 'What decision will this inform', 'text', true, 300],
      ['industryMarket', 'Industry or market', 'text', true, 250],
      ['geographicScope', 'Geographic scope', 'text', false, 200],
      [
        'outputFormat',
        'Output format',
        'oneOf',
        true,
        ['Report', 'Presentation', 'Spreadsheet', 'Written summary', 'Other'],
      ],
      ['existingData', 'Do you have existing data to work from', 'oneOf', false, YN],
    ],
  },
  other: { label: 'Something Else', enum: TaskCategory.SOMETHING_ELSE, rows: [] },
};

describe('task form catalogue', () => {
  it('AC4 (5.1): has exactly the 8 categories of the spec, each mapped to its own TaskCategory', () => {
    expect(TASK_CATEGORIES.map((c) => c.slug)).toEqual(Object.keys(SPEC_5_1));
    expect(new Set(TASK_CATEGORIES.map((c) => c.category)).size).toBe(8);
    expect(TASK_CATEGORIES.map((c) => c.category).sort()).toEqual(
      Object.values(TaskCategory).sort(),
    );
  });

  it.each(Object.entries(SPEC_5_1))(
    'AC4 (5.1): %s has exactly the questions, options, limits and required marks of the spec',
    (slug, spec) => {
      const rule = categoryRuleBySlug(slug)!;
      expect(rule.label).toBe(spec.label);
      expect(rule.category).toBe(spec.enum);
      const actual = rule.questions.map((q): Row => [
        q.key,
        q.label,
        q.kind,
        q.required,
        q.options ?? q.maxLength ?? null,
      ]);
      expect(actual).toEqual(spec.rows);
    },
  );

  it('AC4 (5.1): "Something Else" has no questions and needs a 50 character description', () => {
    const other = categoryRuleBySlug('other')!;
    expect(other.questions).toHaveLength(0);
    expect(other.descriptionMinLength).toBe(50);
  });

  it('maps every form value for timing and urgency both ways', () => {
    expect(Object.values(TIMING_BY_FORM_VALUE).sort()).toEqual(Object.values(TaskTiming).sort());
    expect(Object.values(URGENCY_BY_FORM_VALUE).sort()).toEqual(
      Object.values(ProjectUrgency).sort(),
    );
    for (const t of Object.values(TaskTiming))
      expect(TIMING_BY_FORM_VALUE[formValueForTiming(t)]).toBe(t);
    for (const u of Object.values(ProjectUrgency))
      expect(URGENCY_BY_FORM_VALUE[formValueForUrgency(u)]).toBe(u);
  });
});

describe('checkDraftChange (while saving)', () => {
  it('accepts an empty change, and a change that clears fields', () => {
    expect(checkDraftChange(null, {})).toEqual([]);
    expect(
      checkDraftChange(TaskCategory.DESIGN, {
        description: null,
        extraNotes: '',
        customDate: null,
        category: null,
        answers: {},
      }),
    ).toEqual([]);
  });

  it("AC9 (5.6): accepts the form's own category, question, timing and urgency names", () => {
    const errors = checkDraftChange(null, {
      step: 2,
      category: 'creative',
      description: 'Edit my video',
      answers: {
        mediaKind: 'Video editing',
        rawFootage: 'Yes',
        rawFootage__link: 'https://drive.example.com/x',
        aspectRatio: ['9:16', 'Instagram'],
        stockNeeded: 'Not sure',
      },
      extraNotes: 'Thanks',
      timing: '2_3_days',
      urgency: 'express',
      customDate: '2027-01-15',
      agreement: { accepted: true, termsVersion: '2026-12', refundPolicyVersion: '2026-12' },
    });
    expect(errors).toEqual([]);
  });

  it('AC9 (5.6): accepts every category slug of the form', () => {
    for (const slug of [
      'writing',
      'design',
      'creative',
      'it',
      'ai',
      'marketing',
      'research',
      'other',
    ]) {
      expect(checkDraftChange(null, { category: slug })).toEqual([]);
    }
  });

  it('does not require answers, a description or the agreement while saving (3.8)', () => {
    expect(checkDraftChange(TaskCategory.MARKETING, { answers: { competitors: 'Acme' } })).toEqual(
      [],
    );
  });

  it('AC2 (4.2): counts text lengths after trimming spaces at the start and end', () => {
    expect(
      checkDraftChange(TaskCategory.WRITING_CONTENT, {
        answers: { audience: `   ${text(300)}   ` },
      }),
    ).toEqual([]);
    expect(checkDraftChange(null, { description: `  ${text(3000)}  ` })).toEqual([]);
    expect(checkDraftChange(null, { extraNotes: `  ${text(1000)}  ` })).toEqual([]);
  });

  it('AC5 (5.2): "Text, N" allows N characters and refuses N + 1', () => {
    const ok = checkDraftChange(TaskCategory.RESEARCH_BUSINESS, {
      answers: { industryMarket: text(250), geographicScope: text(200) },
    });
    expect(ok).toEqual([]);
    const tooLong = checkDraftChange(TaskCategory.RESEARCH_BUSINESS, {
      answers: { industryMarket: text(251), geographicScope: text(201) },
    });
    expect(fields(tooLong)).toEqual(['answers.geographicScope', 'answers.industryMarket']);
    expect(reasonFor(tooLong, 'answers.industryMarket')).toBe('must be at most 250 characters');
  });

  it('AC5 (4.1): refuses a description over 3,000 and extra notes over 1,000 characters', () => {
    const errors = checkDraftChange(null, { description: text(3001), extraNotes: text(1001) });
    expect(fields(errors)).toEqual(['description', 'extraNotes']);
  });

  it('AC6 (5.3): does not check the number range while saving', () => {
    expect(checkDraftChange(TaskCategory.DESIGN, { answers: { deliverableCount: 0 } })).toEqual([]);
    expect(
      checkDraftChange(TaskCategory.DESIGN, { answers: { deliverableCount: '5000000' } }),
    ).toEqual([]);
  });

  it('AC7 (5.4): does not check the link format while saving, but does check its length', () => {
    expect(
      checkDraftChange(TaskCategory.IT_SOFTWARE, { answers: { repoUrl: 'github.com/acme' } }),
    ).toEqual([]);
    const errors = checkDraftChange(TaskCategory.IT_SOFTWARE, {
      answers: { repoUrl: `https://${text(1993)}` },
    });
    expect(fields(errors)).toEqual(['answers.repoUrl']);
  });

  describe('AC10 (5.7): each field takes only its own kind of value', () => {
    it('text questions take text', () => {
      const errors = checkDraftChange(TaskCategory.WRITING_CONTENT, {
        answers: { audience: ['Founders'] },
      });
      expect(errors).toEqual([{ field: 'answers.audience', reason: 'must be text' }]);
    });

    it('"One of" questions take one option from the list', () => {
      expect(
        checkDraftChange(TaskCategory.WRITING_CONTENT, { answers: { tone: 'Formal' } }),
      ).toEqual([]);
      const errors = checkDraftChange(TaskCategory.WRITING_CONTENT, {
        answers: { tone: 'Angry', writingKind: ['Script'] },
      });
      expect(fields(errors)).toEqual(['answers.tone', 'answers.writingKind']);
    });

    it('Yes / No questions take the text the form sends', () => {
      expect(
        checkDraftChange(TaskCategory.IT_SOFTWARE, { answers: { existingCodebase: 'No' } }),
      ).toEqual([]);
      expect(
        fields(checkDraftChange(TaskCategory.IT_SOFTWARE, { answers: { existingCodebase: true } })),
      ).toEqual(['answers.existingCodebase']);
      expect(
        fields(
          checkDraftChange(TaskCategory.IT_SOFTWARE, { answers: { existingCodebase: 'Not sure' } }),
        ),
      ).toEqual(['answers.existingCodebase']);
    });

    it('"Any of" questions take a list of options without repeats', () => {
      expect(
        checkDraftChange(TaskCategory.DESIGN, { answers: { outputFormats: ['PNG', 'SVG'] } }),
      ).toEqual([]);
      expect(
        reasonFor(
          checkDraftChange(TaskCategory.DESIGN, { answers: { outputFormats: 'PNG' } }),
          'answers.outputFormats',
        ),
      ).toBe('must be a list of options');
      expect(
        reasonFor(
          checkDraftChange(TaskCategory.DESIGN, { answers: { outputFormats: ['PNG', 'GIF'] } }),
          'answers.outputFormats',
        ),
      ).toContain('must only contain');
      expect(
        reasonFor(
          checkDraftChange(TaskCategory.DESIGN, { answers: { outputFormats: ['PNG', 'PNG'] } }),
          'answers.outputFormats',
        ),
      ).toBe('must not repeat an option');
    });

    it('Number questions take a number or the same number written as text', () => {
      expect(
        checkDraftChange(TaskCategory.WRITING_CONTENT, { answers: { wordCount: 1200 } }),
      ).toEqual([]);
      expect(
        checkDraftChange(TaskCategory.WRITING_CONTENT, { answers: { wordCount: '1200' } }),
      ).toEqual([]);
      expect(
        fields(checkDraftChange(TaskCategory.WRITING_CONTENT, { answers: { wordCount: [1200] } })),
      ).toEqual(['answers.wordCount']);
      expect(
        fields(checkDraftChange(TaskCategory.WRITING_CONTENT, { answers: { wordCount: true } })),
      ).toEqual(['answers.wordCount']);
    });

    it('the agreement takes true or false', () => {
      expect(checkDraftChange(null, { agreement: { accepted: false } })).toEqual([]);
      expect(checkDraftChange(null, { agreement: { accepted: 'yes' } })).toEqual([
        { field: 'agreement.accepted', reason: 'must be true or false' },
      ]);
      expect(fields(checkDraftChange(null, { agreement: true }))).toEqual(['agreement']);
    });

    it('the custom date takes a real date written as YYYY-MM-DD', () => {
      expect(checkDraftChange(null, { customDate: '2028-02-29' })).toEqual([]);
      for (const bad of ['2027-02-29', '2027-13-01', '15/01/2027', '2027-1-5', 20270115]) {
        expect(fields(checkDraftChange(null, { customDate: bad }))).toEqual(['customDate']);
      }
    });

    it('category, timing and urgency take only their listed values', () => {
      const errors = checkDraftChange(null, {
        category: 'WRITING_CONTENT',
        timing: 'tomorrow',
        urgency: 'URGENT',
      });
      expect(fields(errors)).toEqual(['category', 'timing', 'urgency']);
    });

    it('text fields of the draft take text', () => {
      expect(fields(checkDraftChange(null, { description: 42, extraNotes: { a: 1 } }))).toEqual([
        'description',
        'extraNotes',
      ]);
    });

    it('answers must be an object keyed by question', () => {
      expect(fields(checkDraftChange(TaskCategory.DESIGN, { answers: ['Logo'] }))).toEqual([
        'answers',
      ]);
    });
  });

  it('AC11 (5.8): refuses an answer to a question from another category, naming it', () => {
    const errors = checkDraftChange(TaskCategory.WRITING_CONTENT, {
      answers: { designKind: 'Logo', tone: 'Formal' },
    });
    expect(errors).toEqual([
      { field: 'answers.designKind', reason: 'is not a question for Writing & Content' },
    ]);
  });

  it('AC11 (5.8): checks answers against the category sent in the same change', () => {
    const errors = checkDraftChange(TaskCategory.WRITING_CONTENT, {
      category: 'design',
      answers: { designKind: 'Logo', tone: 'Formal' },
    });
    expect(errors).toEqual([{ field: 'answers.tone', reason: 'is not a question for Design' }]);
  });

  it('AC11 (5.8): refuses answers when the draft has no category yet', () => {
    expect(checkDraftChange(null, { answers: { tone: 'Formal' } })).toEqual([
      { field: 'answers.tone', reason: 'choose a category before answering its questions' },
    ]);
  });

  it('AC12 (5.9): refuses a field that is not in the spec, naming it', () => {
    const errors = checkDraftChange(null, { email: 'a@b.com', phone: '123', budget: 5 });
    expect(fields(errors)).toEqual(['budget', 'email', 'phone']);
    expect(reasonFor(errors, 'email')).toBe('is not a field of the task form');
  });

  it('AC12 (5.9): refuses an unknown question and an unknown agreement field', () => {
    const errors = checkDraftChange(TaskCategory.DESIGN, {
      answers: { favouriteColour: 'blue' },
      agreement: { accepted: true, signature: 'x' },
    });
    expect(errors).toEqual([
      { field: 'agreement.signature', reason: 'is not a field of the agreement' },
      { field: 'answers.favouriteColour', reason: 'is not a question on the form' },
    ]);
  });

  it('returns every error, not just the first one', () => {
    const errors = checkDraftChange(TaskCategory.DESIGN, {
      description: text(3001),
      urgency: 'soon',
      customDate: 'tomorrow',
      answers: { designKind: 'Car', outputFormats: 'PNG', tone: 'Formal' },
      name: 'Asha',
    });
    expect(fields(errors)).toEqual([
      'answers.designKind',
      'answers.outputFormats',
      'answers.tone',
      'customDate',
      'description',
      'name',
      'urgency',
    ]);
  });
});

describe('checkForSubmit (before the draft becomes a task)', () => {
  it('accepts a complete draft', () => {
    expect(checkForSubmit(validDraft(), NOW)).toEqual([]);
  });

  it('AC1 (4.1): category, description, timing, urgency and the agreement are required', () => {
    const errors = checkForSubmit(
      validDraft({
        category: null,
        description: null,
        timing: null,
        urgency: null,
        termsAcceptedAt: null,
        answers: {},
      }),
      NOW,
    );
    expect(fields(errors)).toEqual(['agreement', 'category', 'description', 'timing', 'urgency']);
  });

  it('AC1 (4.1): extra notes is at most 1,000 characters', () => {
    expect(checkForSubmit(validDraft({ extraNotes: text(1000) }), NOW)).toEqual([]);
    expect(fields(checkForSubmit(validDraft({ extraNotes: text(1001) }), NOW))).toEqual([
      'extraNotes',
    ]);
  });

  it('AC1 (4.1): a custom date is required only for "Custom date"', () => {
    expect(
      checkForSubmit(validDraft({ timing: TaskTiming.WITHIN_A_WEEK, customDate: null }), NOW),
    ).toEqual([]);
    expect(
      checkForSubmit(validDraft({ timing: TaskTiming.CUSTOM_DATE, customDate: null }), NOW),
    ).toEqual([{ field: 'customDate', reason: 'is required when the timing is a custom date' }]);
    expect(
      checkForSubmit(validDraft({ timing: TaskTiming.CUSTOM_DATE, customDate: '2027-01-10' }), NOW),
    ).toEqual([]);
  });

  it('AC1 (4.1): the description needs 30 to 3,000 characters', () => {
    expect(checkForSubmit(validDraft({ description: text(3000) }), NOW)).toEqual([]);
    expect(
      reasonFor(checkForSubmit(validDraft({ description: text(29) }), NOW), 'description'),
    ).toBe('must be 30 to 3,000 characters');
    expect(fields(checkForSubmit(validDraft({ description: text(3001) }), NOW))).toEqual([
      'description',
    ]);
  });

  it('AC2 (4.2): "  abc  " counts as 3 characters', () => {
    const padded = `   ${text(29)}   `; // 35 characters, 29 after trimming
    expect(fields(checkForSubmit(validDraft({ description: padded }), NOW))).toEqual([
      'description',
    ]);
    expect(checkForSubmit(validDraft({ description: `   ${text(30)}   ` }), NOW)).toEqual([]);
    expect(
      reasonFor(checkForSubmit(validDraft({ description: '     ' }), NOW), 'description'),
    ).toBe('is required');
  });

  describe('AC3 (4.5): a custom date is past only when that day has ended everywhere', () => {
    const draftFor = (customDate: string | Date) =>
      validDraft({ timing: TaskTiming.CUSTOM_DATE, customDate });

    it('accepts yesterday (UTC) while it is still yesterday at UTC-12', () => {
      // 2026-12-22 ends at UTC-12 on 2026-12-23 12:00 UTC.
      expect(checkForSubmit(draftFor('2026-12-22'), new Date('2026-12-23T11:59:59.999Z'))).toEqual(
        [],
      );
    });

    it('refuses it from the moment that day has ended at UTC-12', () => {
      expect(checkForSubmit(draftFor('2026-12-22'), new Date('2026-12-23T12:00:00Z'))).toEqual([
        { field: 'customDate', reason: 'must not be in the past' },
      ]);
    });

    it('accepts today, and a date stored as a database Date', () => {
      expect(checkForSubmit(draftFor('2026-12-23'), NOW)).toEqual([]);
      expect(checkForSubmit(draftFor(new Date('2026-12-23T00:00:00Z')), NOW)).toEqual([]);
      expect(fields(checkForSubmit(draftFor(new Date('2026-12-01T00:00:00Z')), NOW))).toEqual([
        'customDate',
      ]);
    });
  });

  it('AC4 (5.1): "Something Else" needs no answers and a 50 character description', () => {
    const other = (description: string) =>
      validDraft({ category: TaskCategory.SOMETHING_ELSE, answers: {}, description });
    expect(checkForSubmit(other(text(50)), NOW)).toEqual([]);
    expect(reasonFor(checkForSubmit(other(text(49)), NOW), 'description')).toBe(
      'must be 50 to 3,000 characters',
    );
  });

  it('AC4 (5.1): every required question of the category must be answered', () => {
    const errors = checkForSubmit(
      validDraft({ category: TaskCategory.IT_SOFTWARE, answers: { techStack: 'Node' } }),
      NOW,
    );
    expect(errors).toEqual([
      { field: 'answers.itKind', reason: 'is required' },
      { field: 'answers.existingCodebase', reason: 'is required' },
      { field: 'answers.systemAccess', reason: 'is required' },
    ]);
  });

  it('AC4 (5.1): an answer of only spaces counts as missing', () => {
    const errors = checkForSubmit(
      validDraft({ answers: { writingKind: 'Script', audience: '   ', tone: 'Formal' } }),
      NOW,
    );
    expect(errors).toEqual([{ field: 'answers.audience', reason: 'is required' }]);
  });

  describe('AC6 (5.3): a Number answer must be from 1 to 1,000,000', () => {
    const withCount = (deliverableCount: unknown) =>
      validDraft({
        category: TaskCategory.DESIGN,
        answers: {
          designKind: 'Logo',
          deliverableCount,
          brandAssets: 'Logo only',
          editableSourceFiles: 'Yes',
        },
      });

    it.each([1, '1', 1_000_000, '1000000', ' 12 '])('accepts %p', (value) => {
      expect(checkForSubmit(withCount(value), NOW)).toEqual([]);
    });

    it.each([0, '0', 1_000_001, -3, 2.5, '2.5', '1e3', 'abc'])('refuses %p', (value) => {
      expect(checkForSubmit(withCount(value), NOW)).toEqual([
        { field: 'answers.deliverableCount', reason: 'must be a whole number from 1 to 1,000,000' },
      ]);
    });
  });

  describe('AC7 (5.4): a Link answer must start with http:// or https:// and be at most 2,000 characters', () => {
    const withLink = (repoUrl: string) =>
      validDraft({
        category: TaskCategory.IT_SOFTWARE,
        answers: { itKind: 'Bug fix', existingCodebase: 'Yes', systemAccess: 'No', repoUrl },
      });

    it.each(['https://github.com/acme/app', 'http://acme.com', 'HTTPS://ACME.COM'])(
      'accepts %p',
      (value) => {
        expect(checkForSubmit(withLink(value), NOW)).toEqual([]);
      },
    );

    it.each([
      'github.com/acme',
      'ftp://acme.com',
      'https://',
      'https://acme .com',
      'javascript:alert(1)',
    ])('refuses %p', (value) => {
      expect(fields(checkForSubmit(withLink(value), NOW))).toEqual(['answers.repoUrl']);
    });

    it('refuses a link over 2,000 characters', () => {
      const long = `https://${text(1993)}`; // 2,001 characters
      expect(checkForSubmit(withLink(long.slice(0, 2000)), NOW)).toEqual([]);
      expect(reasonFor(checkForSubmit(withLink(long), NOW), 'answers.repoUrl')).toBe(
        'must be at most 2000 characters',
      );
    });
  });

  it('AC8 (5.5): a required "Any of" question needs at least one option', () => {
    const marketing = (marketingAreas: unknown) =>
      validDraft({
        category: TaskCategory.MARKETING,
        answers: {
          marketingAreas,
          marketingGoal: 'More leads',
          targetAudience: 'SMBs',
          engagementType: 'Ongoing',
        },
      });
    expect(checkForSubmit(marketing(['SEO']), NOW)).toEqual([]);
    expect(checkForSubmit(marketing([]), NOW)).toEqual([
      { field: 'answers.marketingAreas', reason: 'pick at least one option' },
    ]);
  });

  it('AC11 (5.8): refuses a saved answer from another category', () => {
    const errors = checkForSubmit(
      validDraft({
        answers: { writingKind: 'Script', audience: 'A', tone: 'Formal', itKind: 'Bug fix' },
      }),
      NOW,
    );
    expect(errors).toEqual([
      { field: 'answers.itKind', reason: 'is not a question for Writing & Content' },
    ]);
  });

  it('AC10 / AC12 (5.7, 5.9): refuses a saved value of the wrong kind or an unknown question', () => {
    const errors = checkForSubmit(
      validDraft({ answers: { writingKind: 'Script', audience: 42, tone: 'Formal', secret: 'x' } }),
      NOW,
    );
    expect(errors).toEqual([
      { field: 'answers.audience', reason: 'must be text' },
      { field: 'answers.secret', reason: 'is not a question on the form' },
    ]);
  });

  it('returns every error, not just the first one', () => {
    const errors = checkForSubmit(
      validDraft({
        category: TaskCategory.DESIGN,
        description: 'short',
        extraNotes: text(1001),
        timing: TaskTiming.CUSTOM_DATE,
        customDate: '2026-01-01',
        termsAcceptedAt: null,
        answers: { designKind: 'Logo', deliverableCount: 0 },
      }),
      NOW,
    );
    expect(fields(errors)).toEqual([
      'agreement',
      'answers.brandAssets',
      'answers.deliverableCount',
      'answers.editableSourceFiles',
      'customDate',
      'description',
      'extraNotes',
    ]);
  });
});
