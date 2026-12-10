import { Request, Response, NextFunction } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db, isTransientDbError, withDbRetry } from '../db/index.ts';
import { companies, userCompanyRoles, users } from '../db/schema.ts';
import { ensureUserHasCompany, syncAuthenticatedUser } from '../db/erp-repo.ts';
import { PermissionKey, ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types.ts';

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: typeof users.$inferSelect;
  companyId?: number;
  activeCompany?: typeof companies.$inferSelect;
  activeRole?: RoleKey;
  permissions?: PermissionKey[];
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Invalid authorization header.' });
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
  } catch (error) {
    console.error('[Auth Middleware] Token verification failed:', error);
    return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }

  try {
    const dbUser = await syncAuthenticatedUser({
      uid: decoded.uid,
      email: decoded.email || `${decoded.uid}@users.vahanledger.local`,
      fullName: decoded.name || decoded.email?.split('@')[0] || 'ERP User',
    });

    if (dbUser.status !== 'active') {
      return res.status(403).json({
        error: 'Your ERP account has been deactivated. Contact your administrator.',
      });
    }

    req.dbUser = dbUser;

    const memberships = await ensureUserHasCompany(dbUser);

    const requestedCompanyHeader = req.headers['x-company-id'];
    const requestedCompanyId = requestedCompanyHeader
      ? Number(Array.isArray(requestedCompanyHeader) ? requestedCompanyHeader[0] : requestedCompanyHeader)
      : null;

    let selected = memberships[0];
    if (requestedCompanyId && Number.isInteger(requestedCompanyId)) {
      const match = memberships.find((m) => m.company.id === requestedCompanyId);
      if (match) {
        selected = match;
      } else if (dbUser.isSuperAdmin) {
        const [comp] = await withDbRetry(() =>
          db
            .select()
            .from(companies)
            .where(eq(companies.id, requestedCompanyId))
            .limit(1)
        );
        if (comp) {
          req.companyId = comp.id;
          req.activeCompany = comp;
          req.activeRole = 'company_owner';
          req.permissions = ROLE_DEFINITIONS.company_owner.permissions;
          return next();
        }
        return res.status(403).json({ error: 'Company access denied.' });
      } else {
        return res.status(403).json({ error: 'Access denied to the requested company tenant.' });
      }
    }

    req.companyId = selected.company.id;
    req.activeCompany = selected.company;
    const roleKey =
      (selected.roleRow.role as RoleKey) in ROLE_DEFINITIONS
        ? (selected.roleRow.role as RoleKey)
        : 'viewer';
    req.activeRole = roleKey;
    const storedPerms =
      Array.isArray(selected.roleRow.permissions) && selected.roleRow.permissions.length > 0
        ? (selected.roleRow.permissions as PermissionKey[])
        : ROLE_DEFINITIONS[roleKey].permissions;
    req.permissions = storedPerms;

    return next();
  } catch (error) {
    console.error('[Auth Middleware] User sync or workspace lookup failed:', error);
    const status = isTransientDbError(error) ? 503 : 500;
    return res.status(status).json({
      error:
        status === 503
          ? 'Database connection is waking up. Please retry in a moment.'
          : 'Unable to load your ERP profile. Please try again.',
    });
  }
};

export const requirePermission = (permission: PermissionKey) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (req.dbUser?.isSuperAdmin) {
      return next();
    }
    if (!req.permissions || !req.permissions.includes(permission)) {
      return res.status(403).json({
        error: `Insufficient permissions: "${permission}" is required for this action.`,
      });
    }
    return next();
  };
};

export const verifyTenantAccess = async (userId: number, companyId: number) => {
  const rows = await withDbRetry(() =>
    db
      .select()
      .from(userCompanyRoles)
      .where(
        and(
          eq(userCompanyRoles.userId, userId),
          eq(userCompanyRoles.companyId, companyId),
          eq(userCompanyRoles.status, 'active')
        )
      )
      .limit(1)
  );
  return rows.length > 0;
};
