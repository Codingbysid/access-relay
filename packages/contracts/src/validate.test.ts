import { describe, expect, it } from 'vitest';
import { FACT_PROPERTIES, REASON_CODES, TOILET_FEATURES } from './index.js';
import { accessFactSchema, accessSnapshotSchema } from './schemas.js';
import { MAX_PUBLIC_SNAPSHOT_BYTES, validateAccessSnapshot, validateRequirementProfile } from './validate.js';

const SOURCE = {
  url: 'https://museum.example/access',
  label: 'Demo access sheet',
  publisherRole: 'operator',
};

function snapshot(patch?: Record<string, unknown>) {
  return {
    schemaVersion: '1.0',
    venueId: 'museum-demo',
    revision: 1,
    publishedAt: '2026-12-08T09:00:00.000Z',
    dataMode: 'demo',
    timeZone: 'UTC',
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
        observedAt: '2026-12-08T09:00:00.000Z',
        validUntil: '2026-12-31T00:00:00.000Z',
      },
      {
        id: 's-seg-main',
        subjectId: 'seg-main',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt: '2026-12-08T09:00:00.000Z',
        validUntil: '2026-12-31T00:00:00.000Z',
      },
    ],
    nodes: [
      { id: 'ent-main', kind: 'entrance' },
      { id: 'gal-1', kind: 'gallery' },
    ],
    segments: [{ id: 'seg-main', from: 'ent-main', to: 'gal-1', factIds: ['w-seg-main', 's-seg-main'] }],
    paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'], factIds: [] }],
    visitOptions: [
      {
        id: 'opt-main',
        label: 'Main visit',
        requiredPathIds: ['p-main'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
    ],
    pathInventoryComplete: true,
    ...patch,
  };
}

const profile = {
  schemaVersion: '1.0',
  requirements: [{ id: 'req-width', kind: 'min_clear_width_cm', value: 85, required: true }],
  visit: {
    startsAt: '2026-12-08T10:30:00.000Z',
    endsAt: '2026-12-08T12:00:00.000Z',
    timeZone: 'UTC',
  },
};

describe('contract schemas', () => {
  it('accepts a connected snapshot and a requirement profile', () => {
    expect(validateAccessSnapshot(snapshot()).ok).toBe(true);
    expect(validateRequirementProfile(profile).ok).toBe(true);
  });

  it('freezes the reason codes and property registry used by the schemas', () => {
    expect([...REASON_CODES]).toEqual([
      'SUPPORTED',
      'WIDTH_BELOW_REQUIREMENT',
      'STEP_PRESENT',
      'FACILITY_UNAVAILABLE',
      'MISSING_FACT',
      'STALE_FACT',
      'CONFLICTING_FACTS',
      'UNSUPPORTED_REQUIREMENT',
      'PATH_INCOMPLETE',
      'OUTSIDE_OPENING_INTERVAL',
      'FUTURE_STATUS_UNCONFIRMED',
    ]);
    expect(accessFactSchema.properties.property.enum).toEqual([...FACT_PROPERTIES]);
    expect([...TOILET_FEATURES]).toEqual(['present', 'grab_rails']);
    expect(accessSnapshotSchema.properties.schemaVersion).toMatchObject({ const: '1.0' });
  });

  it('rejects a generic accessible label instead of a supported property', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    const width = facts[0];
    if (!width) throw new Error('missing fact');
    width.property = 'accessible';
    width.value = true;
    delete width.unit;
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
  });

  it('rejects an extra field on the snapshot', () => {
    expect(validateAccessSnapshot({ ...snapshot(), accessible: true }).ok).toBe(false);
  });

  it('rejects an unsupported schema version', () => {
    expect(validateAccessSnapshot(snapshot({ schemaVersion: '9.0' })).ok).toBe(false);
  });

  it('rejects duplicate fact ids', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    const copy = { ...facts[0], id: 'w-seg-main' };
    facts.push(copy);
    expect(validateAccessSnapshot(body).ok).toBe(false);
  });

  it('rejects a segment that points at a missing node', () => {
    const body = snapshot();
    const segment = (body.segments as Array<Record<string, unknown>>)[0];
    if (!segment) throw new Error('missing segment');
    segment.from = 'ent-missing';
    expect(validateAccessSnapshot(body).ok).toBe(false);
  });

  it('rejects a declared path whose segments do not connect', () => {
    const body = snapshot();
    (body.nodes as Array<{ id: string; kind: string }>).push({ id: 'ent-side', kind: 'entrance' });
    const path = (body.paths as Array<Record<string, unknown>>)[0];
    if (!path) throw new Error('missing path');
    path.from = 'ent-side';
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/does not continue/);
  });

  it('rejects borrowing another segment fact onto this segment', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    facts.push({
      id: 'w-other',
      subjectId: 'seg-other',
      property: 'clear_width_cm',
      value: 120,
      unit: 'cm',
      state: 'known',
      basis: 'demo',
      source: SOURCE,
      observedAt: '2026-12-08T09:00:00.000Z',
      validUntil: '2026-12-31T00:00:00.000Z',
    });
    (body.nodes as Array<{ id: string; kind: string }>).push({ id: 'jun-1', kind: 'junction' });
    (body.segments as Array<Record<string, unknown>>).push({
      id: 'seg-other',
      from: 'gal-1',
      to: 'jun-1',
      factIds: ['w-seg-main'],
    });
    (body.paths as Array<Record<string, unknown>>).push({
      id: 'p-other',
      from: 'gal-1',
      to: 'jun-1',
      segmentIds: ['seg-other'],
      factIds: [],
    });
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/subject is seg-main/);
  });

  it('rejects a non-centimetre unit, NaN, and infinity', () => {
    const wrongUnit = snapshot();
    const unitFact = (wrongUnit.facts as Array<Record<string, unknown>>)[0];
    if (!unitFact) throw new Error('missing fact');
    unitFact.unit = 'in';
    expect(validateAccessSnapshot(wrongUnit).ok).toBe(false);

    const nan = snapshot();
    const nanFact = (nan.facts as Array<Record<string, unknown>>)[0];
    if (!nanFact) throw new Error('missing fact');
    nanFact.value = Number.NaN;
    expect(validateAccessSnapshot(nan).ok).toBe(false);

    const infinite = snapshot();
    const infiniteFact = (infinite.facts as Array<Record<string, unknown>>)[0];
    if (!infiniteFact) throw new Error('missing fact');
    infiniteFact.value = Number.POSITIVE_INFINITY;
    expect(validateAccessSnapshot(infinite).ok).toBe(false);
  });

  it('rejects a negative width requirement and an unknown toilet feature', () => {
    expect(validateRequirementProfile({
      ...profile,
      requirements: [{ id: 'req-width', kind: 'min_clear_width_cm', value: 0, required: true }],
    }).ok).toBe(false);
    expect(validateRequirementProfile({
      ...profile,
      requirements: [{ id: 'req-toilet', kind: 'toilet_feature', feature: 'hoist', required: true }],
    }).ok).toBe(false);
  });

  it('rejects a reversed applicability interval', () => {
    const body = snapshot();
    const width = (body.facts as Array<Record<string, unknown>>)[0];
    if (!width) throw new Error('missing fact');
    width.appliesFrom = '2026-12-10T00:00:00.000Z';
    width.appliesUntil = '2026-12-09T00:00:00.000Z';
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/applicability/);
  });

  it('rejects a snapshot larger than 256 KiB', () => {
    const result = validateAccessSnapshot({ ...snapshot(), padding: 'x'.repeat(MAX_PUBLIC_SNAPSHOT_BYTES) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]).toMatch(/maximum/);
  });

  it('rejects a visit whose end is not after its start', () => {
    const result = validateRequirementProfile({
      ...profile,
      visit: { ...profile.visit, endsAt: profile.visit.startsAt },
    });
    expect(result.ok).toBe(false);
  });
});
