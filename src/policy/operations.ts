/**
 * Operation risk registry — the single, auditable classification of
 * scai's mutating operations by risk tier (Phase 3).
 *
 * Anything not listed here is `write`; an entry may also be listed at
 * `write` to record that it was assessed and is not destructive. Listing an operation as
 * `destructive` makes `ensureAllowWrite(root, env, override, id)` — and
 * thus every CLI / SDK / MCP path that runs it — authorize at the
 * `destructive` tier: refused for `m2m` / `mcp` callers, and for a `ci`
 * caller without `ciWrites`. See docs/policy-and-guardrails.md.
 *
 * A security reviewer reads this one file to see everything scai treats
 * as irreversible.
 */

import type { RiskTier } from "./types";

/** Stable id of a risk-classified mutating operation. */
export type OperationId =
  | "cleanup-versions-prune"
  | "cleanup-archive-purge"
  | "cleanup-dead-templates"
  | "cleanup-duplicates"
  | "cleanup-subtree"
  | "cleanup-roles"
  | "cleanup-users"
  | "cleanup-site-residue"
  | "recipe-push"
  | "recipe-push-prune"
  | "deploy-environment-delete"
  | "deploy-project-delete";

/**
 * Risk tier of each classified operation. Every entry is `destructive`
 * (irreversible) except `recipe-push`, which is listed at `write` on
 * purpose: see its comment.
 */
export const OPERATION_RISK: Record<OperationId, RiskTier> = {
  "cleanup-versions-prune": "destructive",
  "cleanup-archive-purge": "destructive",
  "cleanup-dead-templates": "destructive",
  "cleanup-duplicates": "destructive",
  "cleanup-subtree": "destructive",
  "cleanup-roles": "destructive",
  "cleanup-users": "destructive",
  "cleanup-site-residue": "destructive",
  // A recipe push is rated by what it can do. Only a push run with
  // --allow-prune can delete tenant items (PruneChildren in "delete" mode),
  // so that one is destructive. Every other push only creates and updates
  // (plus the rollback of its own creates on failure), so it is `write`.
  "recipe-push": "write",
  "recipe-push-prune": "destructive",
  "deploy-environment-delete": "destructive",
  "deploy-project-delete": "destructive",
};

/** The risk tier of an operation. */
export const riskTierForOperation = (operation: OperationId): RiskTier => OPERATION_RISK[operation];
