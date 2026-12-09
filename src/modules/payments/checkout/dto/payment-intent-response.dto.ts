import { ApiProperty } from '@nestjs/swagger';

export class PaymentIntentResponseDto {
  @ApiProperty({
    example: 'order_Q1x9ZkTnL2a8Vb',
    description: 'Razorpay order id. Pass it to Razorpay Checkout as `order_id`.',
  })
  razorpayOrderId: string;

  @ApiProperty({
    example: 'rzp_test_AbCdEf123456',
    description:
      'Razorpay **public** key id for Checkout (`key`). Safe to expose; the secret never leaves the server.',
  })
  keyId: string;

  @ApiProperty({
    example: 1200000,
    description:
      'Exact amount to charge in the **minor unit** of `currency`, after credits. Pass it to ' +
      'Checkout as `amount`. Do not compute it yourself: always use this value.',
  })
  amountMinor: number;

  @ApiProperty({ example: 'INR', description: 'Currency to pass to Razorpay Checkout.' })
  currency: string;

  @ApiProperty({
    example: 50000,
    description:
      'Credits applied to this order, in the same minor unit. 0 if none. For the receipt line.',
  })
  creditsAppliedMinor: number;

  @ApiProperty({
    example: 'AX-2026-0042',
    description: 'Human-readable project code to show on the checkout screen.',
  })
  projectCode: string;
}
