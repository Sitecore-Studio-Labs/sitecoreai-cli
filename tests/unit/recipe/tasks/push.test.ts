import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/recipe/tasks/shared", () => ({
  toLogger: vi.fn(),
  resolveTenant: vi.fn(),
  resolveRecipeRoots: vi.fn(),
  recipeSetNeedsRoots: vi.fn(),
  resolveRecipeInputs: vi.fn(),
  resolveCompiledIrInputs: vi.fn(),
  ensureAllowWrite: vi.fn(),
  // Identity passthrough: these tests use envs without site/siteCollection,
  // so derivation is a no-op and resolveCompileRoots sees the env unchanged.
  withDerivedRecipeRoots: (env: unknown) => env,
  ensureSiteCollection: async (env: unknown) => env,
  // These tests use envs without siteScopedGuids, so the seed stays "default".
  resolveSeedSite: () => undefined,
  // No site/siteCollection on these envs → no {site} path segment either.
  resolveSitePathSegment: () => undefined,
  // No --image-defaults flag in these tests → recipe defaults apply.
  loadImageDefaults: async () => undefined,
}));
vi.mock("../../../../src/recipe/io", () => ({
  loadRecipe: vi.fn(),
  loadIr: vi.fn(),
}));
vi.mock("../../../../src/recipe/compile", () => ({
  compileRecipeSet: vi.fn(),
}));
vi.mock("../../../../src/recipe/runtime/execute", () => ({
  executeIr: vi.fn(),
  ensureEnvironmentLanguages: vi.fn(),
  appendSiteLanguages: vi.fn(),
}));
vi.mock("../../../../src/recipe/runtime/cache", () => ({
  loadRecipeCache: vi.fn(),
  cachedSkipFor: vi.fn(),
  hashIr: vi.fn(() => "ir-hash"),
  hashRoots: vi.fn(() => "roots-hash"),
  recordCacheEntry: vi.fn(),
  saveRecipeCache: vi.fn(),
}));
vi.mock("../../../../src/recipe/rollback/rollback-log", () => ({
  createRollbackLogger: vi.fn(),
}));
vi.mock("../../../../src/recipe/api/auth", () => ({
  getAccessToken: vi.fn(),
}));
vi.mock("../../../../src/recipe/api/sites-client", () => ({
  createSitesApiClient: vi.fn(() => ({ kind: "sites-client" })),
}));
vi.mock("../../../../src/recipe/tasks/placeholder-allow", () => ({
  applyPlaceholderAllowControls: vi.fn(),
}));
vi.mock("../../../../src/recipe/items/ensure-marker-field", () => ({
  ensureMarkerField: vi.fn(),
}));

import { runRecipePush } from "../../../../src/recipe/tasks/push";
import * as shared from "../../../../src/recipe/tasks/shared";
import * as io from "../../../../src/recipe/io";
import { compileRecipeSet } from "../../../../src/recipe/compile";
import {
  appendSiteLanguages,
  ensureEnvironmentLanguages,
  executeIr,
} from "../../../../src/recipe/runtime/execute";
import * as cache from "../../../../src/recipe/runtime/cache";
import { createRollbackLogger } from "../../../../src/recipe/rollback/rollback-log";
import { getAccessToken } from "../../../../src/recipe/api/auth";
import { createSitesApiClient } from "../../../../src/recipe/api/sites-client";
import { applyPlaceholderAllowControls } from "../../../../src/recipe/tasks/placeholder-allow";
import { ensureMarkerField } from "../../../../src/recipe/items/ensure-marker-field";

interface FakeLogger {
  isJson: () => boolean;
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  json: ReturnType<typeof vi.fn>;
}

let logger: FakeLogger;
let jsonMode: boolean;

const makeIr = (recipeHandle: string, operations: unknown[] = []) =>
  ({ schemaVersion: "1", recipeHandle, operations }) as never;

const createItemOp = (id: string, itemPath: string) => ({
  op: "CreateItem",
  id,
  path: itemPath,
  parent: { kind: "ref-path", value: `${itemPath}/..` },
  templateOf: "tpl",
  fields: [] as unknown[],
});

const makeResult = (recipeHandle: string, overrides: Record<string, unknown> = {}) => {
  const summary = { create: 1, update: 0, skip: 0, error: 0 };
  return {
    plan: {
      schemaVersion: "1",
      recipeHandle,
      actions: [
        { index: 0, status: "create", operation: { label: "Create X" }, mutation: true },
        { index: 1, status: "update", operation: { label: "Set Y" }, mutation: true },
        { index: 2, status: "skip", operation: { label: "Skip Z" }, mutation: false },
      ],
      summary,
    },
    summary,
    aborted: false,
    // Real executeIr always returns this Map; baseline capture reads it when
    // walking CreateItem fields (now non-empty thanks to the injected marker).
    capturedItemIds: new Map<string, string>(),
    ...overrides,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  jsonMode = false;
  logger = {
    isJson: () => jsonMode,
    info: vi.fn(),
    warn: vi.fn(),
    json: vi.fn(),
  };
  vi.mocked(shared.toLogger).mockReturnValue(logger as never);
  vi.mocked(shared.resolveTenant).mockReturnValue({
    root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
    envName: "test",
    environment: { placeholderSettingsRoots: [] },
    client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
  } as never);
  vi.mocked(shared.resolveRecipeRoots).mockReturnValue({
    templatesRoot: "/t",
    renderingsRoot: "/r",
  } as never);
  vi.mocked(shared.resolveRecipeInputs).mockResolvedValue({
    files: ["hero.recipe.ts"],
    source: "config-glob",
  } as never);
  vi.mocked(io.loadRecipe).mockResolvedValue({
    kind: "component-template",
    handle: "hero",
    name: "Hero",
  } as never);
  vi.mocked(compileRecipeSet).mockReturnValue([makeIr("hero", [createItemOp("op-1", "/t/Hero")])]);
  vi.mocked(createRollbackLogger).mockReturnValue({
    runId: "rb-run",
    logPath: "/tmp/rb/rb-run.jsonl",
    wasUsed: false,
  } as never);
  vi.mocked(cache.cachedSkipFor).mockReturnValue(undefined as never);
  vi.mocked(ensureMarkerField).mockResolvedValue({
    status: "already-present",
    fieldItemId: "f-1",
    sectionItemId: "s-1",
  });
  vi.mocked(executeIr).mockImplementation(async (ir, _client, opts) => {
    (opts as { emit?: (e: unknown) => void }).emit?.({
      kind: "op-applied",
      action: {
        index: 0,
        status: "create",
        operation: { label: "Create X" },
        mutation: true,
      },
    });
    return makeResult((ir as { recipeHandle: string }).recipeHandle) as never;
  });
});

describe("runRecipePush — apply vs dry-run", () => {
  it("enforces the allow-write gate at the write tier and executes in apply mode", async () => {
    const results = await runRecipePush({ allowWrite: true } as never);

    // No --allow-prune: the push can only create and update, so it is
    // gated as a plain write (no destructive operation id).
    expect(shared.ensureAllowWrite).toHaveBeenCalledWith(
      expect.anything(),
      "test",
      true,
      undefined
    );
    expect(executeIr).toHaveBeenCalledTimes(1);
    expect(vi.mocked(executeIr).mock.calls[0][2]).toMatchObject({ mode: "apply" });
    expect(results).toHaveLength(1);
  });

  it("gates a push with --allow-prune at the destructive recipe-push-prune tier", async () => {
    await runRecipePush({ allowWrite: true, allowPrune: true } as never);

    expect(shared.ensureAllowWrite).toHaveBeenCalledWith(
      expect.anything(),
      "test",
      true,
      "recipe-push-prune"
    );
  });

  it("skips the allow-write gate and executes in plan mode for --what-if", async () => {
    await runRecipePush({ whatIf: true } as never);

    expect(shared.ensureAllowWrite).not.toHaveBeenCalled();
    expect(vi.mocked(executeIr).mock.calls[0][2]).toMatchObject({ mode: "plan" });
  });

  it("bootstraps the `Scai Handle` marker field on apply, but not on dry-run", async () => {
    await runRecipePush({ allowWrite: true } as never);
    // Recipe identity depends on the field existing — push ensures it once.
    expect(ensureMarkerField).toHaveBeenCalledTimes(1);

    vi.mocked(ensureMarkerField).mockClear();
    await runRecipePush({ whatIf: true } as never);
    // Dry-run writes nothing, so it must not touch the Standard Template.
    expect(ensureMarkerField).not.toHaveBeenCalled();
  });

  it("stamps the `Scai Handle` identity marker onto every CreateItem op", async () => {
    await runRecipePush({ allowWrite: true } as never);

    // The compiled IR reaching the executor must carry the marker value, not
    // just rely on the field being bootstrapped — otherwise pushed items get
    // an empty `Scai Handle` and identity falls back to path/name matching.
    const executedIr = vi.mocked(executeIr).mock.calls[0][0] as {
      operations: Array<{ op: string; fields?: Array<{ fieldName: string; value: unknown }> }>;
    };
    const createOp = executedIr.operations.find((op) => op.op === "CreateItem");
    const marker = createOp?.fields?.find((f) => f.fieldName === "Scai Handle");
    expect(marker).toBeDefined();
    expect(marker?.value).toEqual({ kind: "string", value: "hero" });
  });

  it("continues the push (best-effort) when the marker bootstrap fails", async () => {
    vi.mocked(ensureMarkerField).mockRejectedValueOnce(new Error("standard template unreachable"));
    const results = await runRecipePush({ allowWrite: true } as never);

    // A bootstrap hiccup degrades to path/name matching — it must not abort.
    expect(executeIr).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Could not bootstrap the `Scai Handle` marker field")
    );
  });

  it("renders a per-op human summary with action tags", async () => {
    await runRecipePush({ allowWrite: true } as never);

    const lines = logger.info.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes("[+]"))).toBe(true);
    expect(lines.some((l) => l.includes("[~]"))).toBe(true);
    expect(lines.some((l) => l.includes("Summary: 1 create"))).toBe(true);
  });

  it("builds crossRecipeRefs from the FULL set, not the --handles subset", async () => {
    // A chunked/batched push (`--handles`) pushes one recipe but references
    // items produced by OTHER batches (e.g. a component's `ref-source-fields`
    // source restriction points at a datasource-item template in a different
    // batch). Those refs must still be pre-seeded so the executor resolves
    // them against the tenant — otherwise the push fails with
    // "not yet in captured map". Regression guard for that ordering bug.
    vi.mocked(compileRecipeSet).mockReturnValue([
      makeIr("hero", [createItemOp("hero-op", "/t/Hero")]),
      makeIr("card", [createItemOp("card-op", "/t/Card")]),
    ]);

    await runRecipePush({ allowWrite: true, handles: ["hero"] } as never);

    // Only `hero` is pushed (card lands in another batch)...
    expect(executeIr).toHaveBeenCalledTimes(1);
    // ...but the cross-recipe pre-seed still carries `card`'s item.
    const opts = vi.mocked(executeIr).mock.calls[0][2] as {
      crossRecipeRefs: ReadonlyMap<string, string>;
    };
    expect(opts.crossRecipeRefs.get("card-op")).toBe("/t/Card");
    expect(opts.crossRecipeRefs.get("hero-op")).toBe("/t/Hero");
  });

  it("emits a JSON envelope in --json mode", async () => {
    jsonMode = true;
    await runRecipePush({ allowWrite: true } as never);

    expect(logger.json).toHaveBeenCalledTimes(1);
    const envelope = logger.json.mock.calls[0][0] as Record<string, unknown>;
    expect(envelope).toMatchObject({
      command: "recipe.push",
      environment: "test",
      meta: { source: "config-glob" },
    });
    // Non-dry-run paths omit `whatIf` (the canonical envelope key
    // appears iff the run was plan-only).
    expect(envelope.whatIf).toBeUndefined();
    const data = envelope.data as { events: unknown[] };
    expect(data.events.length).toBe(1);
  });
});

describe("runRecipePush — recipe-hash skip cache", () => {
  it("short-circuits a cached recipe without executing it", async () => {
    vi.mocked(cache.loadRecipeCache).mockResolvedValue({ entries: {} } as never);
    vi.mocked(cache.cachedSkipFor).mockReturnValue({ lastApplied: "2026-01-01" } as never);

    const results = await runRecipePush({
      allowWrite: true,
      skipUnchangedRecipes: true,
    } as never);

    expect(executeIr).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0].summary).toMatchObject({ create: 0, skip: 1 });
    expect(logger.info.mock.calls.some((c) => String(c[0]).includes("Skipping hero"))).toBe(true);
  });

  it("records a cache entry after a successful apply", async () => {
    vi.mocked(cache.loadRecipeCache).mockResolvedValue({ entries: {} } as never);

    await runRecipePush({ allowWrite: true, skipUnchangedRecipes: true } as never);

    expect(cache.recordCacheEntry).toHaveBeenCalledTimes(1);
    expect(cache.saveRecipeCache).toHaveBeenCalledTimes(1);
  });

  it("does not record a cache entry when the apply aborted", async () => {
    vi.mocked(cache.loadRecipeCache).mockResolvedValue({ entries: {} } as never);
    vi.mocked(executeIr).mockResolvedValue(
      makeResult("hero", {
        aborted: true,
        summary: { create: 0, update: 0, skip: 0, error: 1 },
      }) as never
    );

    await runRecipePush({ allowWrite: true, skipUnchangedRecipes: true } as never);

    expect(cache.recordCacheEntry).not.toHaveBeenCalled();
  });
});

describe("runRecipePush — Sites API token", () => {
  it("mints a Sites API client when an IR carries a CreateSiteFromTemplate op", async () => {
    vi.mocked(compileRecipeSet).mockReturnValue([
      makeIr("site", [{ op: "CreateSiteFromTemplate", id: "s-1" }]),
    ]);
    vi.mocked(getAccessToken).mockResolvedValue("site-token" as never);

    await runRecipePush({ allowWrite: true } as never);

    expect(createSitesApiClient).toHaveBeenCalledWith({ accessToken: "site-token" });
    expect(vi.mocked(executeIr).mock.calls[0][2]).toMatchObject({
      sitesClient: { kind: "sites-client" },
    });
  });

  it("throws AUTH_REQUIRED when the Sites API token cannot be minted", async () => {
    vi.mocked(compileRecipeSet).mockReturnValue([
      makeIr("site", [{ op: "CreateSiteFromTemplate", id: "s-1" }]),
    ]);
    vi.mocked(getAccessToken).mockResolvedValue(null as never);

    await expect(runRecipePush({ allowWrite: true } as never)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });
});

describe("runRecipePush — localization scopes to installed languages", () => {
  it("does NOT auto-provision a SiteRecipe's declared languages (installed-only)", async () => {
    // A SiteRecipe declaring locales the environment doesn't have. The push
    // must NOT create them — localization scopes to what's already installed,
    // so a base-language default can't fan out into every regional variant the
    // CLI would otherwise register (the "5 installed → 25 written" bug).
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "site",
      handle: "showcase-site@1",
      name: "showcase",
      language: "en",
      languages: ["ar-SA", "de-DE"],
    } as never);
    vi.mocked(getAccessToken).mockResolvedValue("site-token" as never);

    await runRecipePush({ allowWrite: true } as never);

    // No language provisioning during the push. `createSite` is the only
    // place that adds languages, and this set has no createSite op — so the
    // declared-but-uninstalled ar-SA / de-DE are never created or written.
    expect(ensureEnvironmentLanguages).not.toHaveBeenCalled();
  });

  it("does not provision languages when the set carries no SiteRecipe", async () => {
    // Default loadRecipe is a component-template — no languages to register.
    await runRecipePush({ allowWrite: true } as never);

    expect(ensureEnvironmentLanguages).not.toHaveBeenCalled();
  });

  it("--languages narrows the compiler's availableLanguages to the scope", async () => {
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "dictionary",
      handle: "ui-labels@1",
      name: "UI Labels",
      phrases: {},
    } as never);
    // No Sites API token → registered-language resolution degrades to
    // undefined, so the scope itself becomes availableLanguages.
    vi.mocked(getAccessToken).mockResolvedValue(undefined as never);

    await runRecipePush({ allowWrite: true, languages: ["en", "de-DE"] } as never);

    expect(vi.mocked(compileRecipeSet).mock.calls[0][1]).toMatchObject({
      availableLanguages: ["en", "de-DE"],
    });
  });

  it("without --languages the resolved registered set passes through untouched", async () => {
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "dictionary",
      handle: "ui-labels@1",
      name: "UI Labels",
      phrases: {},
    } as never);
    vi.mocked(getAccessToken).mockResolvedValue(undefined as never);

    await runRecipePush({ allowWrite: true } as never);

    expect(vi.mocked(compileRecipeSet).mock.calls[0][1]).toMatchObject({
      availableLanguages: undefined,
    });
  });
});

describe("runRecipePush — --provision-languages", () => {
  it("provisions the --languages scope onto the environment before language resolution", async () => {
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);

    await runRecipePush({
      allowWrite: true,
      languages: ["en", "da", "ar-AE"],
      provisionLanguages: true,
    } as never);

    expect(ensureEnvironmentLanguages).toHaveBeenCalledWith({ kind: "sites-client" }, [
      "en",
      "da",
      "ar-AE",
    ]);
  });

  const withProfileSite = (site: string) => {
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: [], site },
      client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
    } as never);
  };

  it("appends the provisioned scope to the profile's existing SITE language list", async () => {
    // A pages-only push carries no Site recipe, so the executor's
    // CreateSiteFromTemplate ensure never runs — the provision flag itself
    // must put the scope on the site's supportedLanguages, or Pages never
    // offers the brand's locales on an existing-site install.
    withProfileSite("duke-energy");
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);
    const listSites = vi
      .fn()
      .mockResolvedValue([{ id: "site-1", name: "duke-energy", supportedLanguages: ["en"] }]);
    vi.mocked(createSitesApiClient).mockReturnValue({ kind: "sites-client", listSites } as never);
    vi.mocked(ensureEnvironmentLanguages).mockResolvedValue(new Set(["en", "da", "ar-ae"]));

    await runRecipePush({
      allowWrite: true,
      languages: ["en", "da", "ar-AE"],
      provisionLanguages: true,
    } as never);

    expect(appendSiteLanguages).toHaveBeenCalledWith(
      expect.objectContaining({ listSites }),
      { siteId: "site-1", missing: ["da", "ar-AE"] },
      new Set(["en", "da", "ar-ae"])
    );
  });

  it("skips the site append when the profile's site does not exist yet (fresh-site install)", async () => {
    withProfileSite("brand-new-site");
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);
    const listSites = vi.fn().mockResolvedValue([]);
    vi.mocked(createSitesApiClient).mockReturnValue({ kind: "sites-client", listSites } as never);
    vi.mocked(ensureEnvironmentLanguages).mockResolvedValue(new Set(["en", "da"]));

    await runRecipePush({
      allowWrite: true,
      languages: ["en", "da"],
      provisionLanguages: true,
    } as never);

    // createSite declares the languages itself on the fresh-site path.
    expect(appendSiteLanguages).not.toHaveBeenCalled();
  });

  it("skips the site append when every scoped code is already on the site's list", async () => {
    withProfileSite("duke-energy");
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);
    const listSites = vi.fn().mockResolvedValue([
      {
        id: "site-1",
        name: "duke-energy",
        supportedLanguages: ["en", "da", "ar-AE"],
      },
    ]);
    vi.mocked(createSitesApiClient).mockReturnValue({ kind: "sites-client", listSites } as never);
    vi.mocked(ensureEnvironmentLanguages).mockResolvedValue(new Set(["en", "da", "ar-ae"]));

    await runRecipePush({
      allowWrite: true,
      languages: ["en", "DA", "ar-AE"],
      provisionLanguages: true,
    } as never);

    expect(listSites).toHaveBeenCalled();
    expect(appendSiteLanguages).not.toHaveBeenCalled();
  });

  it("does not touch the Sites list when the profile has no site configured", async () => {
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);
    vi.mocked(ensureEnvironmentLanguages).mockResolvedValue(new Set(["en", "da"]));

    await runRecipePush({
      allowWrite: true,
      languages: ["en", "da"],
      provisionLanguages: true,
    } as never);

    expect(appendSiteLanguages).not.toHaveBeenCalled();
  });

  it("fails loud (AUTH_REQUIRED) when no Sites API token can be minted for provisioning", async () => {
    vi.mocked(getAccessToken).mockResolvedValue(null as never);

    await expect(
      runRecipePush({
        allowWrite: true,
        languages: ["en", "da"],
        provisionLanguages: true,
      } as never)
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(ensureEnvironmentLanguages).not.toHaveBeenCalled();
  });

  it("rejects --provision-languages without a --languages scope (INPUT_INVALID)", async () => {
    await expect(
      runRecipePush({ allowWrite: true, provisionLanguages: true } as never)
    ).rejects.toMatchObject({ code: "INPUT_INVALID" });
    expect(ensureEnvironmentLanguages).not.toHaveBeenCalled();
  });

  it("does not provision when the flag is absent, even with a --languages scope", async () => {
    vi.mocked(getAccessToken).mockResolvedValue("sites-token" as never);

    await runRecipePush({ allowWrite: true, languages: ["en", "da"] } as never);

    expect(ensureEnvironmentLanguages).not.toHaveBeenCalled();
  });
});

describe("runRecipePush — locale-map SV language resolution", () => {
  it("resolves environment languages for a component recipe with a locale-map default (no dictionary)", async () => {
    // A component recipe whose field carries a `{ en, ar }` Standard-Values
    // locale map — but NO dictionary in the set. The compiler must still get
    // `availableLanguages` so the base `ar` key fans out to the tenant's
    // registered `ar-AE` instead of landing on the bare `ar` version.
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "component-template",
      handle: "hero",
      name: "Hero",
      fields: [{ name: "Heading", shape: "text", default: { en: "Hi", ar: "مرحبا" } }],
    } as never);
    vi.mocked(getAccessToken).mockResolvedValue("cm-token" as never);
    vi.mocked(createSitesApiClient).mockReturnValue({
      listLanguages: async () => [{ iso: "en" }, { regionalIsoCode: "ar-AE" }],
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    const opts = vi.mocked(compileRecipeSet).mock.calls[0][1] as {
      availableLanguages?: string[];
    };
    expect(opts.availableLanguages).toEqual(expect.arrayContaining(["en", "ar-AE"]));
  });

  it("skips language resolution for a plain-string component recipe (no locale maps, no dictionary)", async () => {
    // Default beforeEach loadRecipe is a plain component-template with no
    // locale-map defaults — a component-only push pays no token mint.
    await runRecipePush({ allowWrite: true } as never);

    const opts = vi.mocked(compileRecipeSet).mock.calls[0][1] as {
      availableLanguages?: string[];
    };
    expect(opts.availableLanguages).toBeUndefined();
  });
});

describe("runRecipePush — placeholder allow-controls post-phase", () => {
  it("registers placeholders when a component recipe declares placedIn", async () => {
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "component-template",
      handle: "hero",
      name: "Hero",
      placedIn: ["headless-main"],
    } as never);
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: ["/ph"] },
      client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
    } as never);
    vi.mocked(applyPlaceholderAllowControls).mockResolvedValue({
      patched: 2,
      totalAdded: 3,
      unresolvedRecipeHandles: [],
      unmatchedPlaceholderKeys: [],
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    expect(applyPlaceholderAllowControls).toHaveBeenCalledWith(
      expect.objectContaining({ apply: true, placeholderSettingsRoots: ["/ph"] })
    );
    expect(
      logger.info.mock.calls.some((c) => String(c[0]).includes("Placeholder allow-controls"))
    ).toBe(true);
  });

  it("skips placeholder registration in --what-if mode", async () => {
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "component-template",
      handle: "hero",
      name: "Hero",
      placedIn: ["headless-main"],
    } as never);
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: ["/ph"] },
      client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
    } as never);

    await runRecipePush({ whatIf: true } as never);

    expect(applyPlaceholderAllowControls).not.toHaveBeenCalled();
  });

  it("warns about unmatched placeholder keys and unresolved recipes", async () => {
    vi.mocked(io.loadRecipe).mockResolvedValue({
      kind: "component-template",
      handle: "hero",
      name: "Hero",
      placedIn: ["headless-main"],
    } as never);
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: ["/ph"] },
      client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
    } as never);
    vi.mocked(applyPlaceholderAllowControls).mockResolvedValue({
      patched: 0,
      totalAdded: 0,
      unresolvedRecipeHandles: ["card"],
      unmatchedPlaceholderKeys: ["headless-main"],
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    const warnings = logger.warn.mock.calls.map((c) => String(c[0]));
    expect(warnings.some((w) => w.includes("Unmatched placeholder keys"))).toBe(true);
    expect(warnings.some((w) => w.includes("couldn't be resolved"))).toBe(true);
  });
});

describe("runRecipePush — prefetch and events", () => {
  it("prefetches every CreateItem path through a single batched call", async () => {
    const getItemsByPaths = vi
      .fn()
      .mockResolvedValue(new Map([["/t/Hero", { itemId: "hero-id" }]]));
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: [] },
      client: { getItemsByPaths },
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    expect(getItemsByPaths).toHaveBeenCalledTimes(1);
    expect(getItemsByPaths.mock.calls[0][0]).toContain("/t/Hero");
  });

  it("forwards execution events to the caller's emit hook", async () => {
    const emit = vi.fn();

    await runRecipePush({ allowWrite: true, emit } as never);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ recipe: "hero" });
  });

  it("surfaces the rollback log path when the rollback logger was used", async () => {
    vi.mocked(createRollbackLogger).mockReturnValue({
      runId: "rb-run",
      logPath: "/tmp/rb/rb-run.jsonl",
      wasUsed: true,
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    expect(logger.warn.mock.calls.some((c) => String(c[0]).includes("Rollback audit log"))).toBe(
      true
    );
  });
});

describe("runRecipePush — IR-file and prefetch branches", () => {
  it("loads a pre-compiled .ir.json input directly instead of compiling it", async () => {
    vi.mocked(shared.resolveRecipeInputs).mockResolvedValue({
      files: ["dist/hero.ir.json"],
      source: "input",
    } as never);
    // No recipe files → compileRecipeSet gets an empty list.
    vi.mocked(compileRecipeSet).mockReturnValue([]);
    vi.mocked(io.loadIr).mockResolvedValue(makeIr("hero", [createItemOp("op-1", "/t/Hero")]));

    const results = await runRecipePush({ allowWrite: true } as never);

    expect(io.loadIr).toHaveBeenCalledWith("dist/hero.ir.json");
    expect(io.loadRecipe).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
  });

  it("collects latePath and templateOf ref-path into the prefetch batch", async () => {
    const getItemsByPaths = vi.fn().mockResolvedValue(new Map());
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: [] },
      client: { getItemsByPaths },
    } as never);
    vi.mocked(compileRecipeSet).mockReturnValue([
      makeIr("hero", [
        {
          op: "CreateItem",
          id: "op-1",
          path: "/t/Hero",
          parent: { kind: "ref-path", value: "/t" },
          // templateOf as a ref-path → its parent path is also prefetched.
          templateOf: { kind: "ref-path", value: "/t/BaseTemplate" },
          fields: [],
        },
        // SetField carrying a latePath → also collected.
        { op: "SetField", itemRefKey: "op-1", fieldId: "f", latePath: "/t/Late/Path" },
      ]),
    ]);

    await runRecipePush({ allowWrite: true } as never);

    const prefetched = getItemsByPaths.mock.calls[0][0] as string[];
    expect(prefetched).toContain("/t/BaseTemplate");
    expect(prefetched).toContain("/t/Late/Path");
  });

  it("seeds the Page Designs root refKey when pageDesignsRoot is set", async () => {
    vi.mocked(shared.resolveRecipeRoots).mockReturnValue({
      templatesRoot: "/t",
      renderingsRoot: "/r",
    } as never);
    vi.mocked(shared.resolveTenant).mockReturnValue({
      root: { physicalPath: "/tmp/proj/sitecoreai.cli.json" },
      envName: "test",
      environment: { placeholderSettingsRoots: [], pageDesignsRoot: "/pd" },
      client: { getItemsByPaths: vi.fn().mockResolvedValue(new Map()) },
    } as never);

    await runRecipePush({ allowWrite: true } as never);

    // crossRecipeRefs is internal, but the executor receives it — assert
    // the run completed with the seeded config (no throw, one execute).
    expect(executeIr).toHaveBeenCalledTimes(1);
    const crossRefs = vi.mocked(executeIr).mock.calls[0][2]?.crossRecipeRefs as Map<string, string>;
    expect([...crossRefs.values()]).toContain("/pd");
  });
});

describe("runRecipePush — aborted result rendering", () => {
  it("warns about the rollback summary when a push aborts mid-apply", async () => {
    vi.mocked(executeIr).mockResolvedValue(
      makeResult("hero", {
        aborted: true,
        summary: { create: 0, update: 1, skip: 0, error: 1 },
        rollback: {
          rolledBack: 1,
          errors: [{ label: "Set Y", error: "rollback boom" }],
        },
      }) as never
    );

    await runRecipePush({ allowWrite: true } as never);

    const warnings = logger.warn.mock.calls.map((c) => String(c[0]));
    expect(warnings.some((w) => w.includes("Push aborted at op"))).toBe(true);
    expect(warnings.some((w) => w.includes("rollback failed at Set Y"))).toBe(true);
  });

  it("maps operation-keyed and error-keyed events into the JSON envelope", async () => {
    jsonMode = true;
    vi.mocked(executeIr).mockImplementation(async (ir, _client, opts) => {
      const emit = (opts as { emit?: (e: unknown) => void }).emit;
      // Event carrying `operation` + `index` (e.g. op-start).
      emit?.({ kind: "op-start", index: 3, operation: { label: "Create A" } });
      // Event carrying `action`.
      emit?.({
        kind: "op-applied",
        action: {
          index: 4,
          status: "update",
          operation: { label: "Set B" },
          reason: "field drift",
          diff: { before: "x", after: "y" },
          mutation: true,
        },
      });
      // Event carrying `error`.
      emit?.({ kind: "ir-error", error: "executor blew up" });
      return makeResult((ir as { recipeHandle: string }).recipeHandle) as never;
    });

    await runRecipePush({ allowWrite: true } as never);

    const envelope = logger.json.mock.calls[0][0] as {
      data: { events: Array<Record<string, unknown>> };
    };
    const events = envelope.data.events;
    expect(events).toHaveLength(3);
    // operation-keyed event → label lifted, index from `index`.
    expect(events[0]).toMatchObject({ kind: "op-start", index: 3, label: "Create A" });
    // action-keyed event → label/status/reason/diff/mutation lifted.
    expect(events[1]).toMatchObject({
      kind: "op-applied",
      index: 4,
      label: "Set B",
      status: "update",
      reason: "field drift",
      mutation: true,
    });
    // error-keyed event → error string lifted.
    expect(events[2]).toMatchObject({ kind: "ir-error", error: "executor blew up" });
  });

  it("strips mutation payloads to a presence flag and caps diff values in the envelope", async () => {
    jsonMode = true;
    const hugeValue = "x".repeat(10_000);
    vi.mocked(executeIr).mockImplementation(async (ir, _client, opts) => {
      const emit = (opts as { emit?: (e: unknown) => void }).emit;
      emit?.({
        kind: "op-applied",
        action: {
          index: 0,
          status: "update",
          operation: { label: "Upload logo" },
          diff: [
            { fieldId: "f1", before: hugeValue, after: hugeValue, language: "da-DK" },
            { fieldId: "f2", before: null, after: "short" },
          ],
          // Realistic mediaUpload snapshot: raw asset bytes must never
          // reach the envelope (they overflowed V8's max string length).
          mutation: {
            kind: "mediaUpload",
            itemPath: "logos/logo.png",
            bytes: new Uint8Array(1024),
            mimeType: "image/png",
            mediaRefKey: "ref-1",
          },
        },
      });
      return makeResult((ir as { recipeHandle: string }).recipeHandle) as never;
    });

    await runRecipePush({ allowWrite: true } as never);

    const envelope = logger.json.mock.calls[0][0] as {
      data: { events: Array<Record<string, unknown>> };
    };
    const event = envelope.data.events[0];
    // Mutation is a bare presence flag — no payload, no bytes.
    expect(event.mutation).toBe(true);
    // Long diff values are capped; short ones and nulls pass through.
    const diff = event.diff as Array<Record<string, unknown>>;
    expect(String(diff[0].before).length).toBeLessThan(2200);
    expect(String(diff[0].before)).toContain("[truncated");
    expect(diff[0].language).toBe("da-DK");
    expect(diff[1]).toMatchObject({ fieldId: "f2", before: null, after: "short" });
    // The whole event must serialize small even though the source
    // action held ~20KB of field values plus raw bytes.
    expect(JSON.stringify(event).length).toBeLessThan(6_000);
  });

  it("re-emits the envelope without events when serialization overflows", async () => {
    jsonMode = true;
    vi.mocked(executeIr).mockImplementation(async (ir, _client, opts) => {
      const emit = (opts as { emit?: (e: unknown) => void }).emit;
      emit?.({ kind: "op-start", index: 0, operation: { label: "Create A" } });
      return makeResult((ir as { recipeHandle: string }).recipeHandle) as never;
    });
    // First logger.json call throws the V8 overflow; the fallback path
    // must re-emit rather than let the push exit non-zero after a
    // fully-applied run.
    logger.json.mockImplementationOnce(() => {
      throw new RangeError("Invalid string length");
    });

    await runRecipePush({ allowWrite: true } as never);

    expect(logger.json).toHaveBeenCalledTimes(2);
    const fallback = logger.json.mock.calls[1][0] as {
      data: { events: unknown[] };
      meta: Record<string, unknown>;
    };
    expect(fallback.data.events).toEqual([]);
    expect(fallback.meta).toMatchObject({ eventsOmitted: true });
  });

  it("renders an error-summary action tag for an errored op", async () => {
    vi.mocked(executeIr).mockResolvedValue(
      makeResult("hero", {
        plan: {
          schemaVersion: "1",
          recipeHandle: "hero",
          actions: [
            {
              index: 0,
              status: "error",
              operation: { label: "Create X" },
              reason: "permission denied",
              mutation: false,
            },
          ],
          summary: { create: 0, update: 0, skip: 0, error: 1 },
        },
        summary: { create: 0, update: 0, skip: 0, error: 1 },
        aborted: false,
      }) as never
    );

    await runRecipePush({ allowWrite: true } as never);

    const lines = logger.info.mock.calls.map((c) => String(c[0]));
    // formatActionTag's "error" arm → "[!]"; the reason is appended.
    expect(lines.some((l) => l.includes("[!]") && l.includes("permission denied"))).toBe(true);
  });
});

describe("runRecipePush — --from-compiled (compile once, apply many)", () => {
  beforeEach(() => {
    vi.mocked(shared.resolveCompiledIrInputs).mockResolvedValue({
      files: ["/artifact/hero.ir.json"],
      source: "input-flag",
    } as never);
    vi.mocked(io.loadIr).mockResolvedValue(makeIr("hero", [createItemOp("op-1", "/t/Hero")]));
    // With an all-IR input set, `recipes` is empty and the real compiler
    // returns []. The default mock returns a phantom hero IR regardless of
    // input, so pin it to [] here to reflect the real no-compile path.
    vi.mocked(compileRecipeSet).mockReturnValue([]);
  });

  it("loads IRs from the directory and skips compilation entirely", async () => {
    await runRecipePush({ allowWrite: true, fromCompiled: "/artifact" } as never);

    // The from-compiled input source is used…
    expect(shared.resolveCompiledIrInputs).toHaveBeenCalledWith("/artifact");
    // …instead of the recipe-glob resolver.
    expect(shared.resolveRecipeInputs).not.toHaveBeenCalled();
    // No recipe SOURCES are loaded (no `.recipe.ts` compile).
    expect(io.loadRecipe).not.toHaveBeenCalled();
    // The IR set is loaded and applied.
    expect(io.loadIr).toHaveBeenCalledWith("/artifact/hero.ir.json");
    expect(executeIr).toHaveBeenCalledTimes(1);
    // compileRecipeSet, when reached, sees an empty recipe set — nothing to compile.
    expect(vi.mocked(compileRecipeSet).mock.calls[0][0]).toEqual([]);
  });

  it("still honors --handles scoping against the loaded IR set", async () => {
    vi.mocked(io.loadIr)
      .mockResolvedValueOnce(makeIr("hero", [createItemOp("op-1", "/t/Hero")]))
      .mockResolvedValueOnce(makeIr("footer", [createItemOp("op-2", "/t/Footer")]));
    vi.mocked(shared.resolveCompiledIrInputs).mockResolvedValue({
      files: ["/artifact/hero.ir.json", "/artifact/footer.ir.json"],
      source: "input-flag",
    } as never);

    await runRecipePush({
      allowWrite: true,
      fromCompiled: "/artifact",
      handles: ["footer"],
    } as never);

    // Only the scoped handle applies, even though both IRs were loaded (the
    // full set is needed for cross-recipe ref resolution).
    expect(executeIr).toHaveBeenCalledTimes(1);
    expect((vi.mocked(executeIr).mock.calls[0][0] as { recipeHandle: string }).recipeHandle).toBe(
      "footer"
    );
  });

  const mixedLocaleIr = () =>
    makeIr("page", [
      {
        op: "CreateItem",
        id: "c1",
        path: "/t/Page",
        parent: { kind: "ref-path", value: "/t" },
        templateOf: "tpl",
        name: "Page",
        fields: [
          { fieldId: "f-shared", value: { kind: "string", value: "s" } },
          {
            fieldId: "f-fr",
            language: "fr-CA",
            version: 1,
            value: { kind: "string", value: "fr" },
          },
          { fieldId: "f-de", language: "de", version: 1, value: { kind: "string", value: "de" } },
        ],
      },
      { op: "AddItemVersion", label: "v-fr", itemRefKey: "c1", language: "fr-CA", version: 1 },
      {
        op: "SetField",
        label: "sf-fr",
        itemRefKey: "c1",
        fieldId: "f",
        language: "fr-CA",
        version: 1,
        value: { kind: "string", value: "x" },
      },
      { op: "AddItemVersion", label: "v-de", itemRefKey: "c1", language: "de", version: 1 },
      {
        op: "SetField",
        label: "sf-de",
        itemRefKey: "c1",
        fieldId: "f",
        language: "de",
        version: 1,
        value: { kind: "string", value: "y" },
      },
      {
        op: "SetField",
        label: "sf-shared",
        itemRefKey: "c1",
        fieldId: "f2",
        value: { kind: "string", value: "z" },
      },
    ]);

  it("applies --languages as an apply-time locale filter over the loaded IR", async () => {
    vi.mocked(io.loadIr).mockResolvedValue(mixedLocaleIr());

    // Bare `fr` covers the regional `fr-CA` variant (languageScopeMatches).
    await runRecipePush({
      allowWrite: true,
      fromCompiled: "/artifact",
      languages: ["fr"],
    } as never);

    expect(executeIr).toHaveBeenCalledTimes(1);
    const executed = vi.mocked(executeIr).mock.calls[0][0] as {
      operations: { op: string; label?: string; fields?: { fieldId: string }[] }[];
    };
    // Kept: CreateItem (structural), the fr version stack, and the shared
    // (language-undefined) SetField. Dropped: the de version stack.
    expect(executed.operations.map((o) => o.label ?? o.op)).toEqual([
      "CreateItem",
      "v-fr",
      "sf-fr",
      "sf-shared",
    ]);
    // CreateItem keeps its shared + in-scope field entries, drops the de one.
    // (The injected `Scai Handle` marker field is language-agnostic → kept.)
    const createItem = executed.operations.find((o) => o.op === "CreateItem")!;
    const fieldIds = createItem.fields!.map((f) => f.fieldId);
    expect(fieldIds).toContain("f-shared");
    expect(fieldIds).toContain("f-fr");
    expect(fieldIds).not.toContain("f-de");
    // No warning — the flag is honored now.
    expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining("--languages is ignored"));
  });

  it("drops IRs left empty by the language slice", async () => {
    vi.mocked(io.loadIr)
      .mockResolvedValueOnce(mixedLocaleIr())
      .mockResolvedValueOnce(
        makeIr("de-only", [
          { op: "AddItemVersion", label: "v-de", itemRefKey: "d1", language: "de", version: 1 },
          {
            op: "SetField",
            label: "sf-de",
            itemRefKey: "d1",
            fieldId: "f",
            language: "de",
            version: 1,
            value: { kind: "string", value: "y" },
          },
        ])
      );
    vi.mocked(shared.resolveCompiledIrInputs).mockResolvedValue({
      files: ["/artifact/page.ir.json", "/artifact/de-only.ir.json"],
      source: "input-flag",
    } as never);

    await runRecipePush({
      allowWrite: true,
      fromCompiled: "/artifact",
      languages: ["fr"],
    } as never);

    // The de-only IR has nothing left after the fr slice → not executed.
    expect(executeIr).toHaveBeenCalledTimes(1);
    expect((vi.mocked(executeIr).mock.calls[0][0] as { recipeHandle: string }).recipeHandle).toBe(
      "page"
    );
  });

  it("applies every baked locale when --from-compiled has no --languages scope", async () => {
    vi.mocked(io.loadIr).mockResolvedValue(mixedLocaleIr());

    await runRecipePush({ allowWrite: true, fromCompiled: "/artifact" } as never);

    const executed = vi.mocked(executeIr).mock.calls[0][0] as { operations: unknown[] };
    // Unscoped → nothing dropped (all 6 ops, both fr and de version stacks).
    expect(executed.operations).toHaveLength(6);
  });

  it("rejects --from-compiled combined with --provision-languages", async () => {
    await expect(
      runRecipePush({
        allowWrite: true,
        fromCompiled: "/artifact",
        provisionLanguages: true,
        languages: ["fr"],
      } as never)
    ).rejects.toThrow(/cannot be combined with --provision-languages/);
  });
});
