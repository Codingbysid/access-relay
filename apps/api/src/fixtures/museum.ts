import type { AccessSnapshot } from '@accessrelay/contracts';

const SOURCE = {
  url: 'https://museum.example/access',
  label: 'Museum demo access sheet',
  publisherRole: 'operator',
} as const;

/** Clock-relative museum demo. seedTime is an ISO instant used for observation windows. */
export function museumDemoDocument(seedTime: string): Omit<AccessSnapshot, 'revision' | 'publishedAt'> {
  const seedMs = Date.parse(seedTime);
  if (Number.isNaN(seedMs)) throw new Error(`Invalid seedTime: ${seedTime}`);
  const observedAt = new Date(seedMs).toISOString();
  const stableUntil = new Date(seedMs + 30 * 24 * 60 * 60 * 1000).toISOString();
  const liftUntil = new Date(seedMs + 15 * 60 * 1000).toISOString();

  return {
    schemaVersion: '1.0',
    venueId: 'museum-demo',
    dataMode: 'demo',
    timeZone: 'UTC',
    pathInventoryComplete: true,
    nodes: [
      { id: 'ent-main', kind: 'entrance' },
      { id: 'ent-side', kind: 'entrance' },
      { id: 'gal-1', kind: 'gallery' },
      { id: 'toi-1', kind: 'toilet' },
    ],
    facts: [
      {
        id: 'w-seg-main',
        subjectId: 'seg-main',
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-main',
        subjectId: 'seg-main',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'w-seg-side',
        subjectId: 'seg-side',
        property: 'clear_width_cm',
        value: 100,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-side',
        subjectId: 'seg-side',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'w-seg-toi',
        subjectId: 'seg-toi',
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-toi',
        subjectId: 'seg-toi',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-lift-main',
        subjectId: 'ent-main',
        property: 'lift_state',
        value: 'operational',
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: liftUntil,
      },
      {
        id: 'f-toilet-present',
        subjectId: 'toi-1',
        property: 'toilet_present',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-toilet-grab',
        subjectId: 'toi-1',
        property: 'toilet_grab_rails',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt,
        validUntil: stableUntil,
      },
    ],
    segments: [
      { id: 'seg-main', from: 'ent-main', to: 'gal-1', factIds: ['w-seg-main', 's-seg-main'] },
      { id: 'seg-side', from: 'ent-side', to: 'gal-1', factIds: ['w-seg-side', 's-seg-side'] },
      { id: 'seg-toi', from: 'gal-1', to: 'toi-1', factIds: ['w-seg-toi', 's-seg-toi'] },
    ],
    paths: [
      {
        id: 'p-main-gallery',
        from: 'ent-main',
        to: 'gal-1',
        segmentIds: ['seg-main'],
        factIds: ['f-lift-main'],
      },
      {
        id: 'p-side-gallery',
        from: 'ent-side',
        to: 'gal-1',
        segmentIds: ['seg-side'],
        factIds: [],
      },
      {
        id: 'p-gallery-toilet',
        from: 'gal-1',
        to: 'toi-1',
        segmentIds: ['seg-toi'],
        factIds: ['f-toilet-present', 'f-toilet-grab'],
      },
    ],
    visitOptions: [
      {
        id: 'opt-main-lift',
        label: 'Main entrance with lift',
        requiredPathIds: ['p-main-gallery', 'p-gallery-toilet'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
      {
        id: 'opt-ground',
        label: 'Ground-floor side entrance',
        requiredPathIds: ['p-side-gallery', 'p-gallery-toilet'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
    ],
  };
}
