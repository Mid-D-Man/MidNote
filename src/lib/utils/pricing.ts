// Round G5 — the three ways to get Premium, as the paywall shows them: what they are called, in which order, which one is in the
// middle and pre-selected, and the price points. Pure TypeScript, no imports, so it can be tested on its own.
//
// WHY THIS SHAPE. Given three options people mostly pick the middle one, so the middle one is the one the app wants them to pick:
// the permanent one. Lifetime sits in the middle with "Best value"; 1 Month is the cheap way in; 1 Year is the cheaper-per-month
// subscription. To put a different option in the middle, change BILLING_ORDER and BILLING_HIGHLIGHT below, nothing else.
//
// THE PRICES BELOW ARE REFERENCE PRICES. No payment provider is chosen yet, so nothing here is charged: a build without test
// purchases shows no price at all, and the test build says "Test mode: no payment is taken". When a real provider exists it brings
// the real price for the person's country, and these numbers are only the fallback. Change a price here and the screen follows.

export type BillingId = "monthly" | "lifetime" | "yearly";
export type Currency = "USD" | "NGN";

/** Left to right on the screen. The highlighted one goes in the middle. */
export const BILLING_ORDER: readonly BillingId[] = ["monthly", "lifetime", "yearly"];
/** The option that is pre-selected and marked "Best value". */
export const BILLING_HIGHLIGHT: BillingId = "lifetime";

export const BILLING_LABEL: Record<BillingId, string> = { monthly: "1 Month", lifetime: "Lifetime", yearly: "1 Year" };

/**
 * What each option costs. Same shape in both currencies: 1 Year is about a third off twelve months, Lifetime is two and a half
 * years. The naira prices are set for Nigeria on purpose (they are not the dollar price converted).
 */
export const PRICE_POINTS: Record<Currency, Record<BillingId, number>> = {
  USD: { monthly: 1.49, lifetime: 24.99, yearly: 9.99 },
  NGN: { monthly: 1200, lifetime: 24900, yearly: 9900 },
};

/** Naira for a phone set to Nigeria (language region NG, or the Lagos time zone), dollars for everybody else. */
export function detectCurrency(locale: string | undefined, timeZone: string | undefined): Currency {
  const region = (locale ?? "").split(/[-_]/)[1]?.toUpperCase();
  return region === "NG" || timeZone === "Africa/Lagos" ? "NGN" : "USD";
}

/** "$24.99", "₦24,900". Whole amounts have no decimals. Never throws. */
export function formatPrice(amount: number, currency: Currency, locale = "en"): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

/** How much cheaper the year is than twelve single months, in whole percent (0 when it is not cheaper). */
export function yearlySavingPercent(currency: Currency): number {
  const p = PRICE_POINTS[currency];
  const twelve = p.monthly * 12;
  return twelve > 0 && p.yearly < twelve ? Math.round((1 - p.yearly / twelve) * 100) : 0;
}

export interface BillingCard {
  id: BillingId;
  label: string;
  price: string;
  /** the small line under the price */
  sub: string;
  /** "Best value" / "Save 31%" / null */
  tag: string | null;
  highlighted: boolean;
}

/** The cards in screen order. */
export function billingCards(currency: Currency, locale = "en"): BillingCard[] {
  const p = PRICE_POINTS[currency];
  const saving = yearlySavingPercent(currency);
  return BILLING_ORDER.map((id) => {
    const highlighted = id === BILLING_HIGHLIGHT;
    const sub = id === "monthly" ? "per month" : id === "lifetime" ? "Pay once" : `${formatPrice(p.yearly / 12, currency, locale)} / month`;
    const tag = highlighted ? "Best value" : id === "yearly" && saving >= 10 ? `Save ${saving}%` : null;
    return { id, label: BILLING_LABEL[id], price: formatPrice(p[id], currency, locale), sub, tag, highlighted };
  });
}

/** The line under the cards for the chosen option. */
export function billingCaption(id: BillingId): string {
  return id === "lifetime" ? "One-time purchase. Yours to keep." : id === "monthly" ? "Renews every month until you cancel." : "Renews every year until you cancel.";
}
