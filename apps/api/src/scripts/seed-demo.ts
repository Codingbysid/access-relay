import { isProductionDatabaseUrl, loadConfig } from '../config.js';
import { createPool } from '../db.js';
import { contentHash } from '../hash.js';
import { buildPublishedSnapshot } from '../domain/draft.js';
import { cafeDemoDocument } from '../fixtures/cafes.js';
import { museumDemoDocument } from '../fixtures/museum.js';

type SeedVenue = {
  publicId: string;
  publisherId: string;
  slug: string;
  label: string;
  timeZone: string;
  origin: string;
  document: ReturnType<typeof museumDemoDocument>;
  memberships: Array<{ subject: string; role: 'viewer' | 'editor' | 'publisher' }>;
};

async function main() {
  const config = loadConfig();
  if (isProductionDatabaseUrl(config.databaseUrl) && process.env.SEED_ALLOW_REMOTE !== 'true') {
    throw new Error(
      'Refusing to seed a remote/production-looking DATABASE_URL. Set SEED_ALLOW_REMOTE=true to override.',
    );
  }
  if (process.env.SEED_ALLOW_OVERWRITE !== 'true') {
    // Default: refuse if demo venues already exist.
  }

  const seedTime = process.env.SEED_TIME?.trim() || new Date().toISOString();
  const museumPublisher = process.env.SEED_MUSEUM_SUBJECT?.trim() || 'seed-museum-publisher';
  const cafePublisher = process.env.SEED_CAFE_SUBJECT?.trim() || 'seed-cafe-publisher';

  const venues: SeedVenue[] = [
    {
      publicId: 'museum-demo',
      publisherId: 'publisher-museum',
      slug: 'museum-demo',
      label: 'Demonstration Museum',
      timeZone: 'UTC',
      origin: config.publicMuseumOrigin,
      document: museumDemoDocument(seedTime),
      memberships: [{ subject: museumPublisher, role: 'publisher' }],
    },
    {
      publicId: 'cafe-riverside',
      publisherId: 'publisher-cafes',
      slug: 'riverside',
      label: 'Riverside Café (demo)',
      timeZone: 'UTC',
      origin: config.publicCafesOrigin,
      document: cafeDemoDocument('cafe-riverside', seedTime, 95),
      memberships: [{ subject: cafePublisher, role: 'publisher' }],
    },
    {
      publicId: 'cafe-market',
      publisherId: 'publisher-cafes',
      slug: 'market',
      label: 'Market Café (demo)',
      timeZone: 'UTC',
      origin: config.publicCafesOrigin,
      document: cafeDemoDocument('cafe-market', seedTime, 80),
      memberships: [{ subject: cafePublisher, role: 'publisher' }],
    },
  ];

  const pool = createPool(config.databaseUrl);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const venue of venues) {
      const existing = await client.query(`SELECT id FROM venues WHERE public_id = $1`, [venue.publicId]);
      if (existing.rowCount && process.env.SEED_ALLOW_OVERWRITE !== 'true') {
        throw new Error(
          `Demo venue ${venue.publicId} already exists. Set SEED_ALLOW_OVERWRITE=true to replace labeled demo data.`,
        );
      }
      if (existing.rowCount) {
        await client.query(`DELETE FROM venues WHERE public_id = $1`, [venue.publicId]);
      }

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO venues (public_id, publisher_id, slug, label, time_zone, data_mode)
         VALUES ($1, $2, $3, $4, $5, 'demo')
         RETURNING id`,
        [venue.publicId, venue.publisherId, venue.slug, venue.label, venue.timeZone],
      );
      const venueId = inserted.rows[0]?.id;
      if (!venueId) throw new Error('Failed to insert venue.');

      await client.query(
        `INSERT INTO publisher_origins (origin, publisher_id)
         VALUES ($1, $2)
         ON CONFLICT (origin) DO UPDATE SET publisher_id = EXCLUDED.publisher_id`,
        [venue.origin, venue.publisherId],
      );

      await client.query(
        `INSERT INTO venue_drafts (venue_id, draft_version, document, updated_by, updated_at)
         VALUES ($1, 1, $2::jsonb, $3, $4::timestamptz)`,
        [venueId, JSON.stringify(venue.document), 'seed-demo', seedTime],
      );

      const snapshot = buildPublishedSnapshot(venue.document, venue.publicId, 1, seedTime);
      const hash = contentHash(snapshot);
      await client.query(
        `INSERT INTO venue_publications
           (venue_id, revision, snapshot, content_hash, published_at, published_by, change_summary)
         VALUES ($1, 1, $2::jsonb, $3, $4::timestamptz, 'seed-demo', $5)`,
        [venueId, JSON.stringify(snapshot), hash, seedTime, 'Initial labeled demonstration publication.'],
      );
      await client.query(`INSERT INTO venue_current (venue_id, revision) VALUES ($1, 1)`, [venueId]);
      await client.query(
        `INSERT INTO audit_events (venue_id, actor_subject, operation, draft_version, published_revision, detail)
         VALUES ($1, 'seed-demo', 'seeded', 1, 1, $2::jsonb)`,
        [venueId, JSON.stringify({ dataMode: 'demo', seedTime })],
      );

      for (const membership of venue.memberships) {
        await client.query(
          `INSERT INTO venue_memberships (auth_subject, venue_id, role)
           VALUES ($1, $2, $3)`,
          [membership.subject, venueId, membership.role],
        );
      }
    }

    await client.query('COMMIT');
    console.log(`Seeded ${venues.length} labeled demo venues at seedTime=${seedTime}`);
    console.log(`Museum publisher subject: ${museumPublisher}`);
    console.log(`Café publisher subject: ${cafePublisher}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
