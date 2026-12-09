import type { Db } from './db.js';
import type { StaffIdentity } from './auth/supabase.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    verifyStaff: (token: string) => Promise<StaffIdentity>;
    now: () => Date;
  }

  interface FastifyRequest {
    staff: StaffIdentity;
  }
}
