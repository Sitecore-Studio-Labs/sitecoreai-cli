---
"@sitecoreai-labs/sitecoreai-cli": minor
---

Rate `recipe push` by what it can change. A push without `--allow-prune` only creates and updates items, so the `recipe-push` operation is now rated `write` instead of `destructive`: agents (`m2m` / `mcp` callers, including the MCP `recipe_push` tool) can push on an environment whose policy ceiling is `write`. A push with `--allow-prune` can delete items and still authorizes at the `destructive` tier, as the new `recipe-push-prune` operation.
