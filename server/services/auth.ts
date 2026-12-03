import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { getDb } from '../db/schema.ts';
import { DEMO_WORKSPACE_ID, verifyPassword } from '../db/seed.ts';
import { hasPermission, ROLE_PERMISSIONS, type AuthUser, type RoleName } from '../types.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export function createSession(
  db: Database.Database,
  userId: string,
  workspaceId: string,
  role: RoleName
): string {
  const token = `vf_${crypto.randomBytes(24).toString('hex')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO sessions (token, user_id, workspace_id, role, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(token, userId, workspaceId, role, expires, now.toISOString());
  return token;
}

export function issueDemoSession(db: Database.Database, role: RoleName = 'Owner'): { token: string; user: AuthUser } {
  const member = db
    .prepare(
      `SELECT u.id, u.email, u.name, wm.workspace_id, wm.role, w.name as workspace_name
       FROM workspace_memberships wm
       JOIN users u ON u.id = wm.user_id
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.workspace_id = ? AND wm.role = ?
       LIMIT 1`
    )
    .get(DEMO_WORKSPACE_ID, role) as
    | { id: string; email: string; name: string; workspace_id: string; role: RoleName; workspace_name: string }
    | undefined;

  if (!member) {
    throw new Error(`Demo user for role "${role}" not found`);
  }

  const token = createSession(db, member.id, member.workspace_id, member.role);
  return {
    token,
    user: {
      id: member.id,
      email: member.email,
      name: member.name,
      workspaceId: member.workspace_id,
      workspaceName: member.workspace_name,
      role: member.role,
      permissions: ROLE_PERMISSIONS[member.role] ?? [],
    },
  };
}

export function loginWithPassword(
  db: Database.Database,
  email: string,
  password: string
): { token: string; user: AuthUser } | null {
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.password_hash, u.is_active, wm.workspace_id, wm.role, w.name as workspace_name
       FROM users u
       JOIN workspace_memberships wm ON wm.user_id = u.id
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE lower(u.email) = lower(?)
       LIMIT 1`
    )
    .get(email.trim()) as
    | {
        id: string;
        email: string;
        name: string;
        password_hash: string;
        is_active: number;
        workspace_id: string;
        role: RoleName;
        workspace_name: string;
      }
    | undefined;

  if (!row || !row.is_active) return null;
  if (!verifyPassword(password, row.password_hash)) return null;

  const token = createSession(db, row.id, row.workspace_id, row.role);
  return {
    token,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      workspaceId: row.workspace_id,
      workspaceName: row.workspace_name,
      role: row.role,
      permissions: ROLE_PERMISSIONS[row.role] ?? [],
    },
  };
}

export function resolveSessionToken(db: Database.Database, token: string): AuthUser | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.token, s.expires_at, s.role, s.workspace_id, u.id as user_id, u.email, u.name, w.name as workspace_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN workspaces w ON w.id = s.workspace_id
       WHERE s.token = ? AND u.is_active = 1`
    )
    .get(token) as
    | {
        token: string;
        expires_at: string;
        role: RoleName;
        workspace_id: string;
        user_id: string;
        email: string;
        name: string;
        workspace_name: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    role: row.role,
    permissions: ROLE_PERMISSIONS[row.role] ?? [],
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (typeof req.query.token === 'string' && req.path.includes('/stream')) {
    token = req.query.token.trim();
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const db = getDb();
  const user = resolveSessionToken(db, token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  req.authUser = user;
  next();
}

export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(user, permission)) {
      res.status(403).json({
        error: `Permission denied: "${user.role}" role cannot perform "${permission}"`,
      });
      return;
    }
    next();
  };
}
