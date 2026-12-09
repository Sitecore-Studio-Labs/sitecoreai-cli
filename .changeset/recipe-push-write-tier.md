---
"@sitecoreai-labs/sitecoreai-cli": minor
---

Rate `recipe push` by what it can change. A push without `--allow-prune` only creates and updates items, so it now authorizes at the `write` tier instead of `destructive`: agents (`m2m` / `mcp` callers, including the MCP `recipe_push` tool) can push on an environment whose policy ceiling is `write`. A push with `--allow-prune` can delete items and still authorizes at the `destructive` tier, now registered as the `recipe-push-prune` operation. Breaking: the `recipe-push` operation id is removed from the exported `OperationId` type and the risk registry; use `recipe-push-prune`.
