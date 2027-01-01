// Durable state: accounts, prepaid balances, free quotas, issued challenges and spent tokens.
// SQLite statements are synchronous, so each check-and-update below is one atomic step and two
// simultaneous requests can't spend the same token, quota slot or balance.
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const hashKey = (apiKey) => createHash('sha256').update(apiKey).digest('hex');

export class Store {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE,
        balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
      );
      CREATE TABLE IF NOT EXISTS quota (
        client TEXT NOT NULL, action TEXT NOT NULL, day INTEGER NOT NULL, used INTEGER NOT NULL,
        PRIMARY KEY (client, action, day)
      );
      CREATE TABLE IF NOT EXISTS challenges (
        payment_hash TEXT PRIMARY KEY, client TEXT NOT NULL,
        payable_until INTEGER NOT NULL, valid_until INTEGER NOT NULL,
        spent INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS challenges_client ON challenges (client, payable_until);
    `);
    this.sql = new Map();
  }

  #run(sql) {
    let statement = this.sql.get(sql);
    if (!statement) this.sql.set(sql, (statement = this.db.prepare(sql)));
    return statement;
  }

  /** The macaroon signing key: created once, then kept with the rest of the state. */
  rootKey() {
    this.db.prepare("INSERT OR IGNORE INTO meta VALUES ('root_key', ?)").run(randomBytes(32));
    return Buffer.from(this.db.prepare("SELECT value FROM meta WHERE key = 'root_key'").get().value);
  }

  addAccount(id, apiKey) {
    this.#run('INSERT OR IGNORE INTO accounts (id, key_hash) VALUES (?, ?)').run(id, hashKey(apiKey));
  }

  accountByKey(apiKey) {
    return this.#run('SELECT id, balance FROM accounts WHERE key_hash = ?').get(hashKey(apiKey));
  }

  balance(id) {
    return this.#run('SELECT balance FROM accounts WHERE id = ?').get(id)?.balance ?? 0;
  }

  credit(id, sats) {
    this.#run('UPDATE accounts SET balance = balance + ? WHERE id = ?').run(sats, id);
  }

  debit(id, sats) {
    return this.#run('UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?').run(sats, id, sats).changes === 1;
  }

  useQuota(client, action, day, limit) {
    if (limit < 1) return false;
    return (
      this.#run(`INSERT INTO quota VALUES (?, ?, ?, 1)
        ON CONFLICT DO UPDATE SET used = used + 1 WHERE used < ?`).run(client, action, day, limit).changes === 1
    );
  }

  quotaUsed(client, action, day) {
    return this.#run('SELECT used FROM quota WHERE client = ? AND action = ? AND day = ?').get(client, action, day)?.used ?? 0;
  }

  returnQuota(client, action, day) {
    this.#run('UPDATE quota SET used = used - 1 WHERE client = ? AND action = ? AND day = ? AND used > 0').run(client, action, day);
  }

  openChallenges(client, now) {
    return this.#run('SELECT COUNT(*) AS n FROM challenges WHERE client = ? AND spent = 0 AND payable_until > ?').get(client, now).n;
  }

  addChallenge({ paymentHash, client, payableUntil, validUntil }) {
    this.#run('INSERT INTO challenges (payment_hash, client, payable_until, valid_until) VALUES (?, ?, ?, ?)').run(
      paymentHash, client, payableUntil, validUntil,
    );
  }

  /** Marks a token as used. False when it was used before, or was never issued here. */
  spend(paymentHash) {
    return this.#run('UPDATE challenges SET spent = 1 WHERE payment_hash = ? AND spent = 0').run(paymentHash).changes === 1;
  }

  unspend(paymentHash) {
    this.#run('UPDATE challenges SET spent = 0 WHERE payment_hash = ?').run(paymentHash);
  }

  /** Spends a top-up token and credits the account, both or neither. */
  spendAndCredit(paymentHash, account, sats) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ok = this.spend(paymentHash);
      if (ok) this.credit(account, sats);
      this.db.exec('COMMIT');
      return ok;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Deletes what can no longer matter. Expired tokens fail on their own expiry, so their rows can go. */
  prune(now, day) {
    this.#run('DELETE FROM challenges WHERE valid_until < ?').run(now);
    this.#run('DELETE FROM quota WHERE day < ?').run(day);
  }

  close() {
    this.db.close();
  }
}
