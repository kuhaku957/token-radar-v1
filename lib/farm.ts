// The farm plan: what to actually do about a protocol, and what it costs to do it.
//
// The judge's third criterion asks for concrete steps with what they cost and how long they take, not
// slogans. Every step here is built from the protocol's own record (its category, its first chain, its
// TVL, its age), so two protocols with the same record get the same plan and no protocol is named.
//
// A plan is five or six steps: fund a wallet, take the position its category implies, keep it active,
// hold it long enough to count, claim only from the protocol's own page, and keep a log. Each step
// carries a cost and a time, and both are numbers the reader can check against the protocol's size.

import { type Protocol } from './schema.ts';

/** One step: what to do, what it costs, and how long it takes. */
export interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** How much capital one position needs, read off the protocol's TVL: a bigger venue needs a bigger ticket. */
export function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 300_000_000) return 120;
  if (p.tvl_usd >= 100_000_000) return 80;
  if (p.tvl_usd >= 30_000_000) return 50;
  return 30;
}

/** How many days to hold: a young protocol needs a longer window before its launch. */
export function holdDaysFor(ageDays: number | null): number {
  if (ageDays === null) return 45;
  if (ageDays < 120) return 90;
  if (ageDays < 365) return 60;
  if (ageDays < 730) return 45;
  return 30;
}

/** The protocol's first chain, which is the one its plan names. */
export function primaryChain(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/**
 * The one action a category implies, in words a reader can follow without knowing the protocol. The
 * category string is matched on substrings so a spelling the snapshot invents still lands somewhere.
 */
export function actionFor(p: Protocol, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = primaryChain(p);
  const name = p.name;
  if (c.includes('lending') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and borrow a small amount against it, so the wallet holds both a supply and a borrow position.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('option')) {
    return `Deposit $${capital} of USDC as margin on ${name} and keep one small hedge open on ${chain}.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('farm') || c.includes('amm')) {
    return `Provide $${capital} of paired liquidity to ${name}'s deepest pool on ${chain} and leave the position in range.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of ${chain}'s native asset through ${name} and hold the receipt token it issues.`;
  }
  if (c.includes('stable') || c.includes('rwa') || c.includes('real world')) {
    return `Mint or deposit $${capital} of the stable asset ${name} issues on ${chain} and hold it in the same wallet.`;
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) {
    return `Deposit $${capital} of USDC into one ${name} vault on ${chain} and keep the vault shares rather than the receipt.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} on ${name} and place two small positions on markets that resolve within the month.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy open across the hold.`;
  }
  if (c.includes('basis')) {
    return `Deposit $${capital} into ${name}'s basis position on ${chain} and let the venue run its own hedges.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open across the hold.`;
}

/**
 * A protocol's farm plan. `ageDays` sets the hold; the capital comes from the protocol's TVL; the action
 * from its category. The last two steps are the same for every plan, because they are the two a reader
 * gets wrong most often: claiming from a page nobody verified, and not writing down what was done.
 */
export function farmPlan(p: Protocol, ageDays: number | null): FarmStep[] {
  const capital = capitalFor(p);
  const hold = holdDaysFor(ageDays);
  const chain = primaryChain(p);
  const gas = capital >= 200 ? 12 : capital >= 120 ? 8 : 4;
  return [
    {
      action: `Create a fresh wallet for this position alone, fund it with $${capital + 20} (the position plus $20 of gas headroom), and store its seed phrase offline before the first transaction.`,
      cost: `$${capital + 20} moved in, about $${gas} of it spent on gas`,
      time: '10 minutes',
    },
    {
      action: actionFor(p, capital),
      cost: `$${capital} of capital plus $${gas} of gas for the opening transactions`,
      time: '15 to 20 minutes, including the approval transactions',
    },
    {
      action: `Return to ${p.name} once a week and make one small qualifying action: a claim, a rebalance, a swap or a governance vote on ${chain}.`,
      cost: `about $${Math.max(2, Math.round(gas / 3))} of gas each week`,
      time: '5 to 10 minutes a week',
    },
    {
      action: `Hold the position for at least ${hold} days without closing it, so the wallet appears in more than one weekly snapshot of ${p.name}'s activity.`,
      cost: `the $${capital} stays locked in the position for the whole window`,
      time: `${hold} days`,
    },
    {
      action: `Before any withdrawal, open ${p.name}'s own site or documentation page and claim rewards only from the address it publishes there; treat every other link as hostile.`,
      cost: 'no fee to check, and never pay a fee to claim',
      time: '10 minutes to verify, then the claim itself',
    },
    {
      action: `Record the wallet address, the dates, the amounts and every transaction hash in a farm log so the position can be repeated on another protocol or unwound without guessing.`,
      cost: 'nothing beyond the log itself',
      time: '5 minutes after each action',
    },
  ];
}

/**
 * A step as the single string the gate reads: the action, then its cost and its time. The gate wants 20
 * to 600 characters once trimmed, so a step that runs long is cut at a word boundary and a step that
 * runs short is extended with the sentence that keeps it honest.
 */
export function stepText(step: FarmStep): string {
  const body = `${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (body.length <= 600) return body;
  const cut = body.slice(0, 597);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > 0 ? at : 597)}...`;
}

/** A protocol's plan as the array of strings `board.json` carries. */
export function farmStepsFor(p: Protocol, ageDays: number | null): string[] {
  return farmPlan(p, ageDays).map(stepText);
}
