import { randomUUID } from 'node:crypto';
import type { DbPool } from '../db/client.js';
import { AppError } from '../middleware/errorHandler.js';
import { hashPassword, type AuthUser, type UserRole } from '../utils/auth.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('repo:user');

export interface UserWithHash extends AuthUser {
  passwordHash: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date | string;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

export class UserRepository {
  constructor(private readonly db: DbPool) {}

  async createUser(input: {
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const id = randomUUID();

    try {
      const { rows } = await this.db.query<UserRow>(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, 'fan')
         RETURNING id, email, name, password_hash, role, created_at`,
        [id, normalizedEmail, input.name.trim(), input.passwordHash]
      );
      const row = rows[0]!;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
      };
    } catch (err) {
      const pgErr = err as { code?: string; message?: string };
      if (pgErr.code === '23505' || /unique constraint/i.test(pgErr.message ?? '')) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      throw err;
    }
  }

  async findByEmailWithHash(email: string): Promise<UserWithHash | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const { rows } = await this.db.query<UserRow>(
      `SELECT id, email, name, password_hash, role, created_at
       FROM users
       WHERE email = $1`,
      [normalizedEmail]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      passwordHash: row.password_hash,
      createdAt: toIsoString(row.created_at),
    };
  }

  async findById(id: string): Promise<AuthUser | null> {
    const { rows } = await this.db.query<Pick<UserRow, 'id' | 'email' | 'name' | 'role'>>(
      `SELECT id, email, name, role
       FROM users
       WHERE id = $1`,
      [id]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
    };
  }

  async seedAccountIdempotent(input: {
    email: string;
    password: string;
    name: string;
    role: UserRole;
    resetPassword?: boolean;
  }): Promise<AuthUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.findByEmailWithHash(normalizedEmail);

    if (!existing) {
      const passwordHash = await hashPassword(input.password);
      const id = randomUUID();
      await this.db.query(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, normalizedEmail, input.name.trim(), passwordHash, input.role]
      );
      log.info('Seeded account', { role: input.role, email: normalizedEmail });
      return { id, email: normalizedEmail, name: input.name.trim(), role: input.role };
    }

    if (existing.role !== input.role) {
      await this.db.query('UPDATE users SET role = $2 WHERE id = $1', [existing.id, input.role]);
      log.info('Enforced role on seeded account', { role: input.role, email: normalizedEmail });
    }

    if (input.resetPassword) {
      const passwordHash = await hashPassword(input.password);
      await this.db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
        existing.id,
        passwordHash,
      ]);
      log.info('Reset seeded account password per RESET_SEED_PASSWORDS flag', {
        email: normalizedEmail,
      });
    }

    return {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      role: input.role,
    };
  }
}
