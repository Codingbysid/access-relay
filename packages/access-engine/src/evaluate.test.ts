import { ContractValidationError, type AccessFact, type AccessSnapshot, type Assessment, type Requirement } from '@accessrelay/contracts';
import { describe, expect, it } from 'vitest';
import { aggregateAnd, aggregateOr, evaluate, isFactFresh, rankAssessments } from './evaluate.js';

const T0 = '2026-12-08T10:00:00.000Z';
const SOURCE = {
  url: 'https://museum.example/access',
  label: 'Demo access sheet',
  publisherRole: 'operator',
} as const;

function fact(input: {
  id: string;
  subjectId: string;
  property: AccessFact['property'];
  value: AccessFact['value'];
  state?: AccessFact['state'];
  observedAt?: AccessFact['observedAt'];
  validUntil?: AccessFact['validUntil'];
  appliesFrom?: string;
  appliesUntil?: string;
}): AccessFact {
  const state = input.state ?? 'known';
  const built: AccessFact = {
    id: input.id,
    subjectId: input.subjectId,
    property: input.property,
    value: input.value,
    state,
    basis: 'demo',
    source: SOURCE,
    observedAt: input.observedAt === undefined ? '2026-12-08T09:00:00.000Z' : input.observedAt,
    validUntil: input.validUntil === undefined ? '2026-12-31T00:00:00.000Z' : input.validUntil,
  };
  if (input.property === 'clear_width_cm' && state === 'known') built.unit = 'cm';
  if (input.appliesFrom !== undefined) built.appliesFrom = input.appliesFrom;
  if (input.appliesUntil !== undefined) built.appliesUntil = input.appliesUntil;
  return built;
}

interface SegmentInput {
  id: string;
  from: string;
  to: string;
  widthCm?: number;
  stepFree?: boolean;
  width?: Partial<AccessFact>;
  step?: Partial<AccessFact>;
  extra?: AccessFact[];
}

function scene(input: {
  segments: SegmentInput[];
  paths: Array<{ id: string; from: string; to: string; segmentIds: string[]; facilities?: AccessFact[] }>;
  options?: Array<{ id: string; label?: string; pathIds: string[]; opensAt?: string; closesAt?: string }>;
  pathInventoryComplete?: boolean;
  dataMode?: AccessSnapshot['dataMode'];
  timeZone?: string;
}): AccessSnapshot {
  const facts: AccessFact[] = [];
  const segments = input.segments.map((segment) => {
    const factIds: string[] = [];
    if (segment.widthCm !== undefined) {
      const id = `w-${segment.id}`;
      facts.push(fact({
        id,
        subjectId: segment.id,
        property: 'clear_width_cm',
        value: segment.widthCm,
        ...segment.width,
        ...(segment.width?.value === undefined ? {} : { value: segment.width.value }),
      }));
      // Re-apply identity after the partial spread inside fact().
      const created = facts[facts.length - 1];
      if (created) {
        created.id = id;
        created.subjectId = segment.id;
        created.property = 'clear_width_cm';
        if (created.state === 'known' && created.property === 'clear_width_cm') created.unit = 'cm';
        if (created.state === 'unknown') {
          delete created.unit;
          created.value = null;
        }
      }
      factIds.push(id);
    }
    if (segment.stepFree !== undefined) {
      const id = `s-${segment.id}`;
      facts.push(fact({
        id,
        subjectId: segment.id,
        property: 'step_free',
        value: segment.stepFree,
        ...segment.step,
      }));
      const created = facts[facts.length - 1];
      if (created) {
        created.id = id;
        created.subjectId = segment.id;
        created.property = 'step_free';
        delete created.unit;
      }
      factIds.push(id);
    }
    for (const extra of segment.extra ?? []) {
      facts.push(extra);
      factIds.push(extra.id);
    }
    return { id: segment.id, from: segment.from, to: segment.to, factIds };
  });

  const paths = input.paths.map((path) => {
    for (const facility of path.facilities ?? []) facts.push(facility);
    return {
      id: path.id,
      from: path.from,
      to: path.to,
      segmentIds: path.segmentIds,
      factIds: (path.facilities ?? []).map((item) => item.id),
    };
  });

  const nodeIds = new Set<string>();
  for (const segment of segments) {
    nodeIds.add(segment.from);
    nodeIds.add(segment.to);
  }
  for (const path of paths) {
    nodeIds.add(path.from);
    nodeIds.add(path.to);
  }
  for (const item of facts) {
    if (item.property === 'lift_state' || item.property === 'toilet_present' || item.property === 'toilet_grab_rails') {
      nodeIds.add(item.subjectId);
    }
  }

  const options = input.options ?? [
    { id: 'opt-main', label: 'Main visit', pathIds: paths.map((path) => path.id), opensAt: '09:00', closesAt: '17:00' },
  ];

  return {
    schemaVersion: '1.0',
    venueId: 'museum-demo',
    revision: 1,
    publishedAt: '2026-12-08T09:00:00.000Z',
    dataMode: input.dataMode ?? 'demo',
    timeZone: input.timeZone ?? 'UTC',
    facts,
    nodes: [...nodeIds].map((id) => ({ id, kind: nodeKind(id) })),
    segments,
    paths,
    visitOptions: options.map((option) => ({
      id: option.id,
      label: option.label ?? 'Visit option',
      requiredPathIds: option.pathIds,
      opensAt: option.opensAt ?? '09:00',
      closesAt: option.closesAt ?? '17:00',
    })),
    pathInventoryComplete: input.pathInventoryComplete ?? true,
  };
}

function nodeKind(id: string): AccessSnapshot['nodes'][number]['kind'] {
  if (id.startsWith('toi') || id.includes('toilet')) return 'toilet';
  if (id.includes('gal')) return 'gallery';
  if (id.includes('din')) return 'dining';
  if (id.includes('ent')) return 'entrance';
  return 'junction';
}

function corridor(input?: {
  widthCm?: number;
  stepFree?: boolean;
  omitWidth?: boolean;
  omitStep?: boolean;
  width?: Partial<AccessFact>;
  step?: Partial<AccessFact>;
  extra?: AccessFact[];
  facilities?: AccessFact[];
  pathInventoryComplete?: boolean;
  dataMode?: AccessSnapshot['dataMode'];
  timeZone?: string;
  opensAt?: string;
  closesAt?: string;
}): AccessSnapshot {
  return scene({
    segments: [
      {
        id: 'seg-main',
        from: 'ent-main',
        to: 'gal-1',
        ...(input?.omitWidth ? {} : { widthCm: input?.widthCm ?? 90 }),
        ...(input?.omitStep ? {} : { stepFree: input?.stepFree ?? true }),
        ...(input?.width ? { width: input.width } : {}),
        ...(input?.step ? { step: input.step } : {}),
        ...(input?.extra ? { extra: input.extra } : {}),
      },
    ],
    paths: [
      { id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'], facilities: input?.facilities },
    ],
    ...(input?.opensAt || input?.closesAt
      ? { options: [{ id: 'opt-main', pathIds: ['p-main'], opensAt: input.opensAt, closesAt: input.closesAt }] }
      : {}),
    pathInventoryComplete: input?.pathInventoryComplete,
    dataMode: input?.dataMode,
    timeZone: input?.timeZone,
  });
}

function widthReq(value: number, required = true, id = 'req-width'): Requirement {
  return { id, kind: 'min_clear_width_cm', value, required };
}
function stepReq(required = true, id = 'req-step'): Requirement {
  return { id, kind: 'step_free', required };
}
function toiletReq(feature: 'present' | 'grab_rails', required = true, id = `req-${feature}`): Requirement {
  return { id, kind: 'toilet_feature', feature, required };
}
function unassessed(text = 'A hoist is required', required = true): Requirement {
  return { id: 'req-unassessed', kind: 'unassessed', text, required };
}

function run(
  requirements: Requirement[],
  snapshot: AccessSnapshot,
  time = T0,
  visit?: Partial<{ startsAt: string; endsAt: string; timeZone: string }>,
): Assessment {
  const results = evaluate(
    {
      schemaVersion: '1.0',
      requirements,
      visit: {
        startsAt: '2026-12-08T10:30:00.000Z',
        endsAt: '2026-12-08T12:00:00.000Z',
        timeZone: 'UTC',
        ...visit,
      },
    },
    snapshot,
    time,
  );
  const found = results.find((item) => item.visitOptionId === 'opt-main');
  if (!found) throw new Error(`opt-main missing from ${results.map((item) => item.visitOptionId).join(', ')}`);
  return found;
}

function check(assessment: Assessment, requirementId: string) {
  const found = assessment.checks.find((item) => item.requirementId === requirementId);
  if (!found) throw new Error(`missing check ${requirementId}`);
  return found;
}

function withoutFact(snapshot: AccessSnapshot, factId: string): AccessSnapshot {
  return {
    ...snapshot,
    facts: snapshot.facts.filter((item) => item.id !== factId),
    segments: snapshot.segments.map((segment) => ({
      ...segment,
      factIds: segment.factIds.filter((id) => id !== factId),
    })),
    paths: snapshot.paths.map((path) => ({
      ...path,
      factIds: path.factIds.filter((id) => id !== factId),
    })),
  };
}

describe('aggregate helpers', () => {
  it('lets a conflict win over unknown and meets on one path', () => {
    expect(aggregateAnd(['meets', 'unknown', 'conflicts'])).toBe('conflicts');
    expect(aggregateAnd(['meets', 'unknown'])).toBe('unknown');
    expect(aggregateAnd(['meets', 'meets'])).toBe('meets');
    expect(aggregateAnd([])).toBe('meets');
  });

  it('lets one meeting alternative win, and keeps an incomplete inventory unknown', () => {
    expect(aggregateOr(['conflicts', 'meets'], false)).toBe('meets');
    expect(aggregateOr(['conflicts', 'unknown'], true)).toBe('unknown');
    expect(aggregateOr(['conflicts', 'conflicts'], false)).toBe('unknown');
    expect(aggregateOr(['conflicts', 'conflicts'], true)).toBe('conflicts');
  });

  it('treats a fact as fresh at the validUntil instant and stale immediately after', () => {
    const fresh = fact({ id: 'f-width', subjectId: 'seg-main', property: 'clear_width_cm', value: 90, validUntil: T0 });
    expect(isFactFresh(fresh, Date.parse(T0))).toBe(true);
    expect(isFactFresh(fresh, Date.parse(T0) + 1)).toBe(false);
    expect(isFactFresh({ ...fresh, observedAt: null }, Date.parse(T0))).toBe(false);
    expect(isFactFresh({ ...fresh, validUntil: null }, Date.parse(T0))).toBe(false);
    expect(isFactFresh({ ...fresh, state: 'unknown', value: null, unit: undefined }, Date.parse(T0))).toBe(false);
  });
});

describe('width boundaries', () => {
  it('meets an exact clear-width threshold', () => {
    const result = run([widthReq(90)], corridor({ widthCm: 90 }));
    expect(result.status).toBe('meets');
    expect(check(result, 'req-width')).toMatchObject({
      status: 'meets',
      reasonCode: 'SUPPORTED',
      factIds: ['w-seg-main'],
      pathId: 'p-main',
    });
    expect(check(result, 'opening:opt-main').status).toBe('meets');
  });

  it('conflicts when the doorway is below the chosen width', () => {
    const result = run([widthReq(90)], corridor({ widthCm: 89 }));
    expect(result.status).toBe('conflicts');
    expect(check(result, 'req-width')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'WIDTH_BELOW_REQUIREMENT',
      factIds: ['w-seg-main'],
    });
  });

  it('meets when the doorway is wider than the chosen width', () => {
    expect(run([widthReq(85)], corridor({ widthCm: 90 })).status).toBe('meets');
  });

  it('does not treat a missing width as a measurement', () => {
    const result = run([widthReq(90)], corridor({ omitWidth: true }));
    expect(result.status).toBe('unknown');
    expect(check(result, 'req-width').reasonCode).toBe('MISSING_FACT');
  });

  it('does not treat an unknown-state width value as evidence', () => {
    const result = run([widthReq(90)], corridor({
      width: { state: 'unknown', value: null, observedAt: null, validUntil: null },
    }));
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'MISSING_FACT' });
  });

  it('returns stale when validUntil is missing', () => {
    const result = run([widthReq(90)], corridor({ width: { validUntil: null } }));
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'STALE_FACT' });
  });

  it('returns stale when observedAt is missing', () => {
    const result = run([widthReq(90)], corridor({ width: { observedAt: null } }));
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'STALE_FACT' });
  });

  it('keeps a measurement fresh when evaluationTime equals validUntil', () => {
    const result = run([widthReq(90)], corridor({ width: { validUntil: T0 } }), T0);
    expect(check(result, 'req-width').status).toBe('meets');
  });

  it('marks a measurement stale one millisecond after validUntil', () => {
    const result = run(
      [widthReq(90)],
      corridor({ width: { validUntil: '2026-12-08T09:59:59.999Z' } }),
      T0,
    );
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'STALE_FACT' });
  });

  it('uses the narrowest doorway on a multi-segment path', () => {
    const snapshot = scene({
      segments: [
        { id: 'seg-a', from: 'ent-main', to: 'jun-1', widthCm: 100, stepFree: true },
        { id: 'seg-b', from: 'jun-1', to: 'gal-1', widthCm: 70, stepFree: true },
      ],
      paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-a', 'seg-b'] }],
    });
    const blocked = run([widthReq(80)], snapshot);
    expect(check(blocked, 'req-width')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'WIDTH_BELOW_REQUIREMENT',
      factIds: ['w-seg-b'],
    });
    const clear = scene({
      segments: [
        { id: 'seg-a', from: 'ent-main', to: 'jun-1', widthCm: 100, stepFree: true },
        { id: 'seg-b', from: 'jun-1', to: 'gal-1', widthCm: 85, stepFree: true },
      ],
      paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-a', 'seg-b'] }],
    });
    expect(run([widthReq(80)], clear).status).toBe('meets');
  });
});

describe('step-free and conflicting claims', () => {
  it('meets a fresh step-free path', () => {
    expect(check(run([stepReq()], corridor()), 'req-step').status).toBe('meets');
  });

  it('conflicts when a step is present', () => {
    const result = run([stepReq()], corridor({ stepFree: false }));
    expect(check(result, 'req-step')).toMatchObject({ status: 'conflicts', reasonCode: 'STEP_PRESENT' });
    expect(result.status).toBe('conflicts');
  });

  it('returns unknown when step-free evidence is missing', () => {
    expect(check(run([stepReq()], corridor({ omitStep: true })), 'req-step').reasonCode).toBe('MISSING_FACT');
  });

  it('lets a proven step win over a doorway that meets', () => {
    const result = run([widthReq(80), stepReq()], corridor({ widthCm: 90, stepFree: false }));
    expect(result.status).toBe('conflicts');
    expect(check(result, 'req-width').status).toBe('meets');
    expect(check(result, 'req-step').reasonCode).toBe('STEP_PRESENT');
  });

  it('stays unknown when one required fact is missing and another meets', () => {
    const result = run([widthReq(80), stepReq()], corridor({ widthCm: 90, omitStep: true }));
    expect(result.status).toBe('unknown');
    expect(check(result, 'req-step').reasonCode).toBe('MISSING_FACT');
  });

  it('returns unknown when two current width claims disagree', () => {
    const result = run([widthReq(80)], corridor({
      widthCm: 90,
      extra: [fact({ id: 'w-other', subjectId: 'seg-main', property: 'clear_width_cm', value: 70 })],
    }));
    expect(check(result, 'req-width')).toMatchObject({
      status: 'unknown',
      reasonCode: 'CONFLICTING_FACTS',
      factIds: ['w-other', 'w-seg-main'],
    });
    expect(result.status).toBe('unknown');
  });

  it('meets when duplicate claims agree', () => {
    const result = run([widthReq(80)], corridor({
      widthCm: 90,
      extra: [fact({ id: 'w-copy', subjectId: 'seg-main', property: 'clear_width_cm', value: 90 })],
    }));
    expect(check(result, 'req-width')).toMatchObject({
      status: 'meets',
      factIds: ['w-copy', 'w-seg-main'],
    });
  });

  it('uses the fresh claim and ignores a stale disagreement', () => {
    const result = run([widthReq(80)], corridor({
      widthCm: 90,
      extra: [fact({
        id: 'w-old',
        subjectId: 'seg-main',
        property: 'clear_width_cm',
        value: 70,
        validUntil: '2026-12-08T09:00:00.000Z',
      })],
    }));
    expect(check(result, 'req-width')).toMatchObject({ status: 'meets', factIds: ['w-seg-main'] });
  });
});

describe('alternative paths', () => {
  function entrances(widths: { main: number | undefined; side: number | undefined }, complete = true) {
    return scene({
      pathInventoryComplete: complete,
      segments: [
        {
          id: 'seg-main',
          from: 'ent-main',
          to: 'gal-1',
          stepFree: true,
          ...(widths.main === undefined ? {} : { widthCm: widths.main }),
        },
        {
          id: 'seg-side',
          from: 'ent-side',
          to: 'gal-1',
          stepFree: true,
          ...(widths.side === undefined ? {} : { widthCm: widths.side }),
        },
      ],
      paths: [
        { id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'] },
        { id: 'p-side', from: 'ent-side', to: 'gal-1', segmentIds: ['seg-side'] },
      ],
    });
  }

  it('meets when a second entrance satisfies the width the first entrance misses', () => {
    const result = run([widthReq(85)], entrances({ main: 70, side: 90 }));
    expect(check(result, 'req-width')).toMatchObject({
      status: 'meets',
      pathId: 'p-side',
      factIds: ['w-seg-side'],
    });
    expect(result.status).toBe('meets');
  });

  it('conflicts when every declared alternative is too narrow and the inventory is complete', () => {
    const result = run([widthReq(85)], entrances({ main: 70, side: 80 }));
    expect(result.status).toBe('conflicts');
    expect(check(result, 'req-width').reasonCode).toBe('WIDTH_BELOW_REQUIREMENT');
  });

  it('stays unknown when every declared alternative conflicts but the inventory is incomplete', () => {
    const result = run([widthReq(85)], entrances({ main: 70, side: 80 }, false));
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'PATH_INCOMPLETE' });
    expect(result.limitations).toContain(
      'The published path inventory is incomplete; an undeclared route was not assessed.',
    );
  });

  it('stays unknown when the only alternative to a conflict is missing evidence', () => {
    const result = run([widthReq(85)], entrances({ main: 70, side: undefined }));
    expect(result.status).toBe('unknown');
    expect(check(result, 'req-width').reasonCode).toBe('MISSING_FACT');
  });

  it('meets through one evidenced route even when the inventory is incomplete', () => {
    const result = run([widthReq(85)], entrances({ main: 70, side: 90 }, false));
    expect(result.status).toBe('meets');
  });

  it('offers the ground-floor entrance when the lift route is unavailable', () => {
    const snapshot = scene({
      segments: [
        { id: 'seg-lift', from: 'ent-main', to: 'gal-1', widthCm: 90, stepFree: true },
        { id: 'seg-ground', from: 'ent-side', to: 'gal-1', widthCm: 90, stepFree: true },
      ],
      paths: [
        {
          id: 'p-lift',
          from: 'ent-main',
          to: 'gal-1',
          segmentIds: ['seg-lift'],
          facilities: [fact({ id: 'f-lift', subjectId: 'ent-main', property: 'lift_state', value: 'unavailable' })],
        },
        { id: 'p-ground', from: 'ent-side', to: 'gal-1', segmentIds: ['seg-ground'] },
      ],
    });
    const result = run([stepReq()], snapshot);
    expect(check(result, 'req-step')).toMatchObject({ status: 'meets', pathId: 'p-ground' });
    expect(result.status).toBe('meets');
  });
});

describe('toilets and path consistency', () => {
  function toiletSnapshot(stepFree: boolean, present: boolean | undefined, grab: boolean | undefined) {
    const facilities: AccessFact[] = [];
    if (present !== undefined) {
      facilities.push(fact({ id: 'f-present', subjectId: 'toi-1', property: 'toilet_present', value: present }));
    }
    if (grab !== undefined) {
      facilities.push(fact({ id: 'f-grab', subjectId: 'toi-1', property: 'toilet_grab_rails', value: grab }));
    }
    return scene({
      segments: [
        { id: 'seg-gal', from: 'ent-main', to: 'gal-1', widthCm: 100, stepFree: true },
        { id: 'seg-toi', from: 'gal-1', to: 'toi-1', widthCm: 90, stepFree },
      ],
      paths: [
        { id: 'p-gal', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-gal'] },
        { id: 'p-toi', from: 'gal-1', to: 'toi-1', segmentIds: ['seg-toi'], facilities },
      ],
    });
  }

  it('meets toilet features only when the access path is usable', () => {
    const result = run(
      [toiletReq('present'), toiletReq('grab_rails')],
      toiletSnapshot(true, true, true),
    );
    expect(result.status).toBe('meets');
    expect(check(result, 'req-present').status).toBe('meets');
    expect(check(result, 'req-grab_rails').status).toBe('meets');
  });

  it('conflicts when the toilet is behind a step, even if the fixture exists', () => {
    const result = run([toiletReq('present')], toiletSnapshot(false, true, true));
    expect(check(result, 'req-present')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'STEP_PRESENT',
      pathId: 'p-toi',
    });
    expect(result.status).toBe('conflicts');
  });

  it('conflicts when the toilet is reported absent', () => {
    const result = run([toiletReq('present')], toiletSnapshot(true, false, true));
    expect(check(result, 'req-present')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'FACILITY_UNAVAILABLE',
    });
  });

  it('stays unknown when grab rails were not published', () => {
    const result = run([toiletReq('grab_rails')], toiletSnapshot(true, true, undefined));
    expect(check(result, 'req-grab_rails')).toMatchObject({ status: 'unknown', reasonCode: 'MISSING_FACT' });
    expect(result.status).toBe('unknown');
  });

  it('conflicts when grab rails are reported absent', () => {
    const result = run([toiletReq('grab_rails')], toiletSnapshot(true, true, false));
    expect(check(result, 'req-grab_rails').reasonCode).toBe('FACILITY_UNAVAILABLE');
  });

  it('does not borrow a wide gallery doorway for a toilet path that has no width', () => {
    const snapshot = scene({
      segments: [
        { id: 'seg-gal', from: 'ent-main', to: 'gal-1', widthCm: 100, stepFree: true },
        { id: 'seg-toi', from: 'gal-1', to: 'toi-1', stepFree: true },
      ],
      paths: [
        { id: 'p-gal', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-gal'] },
        { id: 'p-toi', from: 'gal-1', to: 'toi-1', segmentIds: ['seg-toi'] },
      ],
    });
    const result = run([widthReq(90)], snapshot);
    expect(result.status).toBe('unknown');
    expect(check(result, 'req-width').reasonCode).toBe('MISSING_FACT');
    expect(check(result, 'req-width').factIds).not.toContain('w-seg-gal');
  });
});

describe('lifts, future visits, and opening hours', () => {
  function liftScene(value: 'operational' | 'unavailable', patch?: Partial<AccessFact>, timeZone = 'UTC') {
    return corridor({
      timeZone,
      facilities: [
        fact({
          id: 'f-lift',
          subjectId: 'ent-main',
          property: 'lift_state',
          value,
          ...patch,
        }),
      ],
    });
  }

  it('conflicts when the lift is unavailable on the visit day', () => {
    const result = run([stepReq()], liftScene('unavailable'));
    expect(check(result, 'req-step')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'FACILITY_UNAVAILABLE',
      factIds: ['f-lift'],
    });
    expect(result.limitations).not.toContain(
      'Lift operational status is a same-day planning assumption and needs reconfirmation near the visit.',
    );
  });

  it('meets a same-day operational lift only as a reconfirmation assumption', () => {
    const result = run([stepReq()], liftScene('operational'));
    expect(result.status).toBe('meets');
    expect(result.limitations).toContain(
      'Lift operational status is a same-day planning assumption and needs reconfirmation near the visit.',
    );
  });

  it('does not treat a current operational reading as a future visit date', () => {
    const result = run([stepReq()], liftScene('operational'), T0, {
      startsAt: '2026-12-09T10:00:00.000Z',
      endsAt: '2026-12-09T12:00:00.000Z',
    });
    expect(check(result, 'req-step')).toMatchObject({
      status: 'unknown',
      reasonCode: 'FUTURE_STATUS_UNCONFIRMED',
    });
  });

  it('conflicts when a stated outage window covers a future visit', () => {
    const result = run(
      [stepReq()],
      liftScene('unavailable', {
        appliesFrom: '2026-12-09T00:00:00.000Z',
        appliesUntil: '2026-12-10T00:00:00.000Z',
      }),
      T0,
      { startsAt: '2026-12-09T10:00:00.000Z', endsAt: '2026-12-09T12:00:00.000Z' },
    );
    expect(check(result, 'req-step')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'FACILITY_UNAVAILABLE',
    });
  });

  it('does not apply an outage window that misses the visit', () => {
    const result = run(
      [stepReq()],
      liftScene('unavailable', {
        appliesFrom: '2026-12-10T00:00:00.000Z',
        appliesUntil: '2026-12-11T00:00:00.000Z',
      }),
      T0,
      { startsAt: '2026-12-09T10:00:00.000Z', endsAt: '2026-12-09T12:00:00.000Z' },
    );
    expect(check(result, 'req-step').status).toBe('unknown');
    expect(check(result, 'req-step').reasonCode).not.toBe('FACILITY_UNAVAILABLE');
  });

  it('returns stale for an expired lift status', () => {
    const result = run([stepReq()], liftScene('operational', { validUntil: '2026-12-08T09:00:00.000Z' }));
    expect(check(result, 'req-step')).toMatchObject({ status: 'unknown', reasonCode: 'STALE_FACT' });
  });

  it('uses the venue time zone when deciding whether a lift reading is still same-day', () => {
    // 20:00Z on 8 Dec is 01:30 on 9 Dec in Asia/Kolkata. The visit is later that Kolkata day.
    const result = run(
      [stepReq()],
      liftScene('operational', undefined, 'Asia/Kolkata'),
      '2026-12-08T20:00:00.000Z',
      {
        startsAt: '2026-12-09T04:30:00.000Z',
        endsAt: '2026-12-09T06:00:00.000Z',
        timeZone: 'Asia/Kolkata',
      },
    );
    expect(result.status).toBe('meets');
    expect(check(result, 'req-step').reasonCode).toBe('SUPPORTED');
  });

  it('conflicts when the visit is outside the opening interval', () => {
    const result = run([widthReq(80)], corridor({ opensAt: '13:00', closesAt: '17:00' }));
    expect(check(result, 'opening:opt-main')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'OUTSIDE_OPENING_INTERVAL',
    });
    expect(result.status).toBe('conflicts');
  });

  it('conflicts when the visit ends after an absolute closing instant', () => {
    const result = run([widthReq(80)], corridor({
      opensAt: '2026-12-08T09:00:00.000Z',
      closesAt: '2026-12-08T11:00:00.000Z',
    }));
    expect(result.status).toBe('conflicts');
    expect(check(result, 'opening:opt-main').reasonCode).toBe('OUTSIDE_OPENING_INTERVAL');
  });
});

describe('unknown requirements, monotonicity, and reporting', () => {
  it('keeps an unassessed requirement unknown and blocks a positive result', () => {
    const result = run([widthReq(80), unassessed()], corridor({ widthCm: 90 }));
    expect(check(result, 'req-unassessed')).toMatchObject({
      status: 'unknown',
      reasonCode: 'UNSUPPORTED_REQUIREMENT',
    });
    expect(result.status).toBe('unknown');
  });

  it('does not let an optional width miss block a required step-free path', () => {
    const result = run([stepReq(true), widthReq(100, false)], corridor({ widthCm: 90, stepFree: true }));
    expect(check(result, 'req-width').status).toBe('conflicts');
    expect(result.status).toBe('meets');
  });

  it('lets an optional unassessed need block a positive claim', () => {
    const result = run([stepReq(), unassessed('Turning space', false)], corridor());
    expect(result.status).toBe('unknown');
  });

  it('adding an unmet hard constraint cannot improve a result', () => {
    const order = { meets: 0, unknown: 1, conflicts: 2 };
    const meeting = corridor({ widthCm: 90, stepFree: false });
    const before = run([widthReq(80)], meeting);
    const after = run([widthReq(80), stepReq()], meeting);
    expect(before.status).toBe('meets');
    expect(after.status).toBe('conflicts');
    expect(order[after.status]).toBeGreaterThan(order[before.status]);

    const unknownBefore = run([widthReq(80)], corridor({ omitWidth: true, stepFree: false }));
    const unknownAfter = run([widthReq(80), stepReq()], corridor({ omitWidth: true, stepFree: false }));
    expect(unknownBefore.status).toBe('unknown');
    expect(unknownAfter.status).not.toBe('meets');
    expect(order[unknownAfter.status]).toBeGreaterThanOrEqual(order[unknownBefore.status]);
  });

  it('removing required evidence cannot turn unknown into meets', () => {
    const stale = corridor({ width: { validUntil: '2026-12-08T09:00:00.000Z' } });
    const before = run([widthReq(80)], stale);
    expect(before.status).toBe('unknown');
    const after = run([widthReq(80)], withoutFact(stale, 'w-seg-main'));
    expect(after.status).toBe('unknown');
    expect(after.status).not.toBe('meets');
    expect(check(after, 'req-width').reasonCode).toBe('MISSING_FACT');
  });

  it('removing the supporting measurement changes meets to unknown', () => {
    const snapshot = corridor({ widthCm: 90 });
    expect(run([widthReq(80)], snapshot).status).toBe('meets');
    expect(run([widthReq(80)], withoutFact(snapshot, 'w-seg-main')).status).toBe('unknown');
  });

  it('returns path incomplete when a visit option declares no route', () => {
    const snapshot = scene({
      segments: [{ id: 'seg-main', from: 'ent-main', to: 'gal-1', widthCm: 90, stepFree: true }],
      paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'] }],
      options: [{ id: 'opt-main', pathIds: [] }],
    });
    const result = run([widthReq(80)], snapshot);
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'PATH_INCOMPLETE' });
  });

  it('always reports unchecked travel, and labels demonstration data', () => {
    const demo = run([widthReq(80)], corridor());
    expect(demo.limitations[0]).toBe('Travel between venues is not checked.');
    expect(demo.limitations).toContain('Demonstration venue data; not independently verified.');
    const reported = run([widthReq(80)], corridor({ dataMode: 'operator_reported' }));
    expect(reported.limitations).toContain('Travel between venues is not checked.');
    expect(reported.limitations).not.toContain('Demonstration venue data; not independently verified.');
  });

  it('echoes the injected evaluationTime and does not invent a clock reading', () => {
    const stamp = '2026-12-08T10:00:00.000Z';
    expect(run([widthReq(80)], corridor(), stamp).evaluatedAt).toBe(stamp);
  });

  it('ranks meeting options before unknowns and conflicts, breaking ties by id', () => {
    const snapshot = scene({
      segments: [
        { id: 'seg-c', from: 'ent-c', to: 'gal-c', widthCm: 90, stepFree: true },
        { id: 'seg-a', from: 'ent-a', to: 'gal-a', stepFree: true },
        { id: 'seg-b', from: 'ent-b', to: 'gal-b', widthCm: 70, stepFree: true },
      ],
      paths: [
        { id: 'p-c', from: 'ent-c', to: 'gal-c', segmentIds: ['seg-c'] },
        { id: 'p-a', from: 'ent-a', to: 'gal-a', segmentIds: ['seg-a'] },
        { id: 'p-b', from: 'ent-b', to: 'gal-b', segmentIds: ['seg-b'] },
      ],
      options: [
        { id: 'opt-b', pathIds: ['p-b'] },
        { id: 'opt-c', pathIds: ['p-c'] },
        { id: 'opt-a', pathIds: ['p-a'] },
      ],
    });
    const ranked = evaluate(
      {
        schemaVersion: '1.0',
        requirements: [widthReq(80)],
        visit: {
          startsAt: '2026-12-08T10:30:00.000Z',
          endsAt: '2026-12-08T12:00:00.000Z',
          timeZone: 'UTC',
        },
      },
      snapshot,
      T0,
    );
    expect(ranked.map((item) => [item.visitOptionId, item.status])).toEqual([
      ['opt-c', 'meets'],
      ['opt-a', 'unknown'],
      ['opt-b', 'conflicts'],
    ]);
    expect(ranked).toEqual(rankAssessments(ranked));
  });

  it('rejects an invalid evaluationTime', () => {
    expect(() => run([widthReq(80)], corridor(), 'not-a-time')).toThrow(/Invalid evaluationTime/);
  });

  it('rejects a snapshot that fails the contract', () => {
    const snapshot = corridor();
    expect(() => evaluate(
      {
        schemaVersion: '1.0',
        requirements: [widthReq(80)],
        visit: {
          startsAt: '2026-12-08T10:30:00.000Z',
          endsAt: '2026-12-08T12:00:00.000Z',
          timeZone: 'UTC',
        },
      },
      { ...snapshot, accessible: true } as AccessSnapshot,
      T0,
    )).toThrow(ContractValidationError);
  });
});

describe('cross-route joint evaluation (bug 1)', () => {
  it('does not meet when no single path satisfies all required constraints together', () => {
    // path A: step-free but only 70cm
    // path B: 100cm but has steps
    // Both step_free AND width≥85 required; neither path satisfies both → NOT meets
    const snapshot = scene({
      segments: [
        { id: 'seg-a', from: 'ent-main', to: 'gal-1', stepFree: true, widthCm: 70 },
        { id: 'seg-b', from: 'ent-side', to: 'gal-1', stepFree: false, widthCm: 100 },
      ],
      paths: [
        { id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-a'] },
        { id: 'p-side', from: 'ent-side', to: 'gal-1', segmentIds: ['seg-b'] },
      ],
    });
    const result = run([stepReq(), widthReq(85)], snapshot);
    // per-requirement UI checks may show individual meets, but overall must reflect
    // that no single path satisfies both constraints jointly
    expect(result.status).toBe('conflicts');
  });

  it('meets when at least one path satisfies all constraints together', () => {
    // path A: step-free and 90cm (satisfies both)
    // path B: steps and 70cm (satisfies neither)
    const snapshot = scene({
      segments: [
        { id: 'seg-a', from: 'ent-main', to: 'gal-1', stepFree: true, widthCm: 90 },
        { id: 'seg-b', from: 'ent-side', to: 'gal-1', stepFree: false, widthCm: 70 },
      ],
      paths: [
        { id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-a'] },
        { id: 'p-side', from: 'ent-side', to: 'gal-1', segmentIds: ['seg-b'] },
      ],
    });
    const result = run([stepReq(), widthReq(85)], snapshot);
    expect(result.status).toBe('meets');
  });

  it('stays unknown when only one satisfying path exists but inventory is incomplete', () => {
    const snapshot = scene({
      pathInventoryComplete: false,
      segments: [
        { id: 'seg-a', from: 'ent-main', to: 'gal-1', stepFree: true, widthCm: 70 },
        { id: 'seg-b', from: 'ent-side', to: 'gal-1', stepFree: false, widthCm: 100 },
      ],
      paths: [
        { id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-a'] },
        { id: 'p-side', from: 'ent-side', to: 'gal-1', segmentIds: ['seg-b'] },
      ],
    });
    // Both paths fail their respective joint evaluation, inventory incomplete → unknown
    const result = run([stepReq(), widthReq(85)], snapshot);
    expect(result.status).toBe('unknown');
  });
});

describe('future observedAt (bug 2)', () => {
  it('does not treat a future-observed fact as fresh', () => {
    const futureFact = fact({
      id: 'f-future',
      subjectId: 'seg-main',
      property: 'clear_width_cm',
      value: 90,
      observedAt: '2026-12-08T11:00:00.000Z', // after T0 (10:00)
      validUntil: '2026-12-31T00:00:00.000Z',
    });
    expect(isFactFresh(futureFact, Date.parse(T0))).toBe(false);
  });

  it('treats a future-observed width as stale', () => {
    // observedAt is 11:00, evaluationTime is T0 (10:00) → future observation → stale
    const result = run(
      [widthReq(85)],
      corridor({ width: { observedAt: '2026-12-08T11:00:00.000Z' } }),
      T0,
    );
    expect(check(result, 'req-width')).toMatchObject({ status: 'unknown', reasonCode: 'STALE_FACT' });
  });

  it('treats NaN observedAt as not fresh', () => {
    const nanFact = fact({
      id: 'f-nan',
      subjectId: 'seg-main',
      property: 'clear_width_cm',
      value: 90,
      observedAt: 'not-a-date',
      validUntil: '2026-12-31T00:00:00.000Z',
    });
    expect(isFactFresh(nanFact, Date.parse(T0))).toBe(false);
  });
});

describe('partial temporal coverage (bug 3)', () => {
  // Visit is 10:30–12:00 (from run() default)

  it('does not support meets when the fact window only partially covers the visit', () => {
    // window 10:30–10:35 only partially covers visit 10:30–12:00
    const result = run(
      [widthReq(80)],
      corridor({
        width: {
          appliesFrom: '2026-12-08T10:30:00.000Z',
          appliesUntil: '2026-12-08T10:35:00.000Z',
        },
      }),
    );
    expect(result.status).toBe('unknown');
    expect(check(result, 'req-width')).toMatchObject({
      status: 'unknown',
      reasonCode: 'PARTIAL_TEMPORAL_COVERAGE',
    });
  });

  it('still conflicts when a negative (step present) fact partially overlaps the visit', () => {
    // step present, window only 10:30–10:35 → still conflicts
    const result = run(
      [stepReq()],
      corridor({
        step: {
          value: false,
          appliesFrom: '2026-12-08T10:30:00.000Z',
          appliesUntil: '2026-12-08T10:35:00.000Z',
        },
      }),
    );
    expect(result.status).toBe('conflicts');
    expect(check(result, 'req-step').reasonCode).toBe('STEP_PRESENT');
  });

  it('still conflicts when a narrow width fact partially overlaps the visit', () => {
    const result = run(
      [widthReq(80)],
      corridor({
        width: {
          value: 70,
          appliesFrom: '2026-12-08T10:30:00.000Z',
          appliesUntil: '2026-12-08T10:35:00.000Z',
        },
      }),
    );
    expect(result.status).toBe('conflicts');
    expect(check(result, 'req-width').reasonCode).toBe('WIDTH_BELOW_REQUIREMENT');
  });

  it('meets when the fact window fully contains the visit', () => {
    // window 10:00–13:00 fully contains visit 10:30–12:00
    const result = run(
      [widthReq(80)],
      corridor({
        width: {
          appliesFrom: '2026-12-08T10:00:00.000Z',
          appliesUntil: '2026-12-08T13:00:00.000Z',
        },
      }),
    );
    expect(result.status).toBe('meets');
    expect(check(result, 'req-width').reasonCode).toBe('SUPPORTED');
  });
});
