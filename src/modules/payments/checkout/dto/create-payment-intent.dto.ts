import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePaymentIntentDto {
  @ApiProperty({
    example: true,
    description:
      'Whether the client ticked "Use my credits". The server decides how many credits are used ' +
      '(up to the credit cap, never more than the balance); the client cannot send an amount. ' +
      'Only a real `true`/`false` is accepted, not `"true"`.',
  })
  // The app converts types implicitly ("false" would become true). Read the raw value instead,
  // so only a real JSON true/false passes.
  @Transform(({ obj }) => (obj as { applyCredits?: unknown }).applyCredits)
  @IsBoolean()
  applyCredits: boolean;

  @ApiPropertyOptional({
    example: '29AAGCB7383J1Z4',
    description:
      'Business GSTIN for the tax invoice (optional). Spaces and lower case are fixed for you; ' +
      'the format and check character are verified. An invalid GSTIN is rejected with 400 so the ' +
      'form can show the error before the client pays. Omit or send "" for a personal invoice.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  businessGstin?: string;
}
