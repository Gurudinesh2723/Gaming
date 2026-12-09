/**
 * Legacy brand identifiers. This is the ONLY place in apps/ that spells the previous product name.
 *
 * Two kinds of constant live here:
 *  1. Transition constants (backup prefix, database path, email domains). They let data created under the old name keep
 *     working. Once every live deployment has migrated they can be deleted.
 *  2. FROZEN constants (derivation and hash namespaces). They feed key derivation and idempotency keys for real wallet
 *     addresses and settlements. Changing a single character would derive different keys and strand funds. They stay
 *     as they are forever, and frozenDerivations.test.ts pins their outputs.
 */

// ---- transition constants -------------------------------------------------------------------------------------------

/** Backups written before the rebrand are named `<prefix><YYYYMMDD-HHMMSS>.db`. They stay listable and restorable. */
export const LEGACY_BACKUP_PREFIX = 'stringarenax-';

/** Production database file used before the rebrand. Still used when it exists and the new file does not. */
export const LEGACY_DB_PATH = '/var/data/stringarenax.db';

/** Email domains of hidden accounts from earlier brand eras. Accepted everywhere during the transition. */
export const LEGACY_DOMAIN = 'stringarenax.local';
export const LEGACY_AGENT_DOMAIN = `agents.${LEGACY_DOMAIN}`;
export const LEGACY_DEMO_DOMAIN = `demo.${LEGACY_DOMAIN}`;
/** Domains of the first brand era (AXION). */
export const OLDEST_DOMAIN = 'axion.local';

/** Matches an internal (never a real mailbox) legacy address: demo, agent only or platform accounts. */
export const LEGACY_INTERNAL_EMAIL = /@((demo\.)?(stringarenax|axion)\.local|agents\.stringarenax\.local)$/;

// ---- FROZEN constants: never change ---------------------------------------------------------------------------------

/** FROZEN FOREVER. Prefix of the HMAC message that derives every agent deposit wallet. */
export const DERIVATION_NAMESPACE = 'stringarenax';

/** FROZEN FOREVER. Prefix of sha256 inputs for settlement ids and the simulated chain's mints, keys and seeds. */
export const HASH_NAMESPACE = 'string-arena-x';
