/**
 * Admin-editable payment rules (spec §13.2, PRD FR-AX-005), stored in the `config` table.
 * Each key has a type, a default used when no row exists, and an allowed range enforced on write
 * (and re-checked on read, so a bad manual DB edit falls back to the default instead of being used).
 *
 * Defaults marked Q4/Q17 are the spec's assumed answers to open questions; change them here
 * if the answer differs.
 */
export interface IntConfigDefinition {
  type: 'int';
  default: number;
  min: number;
  max: number;
  description: string;
}

export interface BoolConfigDefinition {
  type: 'bool';
  default: boolean;
  description: string;
}

export type ConfigDefinition = IntConfigDefinition | BoolConfigDefinition;

export const PAYMENTS_CONFIG = {
  'credits.capBps': {
    type: 'int',
    default: 3000,
    min: 0,
    max: 3000,
    description: 'Most of a single quote that credits may cover, in basis points (3000 = 30%).',
  },
  'credits.clientReferralRewardPaise': {
    type: 'int',
    default: 20000, // Q17: ₹200 for referrer and referred
    min: 0,
    max: 100000,
    description: 'Credits given to a client for a successful referral, in paise.',
  },
  'referral.doerBonusPaise': {
    type: 'int',
    default: 15000,
    min: 10000,
    max: 20000,
    description: 'Cash bonus paid to a doer for a successful referral, in paise (PRD §10.9).',
  },
  'reserve.rateBps': {
    type: 'int',
    default: 1000,
    min: 0,
    max: 5000,
    description: 'Share of each project margin held back for chargebacks, in basis points.',
  },
  'reserve.holdDays': {
    type: 'int',
    default: 90,
    min: 30,
    max: 180,
    description: 'Days the chargeback reserve is held before release.',
  },
  'tds.rateBps': {
    type: 'int',
    default: 1000, // Q4: section 194J, 10%
    min: 0,
    max: 2000,
    description: 'TDS deducted from doer payouts, in basis points.',
  },
  'tds.thresholdPaise': {
    type: 'int',
    default: 5_000_000, // Q4: ₹50,000 per financial year
    min: 0,
    max: 100_000_000,
    description: 'Cumulative financial-year payout above which TDS applies, in paise.',
  },
  'tds.roundToRupee': {
    type: 'bool',
    default: true,
    description: 'Round TDS to the nearest whole rupee (section 288B).',
  },
  'payout.silentReleaseDays': {
    type: 'int',
    default: 14,
    min: 7,
    max: 30,
    description:
      'Days after delivery when a supervisor may release payout without client approval.',
  },
  'payout.slaHours': {
    type: 'int',
    default: 24,
    min: 1,
    max: 168,
    description: 'Target hours for QQD to execute a queued payout.',
  },
  'payments.confirmingTimeoutSeconds': {
    type: 'int',
    default: 120,
    min: 30,
    max: 600,
    description: 'How long the client sees "confirming payment" before being told to check back.',
  },
  'gst.rateBps': {
    type: 'int',
    default: 1800,
    min: 0,
    max: 2800,
    description: 'GST rate on tax invoices, in basis points (1800 = 18%).',
  },
} as const satisfies Record<string, ConfigDefinition>;

export type PaymentsConfigKey = keyof typeof PAYMENTS_CONFIG;

export type PaymentsConfigValue<K extends PaymentsConfigKey> =
  (typeof PAYMENTS_CONFIG)[K]['type'] extends 'bool' ? boolean : number;

export type PaymentsConfigValues = { [K in PaymentsConfigKey]: PaymentsConfigValue<K> };

export const PAYMENTS_CONFIG_KEYS = Object.keys(PAYMENTS_CONFIG) as PaymentsConfigKey[];

export function isPaymentsConfigKey(key: unknown): key is PaymentsConfigKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PAYMENTS_CONFIG, key);
}

/** Returns an error message if `value` is not valid for `key`, otherwise null. */
export function validateConfigValue(key: PaymentsConfigKey, value: unknown): string | null {
  const def: ConfigDefinition = PAYMENTS_CONFIG[key];
  if (def.type === 'bool') {
    return typeof value === 'boolean' ? null : `${key} must be true or false`;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    return `${key} must be a whole number`;
  }
  if (value < def.min || value > def.max) {
    return `${key} must be between ${def.min} and ${def.max}`;
  }
  return null;
}
