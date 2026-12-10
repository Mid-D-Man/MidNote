// Round G6 — the plans as the paywall shows them: Free | Gold | Platinum, what each costs, which one sits in the middle and is
// pre-selected, and the upgrade price for someone who already has Gold. Pure TypeScript, no store imports, so it can be tested on its own.
//
// BOTH PAID PLANS ARE PERMANENT: one payment, yours to keep. There are no monthly or yearly options, no credit packs and no add-ons
// for now (a way to stretch a limit with a small extra may come in a later version).
//
// WHY THIS SHAPE. Given three cards people mostly pick the middle one, so the middle one is the one the app wants them to pick: Gold,
// marked "Most popular". Free sits on the left as the baseline, Platinum on the right. To put a different plan in the middle, change
// CARD_ORDER and CARD_HIGHLIGHT below, nothing else.
//
// THE PRICES BELOW ARE REFERENCE PRICES. No payment provider is chosen yet, so nothing here is charged: a build without test
// purchases shows no price at all, and the test build says "Test mode: no payment is taken". When a real provider exists it brings
// the real price for the person's country, and these numbers are only the fallback. Change a price here and the screen follows.
import { PAID_PLANS, nextPlan, planLabel, type PaidPlanId, type PlanId } from "$lib/utils/plan";

export type Currency = "USD" | "NGN";
export type CardId = "free" | PaidPlanId;

/** Left to right on the screen. The highlighted one goes in the middle. */
export const CARD_ORDER: readonly CardId[] = ["free", "gold", "platinum"];
/** The card that is pre-selected and marked "Most popular". */
export const CARD_HIGHLIGHT: PaidPlanId = "gold";

/**
 * What each paid plan costs, once. The naira prices are set for Nigeria on purpose (they are not the dollar price converted).
 * Someone who already has Gold pays the difference to reach Platinum (see upgradePrice).
 */
export const PRICE_POINTS: Record<Currency, Record<PaidPlanId, number>> = {
  USD: { gold: 7.99, platinum: 19.99 },
  NGN: { gold: 6900, platinum: 17900 },
};

/** Naira for a phone set to Nigeria (language region NG, or the Lagos time zone), dollars for everybody else. */
export function detectCurrency(locale: string | undefined, timeZone: string | undefined): Currency {
  const region = (locale ?? "").split(/[-_]/)[1]?.toUpperCase();
  return region === "NG" || timeZone === "Africa/Lagos" ? "NGN" : "USD";
}

/** "$19.99", "₦17,900". Whole amounts have no decimals. Never throws. */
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

/** What a person on `from` pays to get `to`: the full price from Free, the difference from Gold to Platinum, nothing for anything else. */
export function priceFor(to: PaidPlanId, from: PlanId, currency: Currency): number {
  const p = PRICE_POINTS[currency];
  if (from === "gold" && to === "platinum") return Math.round((p.platinum - p.gold) * 100) / 100;
  return from === "free" ? p[to] : 0;
}

export interface TierCard {
  id: CardId;
  label: string;
  /** "Free", "$7.99", or the upgrade price for a Gold owner's Platinum card */
  price: string;
  /** the small line under the price */
  sub: string;
  /** "Most popular" / null */
  tag: string | null;
  highlighted: boolean;
  /** this is the plan the person is on now */
  current: boolean;
  /** can be chosen to buy: not Free, not what the person already has, not below it */
  choosable: boolean;
}

/** The cards in screen order, for a person on `current`. Owner is on Platinum for good: nothing to choose. */
export function tierCards(currency: Currency, current: PlanId, locale = "en"): TierCard[] {
  const have = current === "owner" ? "platinum" : current;
  return CARD_ORDER.map((id) => {
    const highlighted = id === CARD_HIGHLIGHT;
    const isCurrent = id === have;
    if (id === "free") {
      return { id, label: planLabel("free"), price: "Free", sub: isCurrent ? "Your plan" : "Included", tag: null, highlighted: false, current: isCurrent, choosable: false };
    }
    const choosable = !isCurrent && nextPlan(have) !== null && PAID_PLANS.indexOf(id) > PAID_PLANS.indexOf(have as PaidPlanId);
    const upgrading = have === "gold" && id === "platinum";
    const sub = isCurrent ? "Your plan" : upgrading ? "Upgrade from Gold" : "Pay once";
    const amount = choosable ? priceFor(id, have, currency) : PRICE_POINTS[currency][id];
    return { id, label: planLabel(id), price: formatPrice(amount, currency, locale), sub, tag: highlighted && !isCurrent ? "Most popular" : null, highlighted, current: isCurrent, choosable };
  });
}

/** Which card is selected when the screen opens: the highlighted one when it can be bought, else the first one that can. */
export function defaultSelection(cards: readonly TierCard[]): PaidPlanId {
  const pick = cards.find((c) => c.id === CARD_HIGHLIGHT && c.choosable) ?? cards.find((c) => c.choosable);
  return (pick?.id as PaidPlanId | undefined) ?? CARD_HIGHLIGHT;
}

/** The line under the cards for the chosen plan. */
export function tierCaption(id: PaidPlanId, from: PlanId): string {
  return from === "gold" && id === "platinum" ? "One-time upgrade. Yours to keep." : "One-time purchase. Yours to keep.";
}
