/**
 * Moved to `@sahamz/db` (`columns.ts`) by `API-003`, so the serving layer can use the
 * same nine outcome-flag aliases without depending on the ingestion stack. Re-exported
 * here so every existing importer keeps working.
 */
export {
  SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow,
} from '@sahamz/db'
