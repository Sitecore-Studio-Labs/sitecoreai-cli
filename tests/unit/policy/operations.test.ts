import { describe, expect, it } from "vitest";
import { OPERATION_RISK, riskTierForOperation } from "../../../src/policy";

describe("operation risk registry", () => {
  it("classifies every registered operation as destructive, except a plain recipe push", () => {
    for (const [id, tier] of Object.entries(OPERATION_RISK)) {
      expect(tier, id).toBe(id === "recipe-push" ? "write" : "destructive");
    }
  });

  it("riskTierForOperation returns the registered tier", () => {
    expect(riskTierForOperation("cleanup-versions-prune")).toBe("destructive");
    expect(riskTierForOperation("recipe-push")).toBe("write");
    expect(riskTierForOperation("recipe-push-prune")).toBe("destructive");
  });

  it("registers the destructive cleanup verbs, recipe push, and deploy deletes", () => {
    const ids = Object.keys(OPERATION_RISK);
    expect(ids).toContain("cleanup-versions-prune");
    expect(ids).toContain("cleanup-archive-purge");
    expect(ids).toContain("cleanup-users");
    expect(ids).toContain("cleanup-site-residue");
    expect(ids).toContain("recipe-push");
    expect(ids).toContain("recipe-push-prune");
    expect(ids).toContain("deploy-environment-delete");
    expect(ids).toContain("deploy-project-delete");
  });
});
