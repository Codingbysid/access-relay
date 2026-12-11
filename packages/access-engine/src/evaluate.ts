import {
  ContractValidationError,
  validateAccessSnapshot,
  validateRequirementProfile,
  type AccessFact,
  type AccessNode,
  type AccessPath,
  type AccessSegment,
  type AccessSnapshot,
  type Assessment,
  type CheckStatus,
  type FactProperty,
  type ReasonCode,
  type Requirement,
  type RequirementCheck,
  type RequirementProfile,
  type VisitOption,
} from '@accessrelay/contracts';

const TRAVEL_LIMITATION = 'Travel between venues is not checked.';
const DEMO_LIMITATION = 'Demonstration venue data; not independently verified.';
const INCOMPLETE_INVENTORY_LIMITATION =
  'The published path inventory is incomplete; an undeclared route was not assessed.';
const SAME_DAY_LIFT_LIMITATION =
  'Lift operational status is a same-day planning assumption and needs reconfirmation near the visit.';

const CONFLICT_PRIORITY: readonly ReasonCode[] = [
  'STEP_PRESENT',
  'WIDTH_BELOW_REQUIREMENT',
  'FACILITY_UNAVAILABLE',
  'OUTSIDE_OPENING_INTERVAL',
];

const UNKNOWN_PRIORITY: readonly ReasonCode[] = [
  'CONFLICTING_FACTS',
  'STALE_FACT',
  'PARTIAL_TEMPORAL_COVERAGE',
  'FUTURE_STATUS_UNCONFIRMED',
  'PATH_INCOMPLETE',
  'UNSUPPORTED_REQUIREMENT',
  'MISSING_FACT',
];

const STATUS_ORDER: Record<CheckStatus, number> = {
  meets: 0,
  unknown: 1,
  conflicts: 2,
};

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

interface MiniCheck {
  status: CheckStatus;
  reasonCode: ReasonCode;
  factIds: string[];
  pathId?: string;
}

interface LoadedPath {
  path: AccessPath;
  segments: AccessSegment[];
  nodeIds: string[];
}

interface PathGroup {
  reachesToilet: boolean;
  loads: LoadedPath[];
}

interface EvalContext {
  evaluationTimeMs: number;
  visitStartMs: number;
  visitEndMs: number;
  visitStartDate: string;
  visitEndDate: string;
  evalLocalDate: string;
  facts: Map<string, AccessFact>;
  nodes: Map<string, AccessNode>;
  segments: Map<string, AccessSegment>;
  paths: Map<string, AccessPath>;
  sameDayLiftAssumption: boolean;
}

type Resolution =
  | { ok: true; value: NonNullable<AccessFact['value']>; factIds: string[]; explicitWindow: boolean; partialCoverage: boolean }
  | { ok: false; status: 'unknown'; reasonCode: ReasonCode; factIds: string[] };

/**
 * Aggregates multiple required constraints on a single path:
 * any conflict, else any unknown, else meets.
 */
export function aggregateAnd(statuses: CheckStatus[]): CheckStatus {
  if (statuses.includes('conflicts')) return 'conflicts';
  if (statuses.includes('unknown')) return 'unknown';
  return 'meets';
}

/**
 * Aggregates across valid alternative paths or visit options:
 * any meets, else any unknown or an incomplete inventory, else conflicts.
 */
export function aggregateOr(statuses: CheckStatus[], inventoryComplete: boolean): CheckStatus {
  if (statuses.includes('meets')) return 'meets';
  if (statuses.includes('unknown') || !inventoryComplete) return 'unknown';
  return 'conflicts';
}

/**
 * A known fact is fresh only when both timestamps exist, observedAt is not in
 * the future relative to evaluationTime, and evaluationTime is still within
 * validUntil. A missing, NaN, or future-dated observation is not fresh.
 */
export function isFactFresh(fact: AccessFact, evaluationTimeMs: number): boolean {
  if (fact.state !== 'known' || !fact.observedAt || !fact.validUntil) {
    return false;
  }
  const observedAtMs = Date.parse(fact.observedAt);
  const validUntilMs = Date.parse(fact.validUntil);
  if (Number.isNaN(observedAtMs) || Number.isNaN(validUntilMs)) return false;
  if (observedAtMs > evaluationTimeMs) return false; // future observation
  return evaluationTimeMs <= validUntilMs;
}

/** Stable order: meeting options, then unknowns, then conflicts, then visit option id. */
export function rankAssessments(assessments: readonly Assessment[]): Assessment[] {
  return [...assessments].sort((left, right) => {
    const byStatus = STATUS_ORDER[left.status] - STATUS_ORDER[right.status];
    if (byStatus !== 0) return byStatus;
    if (left.visitOptionId < right.visitOptionId) return -1;
    if (left.visitOptionId > right.visitOptionId) return 1;
    return 0;
  });
}

/**
 * Pure compatibility check. `evaluationTime` is an ISO-8601 instant supplied by
 * the caller. This function does not read the clock, the network, or a model.
 */
export function evaluate(
  profile: RequirementProfile,
  snapshot: AccessSnapshot,
  evaluationTime: string,
): Assessment[] {
  const evaluationTimeMs = Date.parse(evaluationTime);
  if (Number.isNaN(evaluationTimeMs)) {
    throw new Error(`Invalid evaluationTime: ${evaluationTime}`);
  }

  const profileResult = validateRequirementProfile(profile);
  const snapshotResult = validateAccessSnapshot(snapshot);
  if (!profileResult.ok || !snapshotResult.ok) {
    const issues = [
      ...(!profileResult.ok ? profileResult.issues : []),
      ...(!snapshotResult.ok ? snapshotResult.issues : []),
    ];
    throw new ContractValidationError(issues);
  }

  const visitStartMs = Date.parse(profile.visit.startsAt);
  const visitEndMs = Date.parse(profile.visit.endsAt);
  const ctx: EvalContext = {
    evaluationTimeMs,
    visitStartMs,
    visitEndMs,
    visitStartDate: localDate(visitStartMs, snapshot.timeZone),
    visitEndDate: localDate(visitEndMs, snapshot.timeZone),
    evalLocalDate: localDate(evaluationTimeMs, snapshot.timeZone),
    facts: new Map(snapshot.facts.map((fact) => [fact.id, fact])),
    nodes: new Map(snapshot.nodes.map((node) => [node.id, node])),
    segments: new Map(snapshot.segments.map((segment) => [segment.id, segment])),
    paths: new Map(snapshot.paths.map((path) => [path.id, path])),
    sameDayLiftAssumption: false,
  };

  const assessments = snapshot.visitOptions.map((option) =>
    assessOption(profile, snapshot, option, ctx, evaluationTime),
  );
  return rankAssessments(assessments);
}

function assessOption(
  profile: RequirementProfile,
  snapshot: AccessSnapshot,
  option: VisitOption,
  ctx: EvalContext,
  evaluationTime: string,
): Assessment {
  ctx.sameDayLiftAssumption = false;
  const requirementChecks = profile.requirements.map((requirement) =>
    evaluateRequirement(requirement, profile, option, snapshot, ctx),
  );
  for (const check of requirementChecks) {
    if (check.status !== 'meets') continue;
    for (const factId of check.factIds) {
      const fact = ctx.facts.get(factId);
      if (
        fact?.property === 'lift_state' &&
        fact.value === 'operational' &&
        visitIsSameDay(ctx)
      ) {
        ctx.sameDayLiftAssumption = true;
      }
    }
  }

  const opening = evaluateOpening(option, ctx, snapshot.timeZone);
  const openingCheck: RequirementCheck = {
    requirementId: `opening:${option.id}`,
    status: opening.status,
    reasonCode: opening.reasonCode,
    factIds: opening.factIds,
  };

  // Joint path evaluation: no single path can be cherry-picked per requirement.
  // Evaluate ALL required constraints together on each individual path, then OR
  // across alternative paths to the same destination, then AND across destinations.
  const jointPathStatus = computeJointOverallStatus(profile, snapshot, option, ctx);
  const overallStatus = aggregateAnd([opening.status, jointPathStatus]);

  const limitations = [TRAVEL_LIMITATION];
  if (snapshot.dataMode === 'demo') limitations.push(DEMO_LIMITATION);
  if (!snapshot.pathInventoryComplete) limitations.push(INCOMPLETE_INVENTORY_LIMITATION);
  if (ctx.sameDayLiftAssumption) limitations.push(SAME_DAY_LIFT_LIMITATION);

  return {
    venueId: snapshot.venueId,
    revision: snapshot.revision,
    visitOptionId: option.id,
    status: overallStatus,
    checks: [...requirementChecks, openingCheck],
    evaluatedAt: evaluationTime,
    limitations,
  };
}

/**
 * Computes the overall path-related status by evaluating ALL required constraints
 * jointly on each individual path, then OR-ing across alternatives to the same
 * destination, then AND-ing across destination groups.
 *
 * This prevents mixing per-requirement best paths (e.g. "path A is step-free"
 * AND "path B has enough width") which would falsely yield overall meets.
 */
function computeJointOverallStatus(
  profile: RequirementProfile,
  snapshot: AccessSnapshot,
  option: VisitOption,
  ctx: EvalContext,
): CheckStatus {
  const groups = groupPaths(option, ctx);
  if (groups.length === 0) {
    // No paths declared; any required constraint makes this unknown.
    return profile.requirements.some((r) => affectsOverall(r)) ? 'unknown' : 'meets';
  }

  const groupStatuses: CheckStatus[] = groups.map((group) => {
    // Determine which required constraints apply to this destination group.
    const applicableReqs = profile.requirements.filter((r) => {
      if (!affectsOverall(r)) return false;
      if (r.kind === 'toilet_feature') return group.reachesToilet;
      return true; // step_free, min_clear_width_cm, unassessed
    });

    if (applicableReqs.length === 0) return 'meets';

    // Evaluate all applicable constraints jointly on each individual path.
    const pathStatuses: CheckStatus[] = group.loads.map((load) => {
      const reqStatuses = applicableReqs.map((req) => evaluateOnPath(req, profile, load, ctx).status);
      return aggregateAnd(reqStatuses);
    });

    // OR across alternative paths in this group.
    return aggregateOr(pathStatuses, snapshot.pathInventoryComplete);
  });

  // AND across destination groups (must be accessible to all required destinations).
  return aggregateAnd(groupStatuses);
}

function affectsOverall(requirement: Requirement): boolean {
  return requirement.required || requirement.kind === 'unassessed';
}

function evaluateRequirement(
  requirement: Requirement,
  profile: RequirementProfile,
  option: VisitOption,
  snapshot: AccessSnapshot,
  ctx: EvalContext,
): RequirementCheck {
  if (requirement.kind === 'unassessed') {
    return {
      requirementId: requirement.id,
      status: 'unknown',
      reasonCode: 'UNSUPPORTED_REQUIREMENT',
      factIds: [],
    };
  }

  const groups = groupPaths(option, ctx);
  const selected = requirement.kind === 'toilet_feature' ? groups.filter((group) => group.reachesToilet) : groups;
  if (selected.length === 0) {
    return {
      requirementId: requirement.id,
      status: 'unknown',
      reasonCode: requirement.kind === 'toilet_feature' ? 'MISSING_FACT' : 'PATH_INCOMPLETE',
      factIds: [],
    };
  }

  const groupChecks = selected.map((group) => {
    const pathChecks = group.loads.map((load) => {
      const result = evaluateOnPath(requirement, profile, load, ctx);
      return { ...result, pathId: load.path.id };
    });
    return aggregateOrChecks(pathChecks, snapshot.pathInventoryComplete);
  });
  return toRequirementCheck(requirement.id, aggregateAndChecks(groupChecks));
}

function evaluateOnPath(
  requirement: Requirement,
  profile: RequirementProfile,
  load: LoadedPath,
  ctx: EvalContext,
): MiniCheck {
  if (requirement.kind === 'step_free') return evaluateStepAndLift(load, ctx);
  if (requirement.kind === 'min_clear_width_cm') return evaluateWidth(load, requirement.value, ctx);
  if (requirement.kind === 'toilet_feature') return evaluateToilet(load, requirement.feature, profile, ctx);
  return { status: 'unknown', reasonCode: 'UNSUPPORTED_REQUIREMENT', factIds: [], pathId: load.path.id };
}

function groupPaths(option: VisitOption, ctx: EvalContext): PathGroup[] {
  const groups: PathGroup[] = [];
  const byDestination = new Map<string, PathGroup>();
  for (const pathId of option.requiredPathIds) {
    const load = loadPath(pathId, ctx);
    let group = byDestination.get(load.path.to);
    if (!group) {
      group = { reachesToilet: false, loads: [] };
      byDestination.set(load.path.to, group);
      groups.push(group);
    }
    group.loads.push(load);
    if (load.nodeIds.some((id) => ctx.nodes.get(id)?.kind === 'toilet')) group.reachesToilet = true;
  }
  return groups;
}

function loadPath(pathId: string, ctx: EvalContext): LoadedPath {
  const path = ctx.paths.get(pathId);
  if (!path) throw new Error(`Invariant: missing path ${pathId}.`);
  const segments: AccessSegment[] = [];
  const nodeIds = [path.from];
  for (const segmentId of path.segmentIds) {
    const segment = ctx.segments.get(segmentId);
    if (!segment) throw new Error(`Invariant: missing segment ${segmentId}.`);
    segments.push(segment);
    nodeIds.push(segment.to);
  }
  return { path, segments, nodeIds };
}

function evaluateWidth(load: LoadedPath, minimumCm: number, ctx: EvalContext): MiniCheck {
  if (load.segments.length === 0) return unknown('PATH_INCOMPLETE', [], load.path.id);
  const checks = load.segments.map((segment) => {
    const resolved = resolveProperty(factsForSegment(load, segment, 'clear_width_cm', ctx), ctx);
    if (!resolved.ok) return fromResolution(resolved, load.path.id);
    if (typeof resolved.value !== 'number' || !Number.isFinite(resolved.value)) {
      return unknown('MISSING_FACT', resolved.factIds, load.path.id);
    }
    if (resolved.value < minimumCm) return conflict('WIDTH_BELOW_REQUIREMENT', resolved.factIds, load.path.id);
    // Partial temporal coverage cannot support a positive meets result.
    if (resolved.partialCoverage) return unknown('PARTIAL_TEMPORAL_COVERAGE', resolved.factIds, load.path.id);
    return meet(resolved.factIds, load.path.id);
  });
  return aggregateAndChecks(checks);
}

function evaluateStepAndLift(load: LoadedPath, ctx: EvalContext): MiniCheck {
  if (load.segments.length === 0) return unknown('PATH_INCOMPLETE', [], load.path.id);
  const checks = load.segments.map((segment) => {
    const resolved = resolveProperty(factsForSegment(load, segment, 'step_free', ctx), ctx);
    if (!resolved.ok) return fromResolution(resolved, load.path.id);
    // Negative (step present) conflicts regardless of coverage; positive meets requires full coverage.
    if (resolved.value === false) return conflict('STEP_PRESENT', resolved.factIds, load.path.id);
    if (resolved.value === true) {
      if (resolved.partialCoverage) return unknown('PARTIAL_TEMPORAL_COVERAGE', resolved.factIds, load.path.id);
      return meet(resolved.factIds, load.path.id);
    }
    return unknown('MISSING_FACT', resolved.factIds, load.path.id);
  });
  const lift = evaluateLifts(load, ctx);
  return aggregateAndChecks(lift ? [...checks, lift] : checks);
}

function evaluateLifts(load: LoadedPath, ctx: EvalContext): MiniCheck | undefined {
  const grouped = factsForNodes(load, 'lift_state', load.nodeIds, ctx);
  if (grouped.size === 0) return undefined;
  const checks: MiniCheck[] = [];
  for (const facts of grouped.values()) {
    const resolved = resolveProperty(facts, ctx);
    if (!resolved.ok) {
      checks.push(fromResolution(resolved, load.path.id));
      continue;
    }
    checks.push(interpretLift(resolved, load.path.id, ctx));
  }
  return aggregateAndChecks(checks);
}

/**
 * A current "operational" reading does not establish a later visit date.
 * A stated unavailable interval that overlaps the visit does establish a conflict.
 */
function interpretLift(
  resolved: Extract<Resolution, { ok: true }>,
  pathId: string,
  ctx: EvalContext,
): MiniCheck {
  const future = visitIsFuture(ctx);
  const sameDay = visitIsSameDay(ctx);
  if (resolved.value === 'unavailable') {
    if (resolved.explicitWindow || sameDay) return conflict('FACILITY_UNAVAILABLE', resolved.factIds, pathId);
    if (future) return unknown('FUTURE_STATUS_UNCONFIRMED', resolved.factIds, pathId);
    return unknown('MISSING_FACT', resolved.factIds, pathId);
  }
  if (resolved.value === 'operational') {
    if (future) return unknown('FUTURE_STATUS_UNCONFIRMED', resolved.factIds, pathId);
    if (sameDay || resolved.explicitWindow) {
      if (resolved.partialCoverage) return unknown('PARTIAL_TEMPORAL_COVERAGE', resolved.factIds, pathId);
      return meet(resolved.factIds, pathId);
    }
    return unknown('MISSING_FACT', resolved.factIds, pathId);
  }
  return unknown('MISSING_FACT', resolved.factIds, pathId);
}

function evaluateToilet(
  load: LoadedPath,
  feature: 'present' | 'grab_rails',
  profile: RequirementProfile,
  ctx: EvalContext,
): MiniCheck {
  const toiletNodeIds = load.nodeIds.filter((id) => ctx.nodes.get(id)?.kind === 'toilet');
  if (toiletNodeIds.length === 0) return unknown('MISSING_FACT', [], load.path.id);
  const property: FactProperty = feature === 'present' ? 'toilet_present' : 'toilet_grab_rails';
  const grouped = factsForNodes(load, property, toiletNodeIds, ctx);
  const featureChecks = toiletNodeIds.map((nodeId) => {
    const resolved = resolveProperty(grouped.get(nodeId) ?? [], ctx);
    if (!resolved.ok) return fromResolution(resolved, load.path.id);
    // Negative (absent) conflicts regardless of coverage; positive meets requires full coverage.
    if (resolved.value === false) return conflict('FACILITY_UNAVAILABLE', resolved.factIds, load.path.id);
    if (resolved.value === true) {
      if (resolved.partialCoverage) return unknown('PARTIAL_TEMPORAL_COVERAGE', resolved.factIds, load.path.id);
      return meet(resolved.factIds, load.path.id);
    }
    return unknown('MISSING_FACT', resolved.factIds, load.path.id);
  });
  return aggregateAndChecks([evaluateReachability(load, profile, ctx), ...featureChecks]);
}

/** Toilet suitability includes the path to the toilet, not only the fixture fact. */
function evaluateReachability(load: LoadedPath, profile: RequirementProfile, ctx: EvalContext): MiniCheck {
  const checks = [evaluateStepAndLift(load, ctx)];
  for (const requirement of profile.requirements) {
    if (requirement.kind === 'min_clear_width_cm' && requirement.required) {
      checks.push(evaluateWidth(load, requirement.value, ctx));
    }
  }
  return aggregateAndChecks(checks);
}

function evaluateOpening(option: VisitOption, ctx: EvalContext, timeZone: string): MiniCheck {
  if (isTimeOfDay(option.opensAt) && isTimeOfDay(option.closesAt)) {
    const start = zonedParts(ctx.visitStartMs, timeZone);
    const end = zonedParts(ctx.visitEndMs, timeZone);
    const open = clockSeconds(option.opensAt);
    const close = clockSeconds(option.closesAt);
    if (start.date === end.date && start.seconds >= open && end.seconds <= close) {
      return meet([]);
    }
    return conflict('OUTSIDE_OPENING_INTERVAL', []);
  }
  const opensAt = Date.parse(option.opensAt);
  const closesAt = Date.parse(option.closesAt);
  if (ctx.visitStartMs >= opensAt && ctx.visitEndMs <= closesAt) return meet([]);
  return conflict('OUTSIDE_OPENING_INTERVAL', []);
}

function resolveProperty(facts: readonly AccessFact[], ctx: EvalContext): Resolution {
  if (facts.length === 0) {
    return { ok: false, status: 'unknown', reasonCode: 'MISSING_FACT', factIds: [] };
  }
  const usable = facts.filter((fact) => { const c = coverageOf(fact, ctx); return c !== 'outside'; });
  if (usable.length === 0) {
    return { ok: false, status: 'unknown', reasonCode: 'MISSING_FACT', factIds: facts.map((fact) => fact.id) };
  }

  const freshFull: AccessFact[] = [];
  const freshPartial: AccessFact[] = [];
  const stale: AccessFact[] = [];
  const missing: AccessFact[] = [];
  for (const fact of usable) {
    const cov = coverageOf(fact, ctx);
    if (fact.state !== 'known' || fact.value === null || cov === 'invalid') {
      missing.push(fact);
    } else if (!isFactFresh(fact, ctx.evaluationTimeMs)) {
      stale.push(fact);
    } else if (cov === 'partial') {
      freshPartial.push(fact);
    } else {
      freshFull.push(fact);
    }
  }

  const fresh = [...freshFull, ...freshPartial];
  // Positive evidence from a fully-covering fact overrides partial-only evidence.
  const partialOnly = freshFull.length === 0 && freshPartial.length > 0;

  const distinct: Array<NonNullable<AccessFact['value']>> = [];
  for (const fact of fresh) {
    if (fact.value === null) continue;
    if (!distinct.some((value) => Object.is(value, fact.value))) distinct.push(fact.value);
  }
  if (distinct.length > 1) {
    return {
      ok: false,
      status: 'unknown',
      reasonCode: 'CONFLICTING_FACTS',
      factIds: usable.map((fact) => fact.id),
    };
  }
  const agreed = distinct[0];
  if (distinct.length === 1 && agreed !== undefined) {
    return {
      ok: true,
      value: agreed,
      factIds: fresh.map((fact) => fact.id),
      explicitWindow: fresh.some((fact) => fact.appliesFrom !== undefined && fact.appliesUntil !== undefined),
      partialCoverage: partialOnly,
    };
  }
  if (stale.length > 0) {
    return { ok: false, status: 'unknown', reasonCode: 'STALE_FACT', factIds: stale.map((fact) => fact.id) };
  }
  return { ok: false, status: 'unknown', reasonCode: 'MISSING_FACT', factIds: missing.map((fact) => fact.id) };
}

function coverageOf(fact: AccessFact, ctx: EvalContext): 'current' | 'window' | 'partial' | 'outside' | 'invalid' {
  const hasFrom = fact.appliesFrom !== undefined;
  const hasUntil = fact.appliesUntil !== undefined;
  if (hasFrom !== hasUntil || fact.appliesFrom === undefined || fact.appliesUntil === undefined) {
    return hasFrom || hasUntil ? 'invalid' : 'current';
  }
  const from = Date.parse(fact.appliesFrom);
  const until = Date.parse(fact.appliesUntil);
  if (Number.isNaN(from) || Number.isNaN(until) || from >= until) return 'invalid';
  // Full containment: window must span the entire visit period
  if (from <= ctx.visitStartMs && until >= ctx.visitEndMs) return 'window';
  // Partial overlap: window touches the visit but does not fully contain it
  if (ctx.visitStartMs < until && ctx.visitEndMs > from) return 'partial';
  return 'outside';
}

function factsForSegment(
  load: LoadedPath,
  segment: AccessSegment,
  property: FactProperty,
  ctx: EvalContext,
): AccessFact[] {
  const ids = new Set<string>([...segment.factIds, ...load.path.factIds]);
  const found: AccessFact[] = [];
  for (const id of ids) {
    const fact = ctx.facts.get(id);
    if (fact && fact.property === property && fact.subjectId === segment.id) found.push(fact);
  }
  return found;
}

function factsForNodes(
  load: LoadedPath,
  property: FactProperty,
  nodeIds: readonly string[],
  ctx: EvalContext,
): Map<string, AccessFact[]> {
  const wanted = new Set(nodeIds);
  const grouped = new Map<string, AccessFact[]>();
  for (const id of load.path.factIds) {
    const fact = ctx.facts.get(id);
    if (!fact || fact.property !== property || !wanted.has(fact.subjectId)) continue;
    const list = grouped.get(fact.subjectId) ?? [];
    list.push(fact);
    grouped.set(fact.subjectId, list);
  }
  return grouped;
}

function visitIsFuture(ctx: EvalContext): boolean {
  return ctx.visitStartDate > ctx.evalLocalDate || ctx.visitEndDate > ctx.evalLocalDate;
}

function visitIsSameDay(ctx: EvalContext): boolean {
  return ctx.visitStartDate === ctx.evalLocalDate && ctx.visitEndDate === ctx.evalLocalDate;
}

function aggregateAndChecks(checks: readonly MiniCheck[]): MiniCheck {
  if (checks.length === 0) return meet([]);
  const conflicts = checks.filter((check) => check.status === 'conflicts');
  if (conflicts.length > 0) {
    const chosen = pickByPriority(conflicts, CONFLICT_PRIORITY);
    return {
      status: 'conflicts',
      reasonCode: chosen.reasonCode,
      factIds: uniqueSorted(conflicts.flatMap((check) => check.factIds)),
      pathId: singlePathId(conflicts),
    };
  }
  const unknowns = checks.filter((check) => check.status === 'unknown');
  if (unknowns.length > 0) {
    const chosen = pickByPriority(unknowns, UNKNOWN_PRIORITY);
    return {
      status: 'unknown',
      reasonCode: chosen.reasonCode,
      factIds: uniqueSorted(unknowns.flatMap((check) => check.factIds)),
      pathId: singlePathId(unknowns),
    };
  }
  return {
    status: 'meets',
    reasonCode: 'SUPPORTED',
    factIds: uniqueSorted(checks.flatMap((check) => check.factIds)),
    pathId: singlePathId(checks),
  };
}

function aggregateOrChecks(checks: readonly MiniCheck[], inventoryComplete: boolean): MiniCheck {
  if (checks.length === 0) return { status: 'unknown', reasonCode: 'PATH_INCOMPLETE', factIds: [] };
  const meeting = checks.find((check) => check.status === 'meets');
  if (meeting) return { ...meeting, factIds: uniqueSorted(meeting.factIds) };
  const unknowns = checks.filter((check) => check.status === 'unknown');
  if (unknowns.length > 0 || !inventoryComplete) {
    if (unknowns.length === 0) {
      return {
        status: 'unknown',
        reasonCode: 'PATH_INCOMPLETE',
        factIds: uniqueSorted(checks.flatMap((check) => check.factIds)),
        pathId: singlePathId(checks),
      };
    }
    const chosen = pickByPriority(unknowns, UNKNOWN_PRIORITY);
    return {
      status: 'unknown',
      reasonCode: chosen.reasonCode,
      factIds: uniqueSorted(unknowns.flatMap((check) => check.factIds)),
      pathId: singlePathId(unknowns),
    };
  }
  return aggregateAndChecks(checks);
}

function pickByPriority(checks: readonly MiniCheck[], priority: readonly ReasonCode[]): MiniCheck {
  for (const code of priority) {
    const found = checks.find((check) => check.reasonCode === code);
    if (found) return found;
  }
  const fallback = checks[0];
  if (!fallback) throw new Error('Cannot prioritize an empty check list.');
  return fallback;
}

function singlePathId(checks: readonly MiniCheck[]): string | undefined {
  const ids = new Set<string>();
  for (const check of checks) {
    if (check.pathId) ids.add(check.pathId);
  }
  if (ids.size !== 1) return undefined;
  return [...ids][0];
}

function toRequirementCheck(requirementId: string, mini: MiniCheck): RequirementCheck {
  const check: RequirementCheck = {
    requirementId,
    status: mini.status,
    reasonCode: mini.reasonCode,
    factIds: mini.factIds,
  };
  if (mini.pathId) check.pathId = mini.pathId;
  return check;
}

function fromResolution(resolved: Extract<Resolution, { ok: false }>, pathId: string): MiniCheck {
  return {
    status: resolved.status,
    reasonCode: resolved.reasonCode,
    factIds: uniqueSorted(resolved.factIds),
    pathId,
  };
}

function meet(factIds: readonly string[], pathId?: string): MiniCheck {
  return { status: 'meets', reasonCode: 'SUPPORTED', factIds: uniqueSorted(factIds), ...(pathId ? { pathId } : {}) };
}

function conflict(reasonCode: ReasonCode, factIds: readonly string[], pathId?: string): MiniCheck {
  return { status: 'conflicts', reasonCode, factIds: uniqueSorted(factIds), ...(pathId ? { pathId } : {}) };
}

function unknown(reasonCode: ReasonCode, factIds: readonly string[], pathId?: string): MiniCheck {
  return { status: 'unknown', reasonCode, factIds: uniqueSorted(factIds), ...(pathId ? { pathId } : {}) };
}

function uniqueSorted(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function isTimeOfDay(value: string): boolean {
  return TIME_OF_DAY.test(value);
}

function clockSeconds(value: string): number {
  const match = TIME_OF_DAY.exec(value);
  if (!match) return Number.NaN;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? '0');
  return hours * 3600 + minutes * 60 + seconds;
}

interface ZonedParts {
  date: string;
  seconds: number;
}

function localDate(epochMs: number, timeZone: string): string {
  return zonedParts(epochMs, timeZone).date;
}

function zonedParts(epochMs: number, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(epochMs);
  const pick = (type: Intl.DateTimeFormatPartTypes): string => {
    const found = parts.find((part) => part.type === type);
    if (!found) throw new Error(`Missing ${type} in zoned timestamp.`);
    return found.value;
  };
  let hour = Number(pick('hour'));
  if (hour === 24) hour = 0;
  return {
    date: `${pick('year')}-${pick('month')}-${pick('day')}`,
    seconds: hour * 3600 + Number(pick('minute')) * 60 + Number(pick('second')),
  };
}
