import { ProjectUrgency, TaskCategory, TaskTiming } from '@prisma/client';

/**
 * Task form rules (spec docs/specs/task-drafts.md, sections 4 and 5).
 *
 * Category slugs, question keys and option texts are copied from the client app's
 * new task form (assignx-frontend/assign-X, src/config/prdCategories.ts at 76ab2bc),
 * so the frontend can send its answers without translating them (spec 5.6).
 */

/** Spec 4.1 and 4.2: lengths are counted after trimming. */
export const DESCRIPTION_MIN_LENGTH = 30;
export const DESCRIPTION_MIN_LENGTH_SOMETHING_ELSE = 50;
export const DESCRIPTION_MAX_LENGTH = 3000;
export const EXTRA_NOTES_MAX_LENGTH = 1000;

/** Spec 5.3 and 5.4 */
export const NUMBER_MIN = 1;
export const NUMBER_MAX = 1_000_000;
export const LINK_MAX_LENGTH = 2000;

/** Longest text accepted for a number written as text while saving ("1000000" is 7). */
export const NUMBER_TEXT_MAX_LENGTH = 20;

/** Terms of Service and Refund Policy version labels sent by the form (spec 4.3). */
export const AGREEMENT_VERSION_MAX_LENGTH = 50;

/**
 * Kinds of answer (spec 5.1 and 5.7):
 * - oneOf: one option from the list (Yes / No questions are oneOf, as the form sends "Yes")
 * - anyOf: a list of options without repeats
 * - text: free text up to maxLength
 * - number: a whole number, or the same number written as text
 * - link: a web address, up to LINK_MAX_LENGTH
 */
export type QuestionKind = 'oneOf' | 'anyOf' | 'text' | 'number' | 'link';

export interface QuestionRule {
  key: string;
  label: string;
  kind: QuestionKind;
  required: boolean;
  options?: readonly string[];
  maxLength?: number;
}

export type CategorySlug =
  'writing' | 'design' | 'creative' | 'it' | 'ai' | 'marketing' | 'research' | 'other';

export interface CategoryRule {
  slug: CategorySlug;
  label: string;
  category: TaskCategory;
  descriptionMinLength: number;
  questions: readonly QuestionRule[];
}

const YES_NO = ['Yes', 'No'] as const;
const YES_NO_NOT_SURE = ['Yes', 'No', 'Not sure'] as const;

export const TASK_CATEGORIES: readonly CategoryRule[] = [
  {
    slug: 'writing',
    label: 'Writing & Content',
    category: TaskCategory.WRITING_CONTENT,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'writingKind',
        label: 'What kind of writing',
        kind: 'oneOf',
        required: true,
        options: [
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
      },
      { key: 'wordCount', label: 'Approximate word count', kind: 'number', required: false },
      {
        key: 'audience',
        label: 'Who is the audience',
        kind: 'text',
        required: true,
        maxLength: 300,
      },
      {
        key: 'tone',
        label: 'Tone',
        kind: 'oneOf',
        required: true,
        options: ['Formal', 'Conversational', 'Technical', 'Persuasive', 'Playful', 'Not sure'],
      },
      {
        key: 'brandVoiceGuide',
        label: 'Do you have a brand voice guide',
        kind: 'oneOf',
        required: false,
        options: YES_NO,
      },
      {
        key: 'keywords',
        label: 'Keywords or SEO targets',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
      {
        key: 'outputFormat',
        label: 'Do you need this in a specific format',
        kind: 'oneOf',
        required: false,
        options: ['Google Doc', 'Word', 'Markdown', 'Direct to CMS', 'Not fussed'],
      },
    ],
  },
  {
    slug: 'design',
    label: 'Design',
    category: TaskCategory.DESIGN,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'designKind',
        label: 'What are we designing',
        kind: 'oneOf',
        required: true,
        options: [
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
      },
      { key: 'deliverableCount', label: 'How many deliverables', kind: 'number', required: true },
      {
        key: 'dimensions',
        label: 'Dimensions or format needed',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
      {
        key: 'brandAssets',
        label: 'Do you have brand assets',
        kind: 'oneOf',
        required: true,
        options: ['Full brand guide', 'Logo only', 'Colours only', 'Nothing yet'],
      },
      {
        key: 'styleReferences',
        label: 'Any styles or references you like',
        kind: 'text',
        required: false,
        maxLength: 1000,
      },
      {
        key: 'editableSourceFiles',
        label: 'Do you need editable source files',
        kind: 'oneOf',
        required: true,
        options: YES_NO_NOT_SURE,
      },
      {
        key: 'outputFormats',
        label: 'Output formats required',
        kind: 'anyOf',
        required: false,
        options: ['PNG', 'JPG', 'SVG', 'PDF', 'Figma', 'AI', 'PSD', 'Not sure'],
      },
    ],
  },
  {
    slug: 'creative',
    label: 'Creative & Media',
    category: TaskCategory.CREATIVE_MEDIA,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'mediaKind',
        label: 'What kind of media work',
        kind: 'oneOf',
        required: true,
        options: [
          'Video editing',
          'Motion graphics',
          'Audio or podcast editing',
          'Photo retouching',
          'Social media video',
          'Subtitles',
          'Other',
        ],
      },
      {
        key: 'rawFootage',
        label: 'Do you have the raw footage or audio',
        kind: 'oneOf',
        required: true,
        options: ['Yes', 'No, we need to source it'],
      },
      {
        // The form shows this box after "Yes" and stores it under `${key}__link`.
        key: 'rawFootage__link',
        label: 'Link to the raw footage or audio',
        kind: 'text',
        required: false,
        maxLength: 2000,
      },
      {
        key: 'finalLength',
        label: 'Approximate final length',
        kind: 'text',
        required: false,
        maxLength: 200,
      },
      {
        key: 'aspectRatio',
        label: 'Aspect ratio or platform',
        kind: 'anyOf',
        required: false,
        options: ['16:9', '9:16', '1:1', 'YouTube', 'Instagram', 'TikTok', 'LinkedIn', 'Other'],
      },
      {
        key: 'stockNeeded',
        label: 'Do you need music or stock footage sourced',
        kind: 'oneOf',
        required: true,
        options: YES_NO_NOT_SURE,
      },
      {
        key: 'referenceVideos',
        label: 'Any reference videos',
        kind: 'text',
        required: false,
        maxLength: 400,
      },
    ],
  },
  {
    slug: 'it',
    label: 'IT & Software',
    category: TaskCategory.IT_SOFTWARE,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'itKind',
        label: 'What kind of work',
        kind: 'oneOf',
        required: true,
        options: [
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
      },
      {
        key: 'existingCodebase',
        label: 'Is there an existing codebase',
        kind: 'oneOf',
        required: true,
        options: YES_NO,
      },
      {
        key: 'techStack',
        label: 'Tech stack if known',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
      { key: 'repoUrl', label: 'Repository or documentation link', kind: 'link', required: false },
      {
        key: 'systemAccess',
        label: 'Will access to your systems be required',
        kind: 'oneOf',
        required: true,
        options: YES_NO_NOT_SURE,
      },
      {
        key: 'deploymentTarget',
        label: 'Where should this be deployed',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
    ],
  },
  {
    slug: 'ai',
    label: 'AI Agents & Automations',
    category: TaskCategory.AI_AUTOMATION,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'automationGoal',
        label: 'What do you want automated or built',
        kind: 'text',
        required: true,
        maxLength: 1500,
      },
      {
        key: 'connectedTools',
        label: 'What tools does this need to connect to',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
      {
        key: 'apiAccess',
        label: 'Do you have accounts and API access for those tools',
        kind: 'oneOf',
        required: true,
        options: YES_NO_NOT_SURE,
      },
      {
        key: 'runFrequency',
        label: 'Roughly how often will this run',
        kind: 'oneOf',
        required: false,
        options: ['Continuously', 'Daily', 'Weekly', 'On demand', 'Not sure'],
      },
      {
        key: 'maintainer',
        label: 'Who will use or maintain it',
        kind: 'oneOf',
        required: false,
        options: ['Just me', 'My team', 'Our customers', 'Not sure'],
      },
      {
        key: 'handoverTraining',
        label: 'Do you need documentation or handover training',
        kind: 'oneOf',
        required: false,
        options: YES_NO,
      },
    ],
  },
  {
    slug: 'marketing',
    label: 'Marketing',
    category: TaskCategory.MARKETING,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'marketingAreas',
        label: 'What do you need help with',
        kind: 'anyOf',
        required: true,
        options: [
          'SEO',
          'Paid advertising',
          'Social media',
          'Email marketing',
          'Content strategy',
          'Brand strategy',
          'Influencer marketing',
          'Other',
        ],
      },
      {
        key: 'marketingGoal',
        label: 'What is the goal',
        kind: 'oneOf',
        required: true,
        options: [
          'More traffic',
          'More leads',
          'More sales',
          'Brand awareness',
          'Launch a product',
          'Other',
        ],
      },
      { key: 'websiteLink', label: 'Website or brand link', kind: 'link', required: false },
      {
        key: 'targetAudience',
        label: 'Who are you trying to reach',
        kind: 'text',
        required: true,
        maxLength: 300,
      },
      {
        key: 'engagementType',
        label: 'Is this a one-off or ongoing',
        kind: 'oneOf',
        required: true,
        options: ['One-off', 'Ongoing', 'Not sure'],
      },
      {
        key: 'existingAnalytics',
        label: 'Do you have existing analytics or ad accounts',
        kind: 'oneOf',
        required: false,
        options: YES_NO,
      },
      {
        key: 'competitors',
        label: 'Any competitors we should look at',
        kind: 'text',
        required: false,
        maxLength: 300,
      },
    ],
  },
  {
    slug: 'research',
    label: 'Research & Business',
    category: TaskCategory.RESEARCH_BUSINESS,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH,
    questions: [
      {
        key: 'researchKind',
        label: 'What kind of work',
        kind: 'oneOf',
        required: true,
        options: [
          'Market research',
          'Competitor analysis',
          'Business plan',
          'Financial model',
          'Data analysis',
          'Pitch deck',
          'Report',
          'Other',
        ],
      },
      {
        key: 'decisionInformed',
        label: 'What decision will this inform',
        kind: 'text',
        required: true,
        maxLength: 300,
      },
      {
        key: 'industryMarket',
        label: 'Industry or market',
        kind: 'text',
        required: true,
        maxLength: 250,
      },
      {
        key: 'geographicScope',
        label: 'Geographic scope',
        kind: 'text',
        required: false,
        maxLength: 200,
      },
      {
        key: 'outputFormat',
        label: 'Output format',
        kind: 'oneOf',
        required: true,
        options: ['Report', 'Presentation', 'Spreadsheet', 'Written summary', 'Other'],
      },
      {
        key: 'existingData',
        label: 'Do you have existing data to work from',
        kind: 'oneOf',
        required: false,
        options: YES_NO,
      },
    ],
  },
  {
    slug: 'other',
    label: 'Something Else',
    category: TaskCategory.SOMETHING_ELSE,
    descriptionMinLength: DESCRIPTION_MIN_LENGTH_SOMETHING_ELSE,
    questions: [],
  },
];

const BY_SLUG = new Map<string, CategoryRule>(TASK_CATEGORIES.map((c) => [c.slug, c]));
const BY_CATEGORY = new Map<TaskCategory, CategoryRule>(
  TASK_CATEGORIES.map((c) => [c.category, c]),
);

export function categoryRuleBySlug(slug: string): CategoryRule | undefined {
  return BY_SLUG.get(slug);
}

export function categoryRuleByCategory(category: TaskCategory): CategoryRule | undefined {
  return BY_CATEGORY.get(category);
}

/** Every question key in the form, mapped to the categories that use it. */
export function categoriesForQuestion(key: string): CategoryRule[] {
  return TASK_CATEGORIES.filter((c) => c.questions.some((q) => q.key === key));
}

/** "When do you need it" values as the form sends them (spec 4.1). */
export const TIMING_BY_FORM_VALUE: Readonly<Record<string, TaskTiming>> = {
  none: TaskTiming.NO_FIXED_DEADLINE,
  '24h': TaskTiming.WITHIN_24_HOURS,
  '2_3_days': TaskTiming.TWO_TO_THREE_DAYS,
  '1_week': TaskTiming.WITHIN_A_WEEK,
  custom: TaskTiming.CUSTOM_DATE,
};

/** Urgency values as the form sends them (spec 4.1). */
export const URGENCY_BY_FORM_VALUE: Readonly<Record<string, ProjectUrgency>> = {
  standard: ProjectUrgency.STANDARD,
  express: ProjectUrgency.EXPRESS,
  urgent: ProjectUrgency.URGENT,
};

export function formValueForTiming(timing: TaskTiming): string {
  return Object.keys(TIMING_BY_FORM_VALUE).find((k) => TIMING_BY_FORM_VALUE[k] === timing)!;
}

export function formValueForUrgency(urgency: ProjectUrgency): string {
  return Object.keys(URGENCY_BY_FORM_VALUE).find((k) => URGENCY_BY_FORM_VALUE[k] === urgency)!;
}

/** Fields a draft change may hold (spec 4.1). `step` is checked by the drafts service (spec 3.5). */
export const DRAFT_CHANGE_FIELDS = [
  'step',
  'category',
  'description',
  'answers',
  'extraNotes',
  'timing',
  'customDate',
  'urgency',
  'agreement',
] as const;

export const AGREEMENT_FIELDS = ['accepted', 'termsVersion', 'refundPolicyVersion'] as const;
