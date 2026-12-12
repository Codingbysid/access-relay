import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type { AccessFact, AccessSnapshot, EvidenceClaim, FactProperty, RequirementProfile, VenueEvidenceRecord } from './index.js';
import { accessSnapshotSchema, requirementProfileSchema, venueEvidenceRecordSchema } from './schemas.js';

export const MAX_PUBLIC_SNAPSHOT_BYTES = 256 * 1024;

export class ContractValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(issues.join('\n'));
    this.name = 'ContractValidationError';
    this.issues = issues;
  }
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: string[] };

const ajv = new Ajv({
  allErrors: true,
  strict: true,
  validateFormats: true,
});
addFormats(ajv);

const validateProfileSchema = ajv.compile(requirementProfileSchema);
const validateSnapshotSchema = ajv.compile(accessSnapshotSchema);
const validateEvidenceRecordSchema = ajv.compile(venueEvidenceRecordSchema);

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const SEGMENT_PROPERTIES = new Set<FactProperty>(['clear_width_cm', 'step_free']);
const TOILET_PROPERTIES = new Set<FactProperty>(['toilet_present', 'toilet_grab_rails']);

export function validateRequirementProfile(input: unknown): ValidationResult<RequirementProfile> {
  const schemaIssues = schemaErrors(validateProfileSchema, input, 'RequirementProfile');
  if (schemaIssues.length > 0) return { ok: false, issues: schemaIssues };
  const profile = input as RequirementProfile;
  const issues = semanticProfileIssues(profile);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: profile };
}

export function validateVenueEvidenceRecord(input: unknown): ValidationResult<VenueEvidenceRecord> {
  const schemaIssues = schemaErrors(validateEvidenceRecordSchema, input, 'VenueEvidenceRecord');
  if (schemaIssues.length > 0) return { ok: false, issues: schemaIssues };
  const record = input as VenueEvidenceRecord;
  const issues = semanticEvidenceRecordIssues(record);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: record };
}

export function validateAccessSnapshot(input: unknown): ValidationResult<AccessSnapshot> {
  const sizeIssue = snapshotSizeIssue(input);
  if (sizeIssue) return { ok: false, issues: [sizeIssue] };
  const schemaIssues = schemaErrors(validateSnapshotSchema, input, 'AccessSnapshot');
  if (schemaIssues.length > 0) return { ok: false, issues: schemaIssues };
  const snapshot = input as AccessSnapshot;
  const issues = semanticSnapshotIssues(snapshot);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: snapshot };
}

function snapshotSizeIssue(input: unknown): string | undefined {
  let encoded = '';
  try {
    const serialized = JSON.stringify(input);
    if (serialized === undefined) return 'Snapshot is not JSON-serializable.';
    encoded = serialized;
  } catch {
    return 'Snapshot is not JSON-serializable.';
  }
  const bytes = utf8Bytes(encoded);
  if (bytes > MAX_PUBLIC_SNAPSHOT_BYTES) {
    return `Snapshot is ${bytes} bytes; the maximum is ${MAX_PUBLIC_SNAPSHOT_BYTES}.`;
  }
  return undefined;
}

function schemaErrors(validate: ValidateFunction, input: unknown, label: string): string[] {
  if (validate(input)) return [];
  return (validate.errors ?? []).map((error) => formatAjvError(label, error));
}

function formatAjvError(label: string, error: ErrorObject): string {
  const path = error.instancePath || '/';
  const detail = error.message ?? 'is invalid';
  return `${label}${path} ${detail}`;
}

function semanticProfileIssues(profile: RequirementProfile): string[] {
  const issues: string[] = [];
  if (!isTimeZone(profile.visit.timeZone)) {
    issues.push(`Unknown IANA time zone: ${profile.visit.timeZone}`);
  }
  const start = Date.parse(profile.visit.startsAt);
  const end = Date.parse(profile.visit.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) {
    issues.push('Visit interval must be a non-empty absolute range.');
  }
  const seen = new Set<string>();
  for (const requirement of profile.requirements) {
    if (seen.has(requirement.id)) issues.push(`Duplicate requirement id ${requirement.id}.`);
    seen.add(requirement.id);
    if (requirement.kind === 'min_clear_width_cm' && !isPositiveFinite(requirement.value)) {
      issues.push(`Requirement ${requirement.id} width must be a positive finite number.`);
    }
  }
  return issues;
}

function semanticSnapshotIssues(snapshot: AccessSnapshot): string[] {
  const issues: string[] = [];
  if (!isTimeZone(snapshot.timeZone)) issues.push(`Unknown IANA time zone: ${snapshot.timeZone}`);
  if (Number.isNaN(Date.parse(snapshot.publishedAt))) issues.push('publishedAt is not a timestamp.');

  const ids = new Map<string, string>();
  const claim = (id: string, owner: string) => {
    const previous = ids.get(id);
    if (previous) issues.push(`Id ${id} is used by both ${previous} and ${owner}.`);
    else ids.set(id, owner);
  };

  const facts = new Map<string, AccessFact>();
  for (const fact of snapshot.facts) {
    claim(fact.id, 'fact');
    facts.set(fact.id, fact);
    issues.push(...factIssues(fact));
  }

  const nodes = new Map<string, AccessSnapshot['nodes'][number]>();
  for (const node of snapshot.nodes) {
    claim(node.id, 'node');
    nodes.set(node.id, node);
  }

  const segments = new Map<string, AccessSnapshot['segments'][number]>();
  for (const segment of snapshot.segments) {
    claim(segment.id, 'segment');
    segments.set(segment.id, segment);
    if (!nodes.has(segment.from)) issues.push(`Segment ${segment.id} starts at missing node ${segment.from}.`);
    if (!nodes.has(segment.to)) issues.push(`Segment ${segment.id} ends at missing node ${segment.to}.`);
    for (const factId of segment.factIds) {
      const fact = facts.get(factId);
      if (!fact) {
        issues.push(`Segment ${segment.id} references missing fact ${factId}.`);
        continue;
      }
      if (fact.subjectId !== segment.id) {
        issues.push(`Fact ${factId} is listed on segment ${segment.id} but its subject is ${fact.subjectId}.`);
      }
    }
  }

  const paths = new Map<string, AccessSnapshot['paths'][number]>();
  for (const path of snapshot.paths) {
    claim(path.id, 'path');
    paths.set(path.id, path);
    if (!nodes.has(path.from)) issues.push(`Path ${path.id} starts at missing node ${path.from}.`);
    if (!nodes.has(path.to)) issues.push(`Path ${path.id} ends at missing node ${path.to}.`);
    const nodeIds = connectedNodeIds(path, segments, issues);
    const nodeSet = new Set(nodeIds);
    const segmentSet = new Set(path.segmentIds);
    for (const factId of path.factIds) {
      const fact = facts.get(factId);
      if (!fact) {
        issues.push(`Path ${path.id} references missing fact ${factId}.`);
        continue;
      }
      if (SEGMENT_PROPERTIES.has(fact.property)) {
        if (!segmentSet.has(fact.subjectId)) {
          issues.push(`Fact ${factId} subject ${fact.subjectId} is not a segment of path ${path.id}.`);
        }
      } else if (TOILET_PROPERTIES.has(fact.property)) {
        const node = nodes.get(fact.subjectId);
        if (!node || node.kind !== 'toilet' || !nodeSet.has(fact.subjectId)) {
          issues.push(`Toilet fact ${factId} must reference a toilet node on path ${path.id}.`);
        }
      } else if (!nodeSet.has(fact.subjectId)) {
        issues.push(`Lift fact ${factId} must reference a node on path ${path.id}.`);
      }
    }
  }

  for (const option of snapshot.visitOptions) {
    for (const pathId of option.requiredPathIds) {
      if (!paths.has(pathId)) issues.push(`Visit option ${option.id} references missing path ${pathId}.`);
    }
    issues.push(...openingIssues(option.opensAt, option.closesAt, option.id));
  }

  return issues;
}

function factIssues(fact: AccessFact): string[] {
  const issues: string[] = [];
  if (fact.observedAt !== null && Number.isNaN(Date.parse(fact.observedAt))) {
    issues.push(`Fact ${fact.id} observedAt is not a timestamp.`);
  }
  if (fact.validUntil !== null && Number.isNaN(Date.parse(fact.validUntil))) {
    issues.push(`Fact ${fact.id} validUntil is not a timestamp.`);
  }
  const hasFrom = fact.appliesFrom !== undefined;
  const hasUntil = fact.appliesUntil !== undefined;
  if (hasFrom !== hasUntil) {
    issues.push(`Fact ${fact.id} must set both appliesFrom and appliesUntil.`);
  } else if (fact.appliesFrom !== undefined && fact.appliesUntil !== undefined) {
    const from = Date.parse(fact.appliesFrom);
    const until = Date.parse(fact.appliesUntil);
    if (Number.isNaN(from) || Number.isNaN(until) || from >= until) {
      issues.push(`Fact ${fact.id} has a reversed or invalid applicability interval.`);
    }
  }

  if (fact.state === 'unknown') {
    if (fact.value !== null) issues.push(`Fact ${fact.id} has state unknown but a non-null value.`);
    if (fact.unit !== undefined) issues.push(`Fact ${fact.id} cannot carry a unit while unknown.`);
    return issues;
  }

  if (fact.property === 'clear_width_cm') {
    if (!isPositiveFinite(fact.value)) issues.push(`Fact ${fact.id} clear_width_cm must be a positive finite number.`);
    if (fact.unit !== 'cm') issues.push(`Fact ${fact.id} clear_width_cm must use unit cm.`);
    return issues;
  }
  if (fact.unit !== undefined) issues.push(`Fact ${fact.id} property ${fact.property} does not use a unit.`);
  if (fact.property === 'step_free' || fact.property === 'toilet_present' || fact.property === 'toilet_grab_rails') {
    if (typeof fact.value !== 'boolean') issues.push(`Fact ${fact.id} ${fact.property} must be a boolean.`);
    return issues;
  }
  if (fact.value !== 'operational' && fact.value !== 'unavailable' && fact.value !== 'unknown') {
    issues.push(`Fact ${fact.id} lift_state must be operational, unavailable, or unknown.`);
  }
  return issues;
}

function connectedNodeIds(
  path: AccessSnapshot['paths'][number],
  segments: ReadonlyMap<string, AccessSnapshot['segments'][number]>,
  issues: string[],
): string[] {
  const nodeIds = [path.from];
  let cursor = path.from;
  const seen = new Set<string>();
  for (const segmentId of path.segmentIds) {
    if (seen.has(segmentId)) issues.push(`Path ${path.id} repeats segment ${segmentId}.`);
    seen.add(segmentId);
    const segment = segments.get(segmentId);
    if (!segment) {
      issues.push(`Path ${path.id} references missing segment ${segmentId}.`);
      return nodeIds;
    }
    if (segment.from !== cursor) {
      issues.push(`Path ${path.id} segment ${segmentId} does not continue from ${cursor}.`);
    }
    cursor = segment.to;
    nodeIds.push(cursor);
  }
  if (cursor !== path.to) issues.push(`Path ${path.id} ends at ${cursor} instead of ${path.to}.`);
  return nodeIds;
}

function openingIssues(opensAt: string, closesAt: string, optionId: string): string[] {
  const openKind = openingKind(opensAt);
  const closeKind = openingKind(closesAt);
  if (!openKind || openKind !== closeKind) {
    return [`Visit option ${optionId} opening interval must be two clock times or two timestamps.`];
  }
  if (openKind === 'time') {
    if (clockSeconds(opensAt) >= clockSeconds(closesAt)) {
      return [`Visit option ${optionId} opening interval is reversed or empty.`];
    }
    return [];
  }
  const open = Date.parse(opensAt);
  const close = Date.parse(closesAt);
  if (Number.isNaN(open) || Number.isNaN(close) || open >= close) {
    return [`Visit option ${optionId} opening interval is reversed or empty.`];
  }
  return [];
}

function openingKind(value: string): 'time' | 'instant' | undefined {
  if (TIME_OF_DAY.test(value)) return 'time';
  if (ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value))) return 'instant';
  return undefined;
}

function clockSeconds(value: string): number {
  const match = TIME_OF_DAY.exec(value);
  if (!match) return Number.NaN;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? '0');
  return hours * 3600 + minutes * 60 + seconds;
}

function isTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function semanticEvidenceRecordIssues(record: VenueEvidenceRecord): string[] {
  const issues: string[] = [];

  if (!record.venueId && !record.placeId) {
    issues.push('VenueEvidenceRecord must have at least one of venueId or placeId.');
  }

  if (record.timeZone !== undefined && !isTimeZone(record.timeZone)) {
    issues.push(`Unknown IANA time zone: ${record.timeZone}`);
  }

  if (Number.isNaN(Date.parse(record.retrievedAt))) {
    issues.push('VenueEvidenceRecord.retrievedAt is not a valid ISO-8601 timestamp.');
  }

  for (let index = 0; index < record.claims.length; index += 1) {
    const claim = record.claims[index];
    if (!claim) continue;
    issues.push(...semanticEvidenceClaimIssues(claim, index));
  }

  return issues;
}

function semanticEvidenceClaimIssues(claim: EvidenceClaim, index: number): string[] {
  const issues: string[] = [];
  const prefix = `claims[${index}]`;

  // Timestamps
  if (Number.isNaN(Date.parse(claim.retrievedAt))) {
    issues.push(`${prefix}.retrievedAt is not a valid ISO-8601 timestamp.`);
  }
  if (claim.observedOrPublishedAt !== null && Number.isNaN(Date.parse(claim.observedOrPublishedAt))) {
    issues.push(`${prefix}.observedOrPublishedAt is not a valid ISO-8601 timestamp.`);
  }
  if (claim.appliesFrom != null && Number.isNaN(Date.parse(claim.appliesFrom))) {
    issues.push(`${prefix}.appliesFrom is not a valid ISO-8601 timestamp.`);
  }
  if (claim.appliesUntil != null && Number.isNaN(Date.parse(claim.appliesUntil))) {
    issues.push(`${prefix}.appliesUntil is not a valid ISO-8601 timestamp.`);
  }
  if (claim.appliesFrom != null && claim.appliesUntil != null) {
    const from = Date.parse(claim.appliesFrom);
    const until = Date.parse(claim.appliesUntil);
    if (!Number.isNaN(from) && !Number.isNaN(until) && from >= until) {
      issues.push(`${prefix} has a reversed appliesFrom/appliesUntil interval.`);
    }
  }

  // State consistency
  if (claim.state === 'unknown' && claim.value !== null) {
    issues.push(`${prefix} has state 'unknown' but a non-null value.`);
  }

  // supportingQuote may only be empty for google_places listing flags
  if (
    claim.supportingQuote === '' &&
    !(claim.sourceType === 'google_places' && claim.verificationState === 'listing_flag')
  ) {
    issues.push(
      `${prefix}.supportingQuote may only be empty for google_places sources with verificationState 'listing_flag'.`,
    );
  }

  // Google Places listing flags must not establish width, ramp slope, or live lift
  if (
    claim.sourceType === 'google_places' &&
    claim.verificationState === 'listing_flag' &&
    (claim.property === 'clear_width_cm' ||
      claim.property === 'ramp_access' ||
      claim.property === 'lift_state' ||
      claim.property === 'lift_present') &&
    claim.state === 'known'
  ) {
    issues.push(
      `${prefix}: Google Places listing flags must not establish '${claim.property}' as known. ` +
        `These properties require grounded evidence (verificationState='grounded_quote' or 'staff_confirmed').`,
    );
  }

  return issues;
}

function utf8Bytes(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}
