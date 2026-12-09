import type { Db, DbClient } from '../db.js';
import { ApiError } from '../errors.js';

export type MembershipRole = 'viewer' | 'editor' | 'publisher';

export type Membership = {
  venueId: string;
  publicId: string;
  role: MembershipRole;
};

const ROLE_RANK: Record<MembershipRole, number> = {
  viewer: 1,
  editor: 2,
  publisher: 3,
};

export async function requireMembership(
  db: Db | DbClient,
  authSubject: string,
  publicVenueId: string,
  minimum: MembershipRole,
): Promise<Membership> {
  const result = await db.query<{
    venue_id: string;
    public_id: string;
    role: MembershipRole;
  }>(
    `SELECT v.id AS venue_id, v.public_id, m.role
     FROM venues v
     JOIN venue_memberships m ON m.venue_id = v.id
     WHERE v.public_id = $1 AND m.auth_subject = $2`,
    [publicVenueId, authSubject],
  );
  const row = result.rows[0];
  if (!row) {
    throw new ApiError('FORBIDDEN', 'You do not have access to this venue.', 403);
  }
  if (ROLE_RANK[row.role] < ROLE_RANK[minimum]) {
    throw new ApiError('FORBIDDEN', 'You do not have access to this venue.', 403);
  }
  return {
    venueId: row.venue_id,
    publicId: row.public_id,
    role: row.role,
  };
}
