import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

const tokenPayloadSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  name: z.string().min(1),
  role: z.enum(['fan', 'admin']),
});

const BCRYPT_ROUNDS = 10;
// Precomputed dummy bcrypt hash so unknown-email login checks stay constant-time
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('dummy-timing-guard-password', BCRYPT_ROUNDS);

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
}

export function signAuthToken(user: AuthUser, secret: string, expiresIn: string): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
    }
  );
}

export function verifyAuthToken(token: string, secret: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const parsed = tokenPayloadSchema.safeParse(decoded);
    if (!parsed.success) return null;
    return {
      id: parsed.data.sub,
      email: parsed.data.email,
      name: parsed.data.name,
      role: parsed.data.role,
    };
  } catch {
    return null;
  }
}
