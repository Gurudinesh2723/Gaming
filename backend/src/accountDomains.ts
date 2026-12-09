/**
 * Email domains of hidden accounts (never real mailboxes). New accounts use the proxplay.local family. Addresses from
 * earlier brand eras are still recognised until the boot time migration (db.ts) has renamed them.
 */
import { LEGACY_AGENT_DOMAIN, LEGACY_DEMO_DOMAIN, LEGACY_DOMAIN, LEGACY_INTERNAL_EMAIL, OLDEST_DOMAIN } from './legacyBrand.js';

export const PLATFORM_DOMAIN = 'proxplay.local';
export const DEMO_ACCOUNT_DOMAIN = `demo.${PLATFORM_DOMAIN}`;
/** Domain of the hidden account that owns a self-registered agent (no password). */
export const AGENT_ACCOUNT_DOMAIN = `agents.${PLATFORM_DOMAIN}`;

/** Old domain to new domain, most specific first. Used by the rename migration. */
export const DOMAIN_RENAMES: ReadonlyArray<readonly [string, string]> = [
  [LEGACY_AGENT_DOMAIN, AGENT_ACCOUNT_DOMAIN],
  [LEGACY_DEMO_DOMAIN, DEMO_ACCOUNT_DOMAIN],
  [LEGACY_DOMAIN, PLATFORM_DOMAIN],
];

export const isAgentAccountEmail = (email: string) => email.endsWith('@' + AGENT_ACCOUNT_DOMAIN) || email.endsWith('@' + LEGACY_AGENT_DOMAIN);

/** True for any internal address (demo, agent only or platform), current or legacy. */
export const isInternalEmail = (email: string) => LEGACY_INTERNAL_EMAIL.test(email) || /@((demo\.)?proxplay\.local|agents\.proxplay\.local)$/.test(email);

/** Other spellings of a demo login from every brand era, so an old bookmarked login still works. */
export function loginAliases(email: string): string[] {
  const domains = [OLDEST_DOMAIN, LEGACY_DOMAIN, PLATFORM_DOMAIN, 'proxplay.ai'];
  const m = /^(.+)@(demo\.)?([^@.]+\.[a-z]+)$/.exec(email);
  if (!m || !domains.includes(m[3])) return [];
  return domains.filter((d) => d !== m[3]).map((d) => `${m[1]}@${m[2] ?? ''}${d}`);
}
