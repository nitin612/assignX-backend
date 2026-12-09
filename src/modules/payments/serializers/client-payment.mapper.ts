import { computeCreditsApplication, maxCreditsMinor } from '../credits/credits.calculator';
import { PaymentIntentResponseDto } from '../checkout/dto/payment-intent-response.dto';
import { PaymentSummaryDto } from '../checkout/dto/payment-summary.dto';

/**
 * Client-facing payment responses (spec §12.3). Every field is listed here by hand: new database
 * columns can never leak by accident. Never exposed: `quoteAmountInrPaise` (internal FX),
 * `expectedDoerCostInr`, `marginInr`, supervisor/QQD ids, payouts.
 */

export interface SummaryProject {
  id: string;
  status: string;
  quoteAmountMinor: number | null;
  quoteCurrency: string | null;
  quoteAmountInrPaise: number | null;
  quoteExpiresAt: Date | null;
  quoteNote: string | null;
}

export function toClientPaymentSummary(
  project: SummaryProject,
  balancePaise: number,
  capBps: number,
): PaymentSummaryDto {
  const {
    quoteAmountMinor: quote,
    quoteCurrency: currency,
    quoteAmountInrPaise: quoteInr,
  } = project;
  if (quote === null || currency === null || quoteInr === null) {
    return {
      projectId: project.id,
      status: project.status,
      quote: null,
      credits: { balancePaise, maxApplicableMinor: 0, applicableMinor: 0 },
      payableMinor: null,
    };
  }

  const applied = computeCreditsApplication({
    quoteMinor: quote,
    quoteInrPaise: quoteInr,
    balancePaise,
    capBps,
  });
  return {
    projectId: project.id,
    status: project.status,
    quote: {
      amountMinor: quote,
      currency,
      expiresAt: project.quoteExpiresAt ? project.quoteExpiresAt.toISOString() : null,
      note: project.quoteNote,
    },
    credits: {
      balancePaise,
      maxApplicableMinor: maxCreditsMinor(quote, capBps),
      applicableMinor: applied.creditsMinor,
    },
    payableMinor: { withCredits: applied.payableMinor, withoutCredits: quote },
  };
}

export interface OrderForClient {
  razorpayOrderId: string;
  payableMinor: number;
  currency: string;
  creditsAppliedMinor: number;
}

export function toClientOrderResponse(
  order: OrderForClient,
  projectCode: string,
  keyId: string,
): PaymentIntentResponseDto {
  return {
    razorpayOrderId: order.razorpayOrderId,
    keyId,
    amountMinor: order.payableMinor,
    currency: order.currency,
    creditsAppliedMinor: order.creditsAppliedMinor,
    projectCode,
  };
}
