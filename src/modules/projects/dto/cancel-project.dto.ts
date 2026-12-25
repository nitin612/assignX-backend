import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, ValidateBy } from 'class-validator';

export const CANCEL_REASON_MAX_LENGTH = 500;

/**
 * The text to save, without spaces around it. A zero character or half an emoji cannot be
 * stored in the database, so those are taken out. Only spaces means no reason.
 */
function cleanText(value: string): string | null {
  const text = value.replaceAll('\0', '').replace(/\p{Surrogate}/gu, '\ufffd');
  return text.trim() || null;
}

/** Counts characters as the database does. @MaxLength counts some emoji as less. */
const IsReason = () =>
  ValidateBy({
    name: 'isReason',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && [...value].length <= CANCEL_REASON_MAX_LENGTH,
      defaultMessage: (args) =>
        typeof args?.value === 'string'
          ? `reason must be at most ${CANCEL_REASON_MAX_LENGTH} characters`
          : 'reason must be text',
    },
  });

export class CancelProjectDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CANCEL_REASON_MAX_LENGTH,
    description: "Why, in the client's own words",
    example: 'We no longer need it.',
  })
  // From `obj`: the global pipe turns `value` into text, so { reason: {} } would look valid.
  @Transform(({ obj }: { obj: { reason?: unknown } }) =>
    typeof obj.reason === 'string' ? cleanText(obj.reason) : obj.reason,
  )
  @IsOptional()
  @IsReason()
  reason?: string | null;
}
