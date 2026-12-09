/**
 * Access Facts Kit — public integration surface for venue publishers and tools.
 * Re-exports the shared contracts and deterministic engine. No network I/O.
 */

export {
  validateAccessSnapshot,
  validateRequirementProfile,
  ContractValidationError,
  MAX_PUBLIC_SNAPSHOT_BYTES,
  type AccessSnapshot,
  type RequirementProfile,
  type Assessment,
  type CheckStatus,
  type ValidationResult,
} from '@accessrelay/contracts';

export {
  evaluate,
  aggregateAnd,
  aggregateOr,
  isFactFresh,
  rankAssessments,
} from '@accessrelay/access-engine';

export { accessSnapshotSchema, requirementProfileSchema } from './schemas.js';
