import type { AccessSnapshot } from '@accessrelay/contracts';

function cafeSource(slug: string) {
  return {
    url: `https://cafes.example/${slug}/access`,
    label: `${slug} demo access sheet`,
    publisherRole: 'operator',
  } as const;
}

export function cafeDemoDocument(
  publicId: string,
  seedTime: string,
  widthCm: number,
): Omit<AccessSnapshot, 'revision' | 'publishedAt'> {
  const seedMs = Date.parse(seedTime);
  if (Number.isNaN(seedMs)) throw new Error(`Invalid seedTime: ${seedTime}`);
  const observedAt = new Date(seedMs).toISOString();
  const stableUntil = new Date(seedMs + 30 * 24 * 60 * 60 * 1000).toISOString();
  const source = cafeSource(publicId);

  return {
    schemaVersion: '1.0',
    venueId: publicId,
    dataMode: 'demo',
    timeZone: 'UTC',
    pathInventoryComplete: true,
    nodes: [
      { id: 'ent-front', kind: 'entrance' },
      { id: 'din-1', kind: 'dining' },
      { id: 'toi-1', kind: 'toilet' },
    ],
    facts: [
      {
        id: 'w-seg-front',
        subjectId: 'seg-front',
        property: 'clear_width_cm',
        value: widthCm,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-front',
        subjectId: 'seg-front',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'w-seg-toi',
        subjectId: 'seg-toi',
        property: 'clear_width_cm',
        value: widthCm,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source,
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
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-toilet-present',
        subjectId: 'toi-1',
        property: 'toilet_present',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-toilet-grab',
        subjectId: 'toi-1',
        property: 'toilet_grab_rails',
        value: publicId === 'cafe-riverside',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
    ],
    segments: [
      { id: 'seg-front', from: 'ent-front', to: 'din-1', factIds: ['w-seg-front', 's-seg-front'] },
      { id: 'seg-toi', from: 'din-1', to: 'toi-1', factIds: ['w-seg-toi', 's-seg-toi'] },
    ],
    paths: [
      { id: 'p-dining', from: 'ent-front', to: 'din-1', segmentIds: ['seg-front'], factIds: [] },
      {
        id: 'p-toilet',
        from: 'din-1',
        to: 'toi-1',
        segmentIds: ['seg-toi'],
        factIds: ['f-toilet-present', 'f-toilet-grab'],
      },
    ],
    visitOptions: [
      {
        id: 'opt-lunch',
        label: 'Lunch seating',
        requiredPathIds: ['p-dining', 'p-toilet'],
        opensAt: '08:00',
        closesAt: '16:00',
      },
    ],
  };
}
