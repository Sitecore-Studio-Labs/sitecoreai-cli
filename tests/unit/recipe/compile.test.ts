import { describe, expect, it } from "vitest";
import {
  AVAILABLE_RENDERINGS_AGGREGATE_HANDLE,
  type CompileContext,
  compileComponentTemplateRecipe,
  compileRecipe,
  compileRecipeSet,
} from "../../../src/recipe/compile";
import type { Recipe } from "../../../src/recipe/schema/recipe";
import {
  fieldId,
  designParameterFieldId,
  designParametersSectionId,
  designParametersTemplateId,
  placeholderSettingsId,
  renderingId,
  sectionId,
  sharedDataFolderTemplateId,
  siteDataFolderTemplateId,
  siteDataFolderTemplateIdForLocation,
  standardValuesId,
  templateId,
  variantId,
  variantsFolderId,
} from "../../../src/recipe/items/guids";
import {
  IDYNAMIC_PLACEHOLDER_TEMPLATE_ID,
  RENDERING_FIELDS,
  SITECORE_TEMPLATES,
  STANDARD_TEMPLATE_ID,
  SXA_COMPONENT_BASE_TEMPLATES,
  SXA_HEADLESS_PARAMS_BASE_TEMPLATES,
  SYSTEM_FIELDS,
  TEMPLATE_FIELD_FIELDS,
} from "../../../src/recipe/ir/sitecore-templates";
import type {
  CreateItemOp,
  Operation,
  SetBaseTemplatesOp,
  SetFieldOp,
  SetStandardValuesOp,
} from "../../../src/recipe/ir/operations";
import { ctaButtonRecipe } from "../../../example/recipes/cta-button.recipe";

const ENUMERATIONS_ROOT = "/sitecore/content/test-tenant/test-site/Settings/Enumerations";

const CONTEXT: CompileContext = {
  templatesRoot: "/sitecore/templates/Project/test-site/Components",
  renderingsRoot: "/sitecore/layout/Renderings/Project/test-site",
  headlessVariantsRoot: "/sitecore/content/test-tenant/test-site/Presentation/Headless Variants",
  enumerationsRoot: ENUMERATIONS_ROOT,
};

const SITE = "default";
const HANDLE = "cta-button@1";

const onlyOp = <K extends Operation["op"]>(
  ops: Operation[],
  kind: K,
  predicate: (op: Extract<Operation, { op: K }>) => boolean
): Extract<Operation, { op: K }> => {
  const matches = ops.filter(
    (op): op is Extract<Operation, { op: K }> =>
      op.op === kind && predicate(op as Extract<Operation, { op: K }>)
  );
  expect(matches).toHaveLength(1);
  return matches[0];
};

const findField = (
  fields: CreateItemOp["fields"],
  fieldGuid: string,
  language?: string
): CreateItemOp["fields"][number] | undefined =>
  fields.find(
    (f) => f.fieldId === fieldGuid && (language === undefined || f.language === language)
  );

describe("compileComponentTemplateRecipe — cta-button worked example", () => {
  const ir = compileComponentTemplateRecipe(ctaButtonRecipe, CONTEXT);

  it("emits exactly 19 operations in the canonical order", () => {
    expect(ir.schemaVersion).toBe("1");
    expect(ir.recipeHandle).toBe(HANDLE);
    // Both `Size` and `ColorScheme` carry sitecore.type: "droplist", so
    // they don't trigger the inline-enum folder + value-item emission
    // (Droplist enumerates from a pipe-list Source string; the folder
    // would just be unused content). The per-site Enumeration template
    // pair is also skipped — nothing references them.
    expect(ir.operations.map((op) => op.op)).toEqual([
      "CreateItem", // 1. template
      "SetBaseTemplates", // 2. template → Standard Template
      "CreateItem", // 3. section "Content"
      "CreateItem", // 4. field "Link"
      "CreateItem", // 5. __Standard Values
      "SetStandardValues", // 6. back-fill
      "CreateItem", // 7. params-template
      "SetBaseTemplates", // 8. params-template → Standard Template
      "CreateItem", // 9. params-section "Parameters"
      "CreateItem", // 10. params-field "Size" (Droplist, pipe-list Source)
      "CreateItem", // 11. params-field "ColorScheme" (Droplist, pipe-list Source)
      "CreateItem", // 12. params __Standard Values
      "SetStandardValues", // 13. back-fill params-template
      "CreateItem", // 14. rendering
      "CreateItem", // 15. variants-folder
      "CreateItem", // 16. variant "Default"
      "CreateItem", // 17. variant "Outline"
      "CreateItem", // 18. variant "Ghost"
      "CreateItem", // 19. variant "Link"
    ]);
  });

  it("compilation is pure: same inputs produce identical IR", () => {
    const second = compileComponentTemplateRecipe(ctaButtonRecipe, CONTEXT);
    expect(second).toEqual(ir);
  });

  it("template item uses recipe.name, displayName goes to __Display name", () => {
    const op = ir.operations[0] as CreateItemOp;
    expect(op.id).toBe(templateId(SITE, HANDLE));
    expect(op.path).toBe(`${CONTEXT.templatesRoot}/CtaButton`);
    expect(op.parent).toEqual({ kind: "ref-path", value: CONTEXT.templatesRoot });
    expect(op.templateOf).toBe(SITECORE_TEMPLATES.TEMPLATE);
    expect(op.name).toBe("CtaButton");
    const displayName = findField(op.fields, SYSTEM_FIELDS.DISPLAY_NAME, "en");
    expect(displayName?.value).toEqual({ kind: "string", value: "CTA Button" });
  });

  it("template inherits Standard Template + the SXA Foundation bases (per-site SVs, Horizon datasource grouping, publishing grouping)", () => {
    const op = ir.operations[1] as SetBaseTemplatesOp;
    expect(op.itemRefKey).toBe(templateId(SITE, HANDLE));
    expect(op.baseTemplates).toEqual([STANDARD_TEMPLATE_ID, ...SXA_COMPONENT_BASE_TEMPLATES]);
  });

  it("section 'Content' is parented under the template", () => {
    const op = ir.operations[2] as CreateItemOp;
    expect(op.id).toBe(sectionId(SITE, HANDLE, "Content"));
    expect(op.parent).toEqual({ kind: "ref-recipe", refKey: templateId(SITE, HANDLE) });
    expect(op.path).toBe(`${CONTEXT.templatesRoot}/CtaButton/Content`);
    expect(op.templateOf).toBe(SITECORE_TEMPLATES.TEMPLATE_SECTION);
    expect(op.name).toBe("Content");
  });

  it("Link field carries General Link type (sitecore.type override) and sortOrder 100", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.name === "Link" && o.templateOf === SITECORE_TEMPLATES.TEMPLATE_FIELD
    );
    expect(op.id).toBe(fieldId(SITE, HANDLE, "Link"));
    expect(op.parent).toEqual({
      kind: "ref-recipe",
      refKey: sectionId(SITE, HANDLE, "Content"),
    });
    const type = findField(op.fields, TEMPLATE_FIELD_FIELDS.TYPE);
    expect(type?.value).toEqual({ kind: "string", value: "General Link" });
    const sortOrder = findField(op.fields, SYSTEM_FIELDS.SORT_ORDER);
    expect(sortOrder?.value).toEqual({ kind: "number", value: 100 });
  });

  it("standard values item has templateOf = template's own refKey (chicken-and-egg)", () => {
    const op = ir.operations[4] as CreateItemOp;
    expect(op.id).toBe(standardValuesId(SITE, HANDLE));
    expect(op.parent).toEqual({ kind: "ref-recipe", refKey: templateId(SITE, HANDLE) });
    // templateOf carries the template's recipe-internal refKey; the executor
    // resolves it to the assigned itemId via capturedItemIds at apply time.
    expect(op.templateOf).toBe(templateId(SITE, HANDLE));
    expect(op.name).toBe("__Standard Values");
  });

  it("back-fills template.__Standard values via SetStandardValues op", () => {
    const op = ir.operations[5] as SetStandardValuesOp;
    expect(op.templateRefKey).toBe(templateId(SITE, HANDLE));
    expect(op.standardValuesRefKey).toBe(standardValuesId(SITE, HANDLE));
  });

  it("params template lands under the templates root with `<name> Parameters`", () => {
    const op = ir.operations[6] as CreateItemOp;
    expect(op.id).toBe(designParametersTemplateId(SITE, HANDLE));
    expect(op.parent).toEqual({ kind: "ref-path", value: CONTEXT.templatesRoot });
    expect(op.path).toBe(`${CONTEXT.templatesRoot}/CtaButton Parameters`);
    expect(op.name).toBe("CtaButton Parameters");
    const displayName = findField(op.fields, SYSTEM_FIELDS.DISPLAY_NAME, "en");
    expect(displayName?.value).toEqual({ kind: "string", value: "CTA Button Parameters" });
  });

  it("params section is parented under the params template", () => {
    const op = ir.operations[8] as CreateItemOp;
    expect(op.id).toBe(designParametersSectionId(SITE, HANDLE, "Parameters"));
    expect(op.parent).toEqual({
      kind: "ref-recipe",
      refKey: designParametersTemplateId(SITE, HANDLE),
    });
    expect(op.name).toBe("Parameters");
  });

  it("params field 'Size' carries Droplist (sitecore.type override) + pipe-list Source", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) =>
        o.name === "Size" &&
        o.parent.kind === "ref-recipe" &&
        o.parent.refKey === designParametersSectionId(SITE, HANDLE, "Parameters")
    );
    expect(op.id).toBe(designParameterFieldId(SITE, HANDLE, "Size"));
    // sitecore.type: "droplist" override → Type=Droplist + Source as a
    // pipe-separated value list. The Droplist field reads its options
    // straight from the Source string; no folder lookup, no per-field
    // enum value items emitted.
    const type = findField(op.fields, TEMPLATE_FIELD_FIELDS.TYPE);
    expect(type?.value).toEqual({ kind: "string", value: "Droplist" });
    const source = findField(op.fields, TEMPLATE_FIELD_FIELDS.SOURCE);
    expect(source?.value).toEqual({
      kind: "string",
      value: "default|lg|sm|xs",
    });
  });

  it("rendering carries componentName, Datasource Template (template path) + Parameters Template", () => {
    const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === renderingId(SITE, HANDLE));
    expect(op.parent).toEqual({ kind: "ref-path", value: CONTEXT.renderingsRoot });
    expect(op.templateOf).toBe(SITECORE_TEMPLATES.RENDERING);
    expect(op.name).toBe("CtaButton");
    expect(findField(op.fields, RENDERING_FIELDS.COMPONENT_NAME)?.value).toEqual({
      kind: "string",
      value: "CtaButton",
    });
    // The PATH of the component's own (inline-fields) template, not its
    // GUID: the Agent API behind the Marketer MCP only resolves a path.
    const tpl = onlyOp(ir.operations, "CreateItem", (o) => o.id === templateId(SITE, HANDLE));
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)?.value).toEqual({
      kind: "string",
      value: tpl.path,
    });
    expect(findField(op.fields, RENDERING_FIELDS.PARAMETERS_TEMPLATE)?.value).toEqual({
      kind: "ref-recipe",
      refKey: designParametersTemplateId(SITE, HANDLE),
    });
  });

  it("rendering's Datasource Location is the recipe's query string", () => {
    const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === renderingId(SITE, HANDLE));
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_LOCATION)?.value).toEqual({
      kind: "string",
      value: "query:$site/*[@@name='Data']",
    });
  });

  it("rendering's OtherProperties merges compiler defaults with recipe overrides", () => {
    const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === renderingId(SITE, HANDLE));
    const otherProps = findField(op.fields, RENDERING_FIELDS.OTHER_PROPERTIES);
    expect(otherProps?.value).toMatchObject({
      kind: "url-string-map",
      entries: { IsAutoDatasourceRendering: "true" },
    });
  });

  it("per-rendering Headless Variants folder lands under the configured root with HeadlessVariants template (no section)", () => {
    // cta-button has no `section`, so the per-rendering folder is parented
    // directly at headlessVariantsRoot (no grouping layer above).
    const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === variantsFolderId(SITE, HANDLE));
    expect(op.parent).toEqual({
      kind: "ref-path",
      value: CONTEXT.headlessVariantsRoot,
    });
    expect(op.templateOf).toBe(SITECORE_TEMPLATES.HEADLESS_VARIANTS);
    expect(op.name).toBe("CtaButton");
    expect(op.path).toBe(`${CONTEXT.headlessVariantsRoot}/CtaButton`);
  });

  it("emits one Variant Definition item per recipe.variants entry under the per-rendering folder", () => {
    const variantNames = ["Default", "Outline", "Ghost", "Link"];
    for (const name of variantNames) {
      const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === variantId(SITE, HANDLE, name));
      expect(op.parent).toEqual({ kind: "ref-recipe", refKey: variantsFolderId(SITE, HANDLE) });
      expect(op.templateOf).toBe(SITECORE_TEMPLATES.VARIANT_DEFINITION);
      expect(op.name).toBe(name);
      expect(op.path).toBe(`${CONTEXT.headlessVariantsRoot}/CtaButton/${name}`);
    }
  });

  it("every operation carries policy CreateAndUpdate (cta-button has no inline-enum + Droplink, so no template-ensure CreateOnly ops)", () => {
    // The per-site Enumeration template pair only emits when an inline
    // enum field with Type=Droplink (the default for shape=enum) is
    // encountered. cta-button overrides every enum param to Droplist,
    // so no template-ensure ops fire and every op stays CreateAndUpdate.
    for (const op of ir.operations) {
      expect(op.policy).toBe("CreateAndUpdate");
    }
  });
});

describe("compileRecipeSet — Headless Variants tree layout (regression)", () => {
  // SXA Headless Pages chrome enumerates variants by finding
  // HEADLESS_VARIANTS items as DIRECT children of
  // `<site>/Presentation/Headless Variants` (depth 1), then enumerating
  // each one's VARIANT_DEFINITION children (depth 2). Before the
  // 2026-05-31 fix, scai wrapped each rendering's variants folder in
  // an extra HEADLESS_VARIANTS_GROUPING section folder when the recipe
  // declared a section — pushing the variants to depth 3 where the
  // chrome couldn't see them. Verified against a working tenant
  // 2026-05-31.
  const SECTION_RECIPE: Recipe = {
    kind: "component-section",
    schemaVersion: "1",
    handle: "ui-section@1",
    name: "UI",
    displayName: "UI Components",
    sortOrder: 10,
  };
  const RECIPE_WITH_SECTION: Recipe = {
    kind: "component-template",
    schemaVersion: "1",
    handle: "promo-block@1",
    name: "PromoBlock",
    displayName: "Promo Block",
    section: { handle: "ui-section@1" },
    fields: [{ name: "Heading", shape: "text" }],
    variants: [{ name: "Default" }, { name: "Centered" }],
  };

  // compileRecipeSet returns one IR per recipe; pick the template
  // recipe's IR by handle.
  const compileSet = () => {
    const irs = compileRecipeSet([SECTION_RECIPE, RECIPE_WITH_SECTION], CONTEXT);
    const template = irs.find((ir) => ir.recipeHandle === "promo-block@1");
    if (!template) {
      throw new Error("template IR missing from compileRecipeSet output");
    }
    return template;
  };

  it("does NOT emit a HEADLESS_VARIANTS_GROUPING folder under the headless variants root even when the recipe has a section", () => {
    const ir = compileSet();
    const groupingFolders = ir.operations.filter(
      (op): op is CreateItemOp =>
        op.op === "CreateItem" &&
        op.templateOf === SITECORE_TEMPLATES.HEADLESS_VARIANTS_GROUPING &&
        typeof op.path === "string" &&
        op.path.startsWith(CONTEXT.headlessVariantsRoot)
    );
    expect(groupingFolders).toHaveLength(0);
  });

  it("per-rendering folder is parented directly at the headless variants root regardless of recipe.section", () => {
    const ir = compileSet();
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.id === variantsFolderId(SITE, "promo-block@1")
    );
    expect(op.parent).toEqual({
      kind: "ref-path",
      value: CONTEXT.headlessVariantsRoot,
    });
    expect(op.path).toBe(`${CONTEXT.headlessVariantsRoot}/PromoBlock`);
    expect(op.templateOf).toBe(SITECORE_TEMPLATES.HEADLESS_VARIANTS);
  });

  it("variants land at root/<Rendering>/<Variant> (depth 2 under the Headless Variants root)", () => {
    const ir = compileSet();
    for (const name of ["Default", "Centered"]) {
      const op = onlyOp(
        ir.operations,
        "CreateItem",
        (o) => o.id === variantId(SITE, "promo-block@1", name)
      );
      expect(op.templateOf).toBe(SITECORE_TEMPLATES.VARIANT_DEFINITION);
      expect(op.path).toBe(`${CONTEXT.headlessVariantsRoot}/PromoBlock/${name}`);
    }
  });
});

describe("compileComponentTemplateRecipe — section grouping", () => {
  it("groups fields by sitecore.section in first-occurrence order", () => {
    const ir = compileComponentTemplateRecipe(
      {
        kind: "component-template",
        schemaVersion: "1",
        handle: "two-section@1",
        name: "TwoSection",
        displayName: "Two Section",
        fields: [
          {
            name: "Title",
            shape: "text",
            sitecore: { section: "Content", sortOrder: 100 },
          },
          {
            name: "Media",
            shape: "image",
            sitecore: { section: "Media", sortOrder: 100 },
          },
          {
            name: "Description",
            shape: "text",
            sitecore: { section: "Content", sortOrder: 200, type: "multi-line-text" },
          },
        ],
      },
      CONTEXT
    );

    const sectionCreates = ir.operations.filter(
      (op): op is CreateItemOp =>
        op.op === "CreateItem" && op.templateOf === SITECORE_TEMPLATES.TEMPLATE_SECTION
    );
    expect(sectionCreates.map((op) => op.name)).toEqual(["Content", "Media"]);

    const description = ir.operations.find(
      (op): op is CreateItemOp => op.op === "CreateItem" && op.name === "Description"
    );
    const type = description?.fields.find((f) => f.fieldId === TEMPLATE_FIELD_FIELDS.TYPE);
    expect(type?.value).toEqual({ kind: "string", value: "Multi-Line Text" });
  });
});

describe("compileComponentTemplateRecipe — shape defaults", () => {
  it("defaults `text` to single-line-text when no sitecore.type override", () => {
    const ir = compileComponentTemplateRecipe(
      {
        kind: "component-template",
        schemaVersion: "1",
        handle: "default-text@1",
        name: "DefaultText",
        displayName: "Default Text",
        fields: [{ name: "Title", shape: "text" }],
      },
      CONTEXT
    );
    const titleField = ir.operations.find(
      (op): op is CreateItemOp => op.op === "CreateItem" && op.name === "Title"
    );
    const type = titleField?.fields.find((f) => f.fieldId === TEMPLATE_FIELD_FIELDS.TYPE);
    expect(type?.value).toEqual({ kind: "string", value: "Single-Line Text" });
  });

  it("defaults `reference` with multiple=true to treelist", () => {
    const ir = compileComponentTemplateRecipe(
      {
        kind: "component-template",
        schemaVersion: "1",
        handle: "ref-multi@1",
        name: "RefMulti",
        displayName: "Ref Multi",
        fields: [{ name: "Tags", shape: "reference", multiple: true }],
      },
      CONTEXT
    );
    const tagsField = ir.operations.find(
      (op): op is CreateItemOp => op.op === "CreateItem" && op.name === "Tags"
    );
    const type = tagsField?.fields.find((f) => f.fieldId === TEMPLATE_FIELD_FIELDS.TYPE);
    expect(type?.value).toEqual({ kind: "string", value: "Treelist" });
  });
});

describe("compileComponentTemplateRecipe — recipes without optional buckets", () => {
  it("compiles a fields-only recipe (no params, no variants) to a smaller IR", () => {
    const ir = compileComponentTemplateRecipe(
      {
        kind: "component-template",
        schemaVersion: "1",
        handle: "minimal@1",
        name: "Minimal",
        displayName: "Minimal",
        fields: [{ name: "Title", shape: "text" }],
      },
      CONTEXT
    );
    expect(
      ir.operations.find((op) => op.op === "CreateItem" && op.name === "Variants")
    ).toBeUndefined();
    expect(
      ir.operations.find((op) => op.op === "CreateItem" && op.name === "Minimal Parameters")
    ).toBeUndefined();
    const renderingOp = ir.operations.find(
      (op): op is CreateItemOp =>
        op.op === "CreateItem" && op.templateOf === SITECORE_TEMPLATES.RENDERING
    );
    expect(
      renderingOp?.fields.find((f) => f.fieldId === RENDERING_FIELDS.PARAMETERS_TEMPLATE)
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Coverage top-up: compileRecipeSet's Available Renderings aggregate and the
// compileRecipe front-door dispatcher.
// ---------------------------------------------------------------------------

const uiSection: Recipe = {
  kind: "component-section",
  schemaVersion: "1",
  handle: "ui-section@1",
  name: "UI",
  displayName: "UI Components",
  sortOrder: 10,
};

const componentInSection = (handle: string, name: string): Recipe => ({
  kind: "component-template",
  schemaVersion: "1",
  handle,
  name,
  displayName: name,
  section: { handle: "ui-section@1" },
  fields: [{ name: "Title", shape: "text" }],
});

describe("compileRecipeSet — Available Renderings aggregate", () => {
  const CTX_WITH_RENDERINGS: CompileContext = {
    ...CONTEXT,
    availableRenderingsRoot:
      "/sitecore/content/test-tenant/test-site/Presentation/Available Renderings",
  };

  it("emits no Available Renderings IR when availableRenderingsRoot is unset", () => {
    const irs = compileRecipeSet([uiSection, componentInSection("card@1", "Card")], CONTEXT);
    expect(
      irs.find((ir) => ir.recipeHandle === AVAILABLE_RENDERINGS_AGGREGATE_HANDLE)
    ).toBeUndefined();
  });

  it("emits no Available Renderings IR when no component carries a section", () => {
    const sectionlessComponent: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "loose@1",
      name: "Loose",
      displayName: "Loose",
      fields: [{ name: "Title", shape: "text" }],
    };
    const irs = compileRecipeSet([sectionlessComponent], CTX_WITH_RENDERINGS);
    expect(
      irs.find((ir) => ir.recipeHandle === AVAILABLE_RENDERINGS_AGGREGATE_HANDLE)
    ).toBeUndefined();
  });

  it("emits a CreateItem + Renderings SetField per section, carrying the section displayName and sortOrder", () => {
    const irs = compileRecipeSet(
      [uiSection, componentInSection("card@1", "Card"), componentInSection("badge@1", "Badge")],
      CTX_WITH_RENDERINGS
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === AVAILABLE_RENDERINGS_AGGREGATE_HANDLE);
    expect(aggregate).toBeDefined();

    const sectionCreate = aggregate!.operations.find(
      (op): op is CreateItemOp => op.op === "CreateItem"
    );
    expect(sectionCreate?.name).toBe("UI");
    expect(
      sectionCreate?.fields.find((f) => f.fieldId === SYSTEM_FIELDS.DISPLAY_NAME)?.value
    ).toEqual({ kind: "string", value: "UI Components" });
    expect(
      sectionCreate?.fields.find((f) => f.fieldId === SYSTEM_FIELDS.SORT_ORDER)?.value
    ).toEqual({ kind: "number", value: 10 });

    const renderingsField = aggregate!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    // Two components in the section → the rendering list has two refKeys,
    // sorted by handle (badge@1 before card@1).
    expect(renderingsField?.value).toMatchObject({ kind: "ref-recipe-list" });
    expect((renderingsField?.value as { refKeys: string[] }).refKeys).toHaveLength(2);
  });
});

describe("compileRecipe — front-door dispatcher", () => {
  it("dispatches a placeholder recipe", () => {
    const placeholder: Recipe = {
      kind: "placeholder",
      schemaVersion: "1",
      handle: "header-slot@1",
      key: "/header",
      name: "Header",
      displayName: "Header",
    };
    const ir = compileRecipe(placeholder, {
      ...CONTEXT,
      placeholderSettingsRoot:
        "/sitecore/content/test-tenant/test-site/Presentation/Placeholder Settings",
    });
    expect(ir.recipeHandle).toBe("header-slot@1");
  });

  it("dispatches a component-section recipe", () => {
    const ir = compileRecipe(uiSection, CONTEXT);
    expect(ir.recipeHandle).toBe("ui-section@1");
  });

  it("is idempotent — re-running compileRecipe yields identical IR", () => {
    const first = compileRecipe(uiSection, CONTEXT);
    const second = compileRecipe(uiSection, CONTEXT);
    expect(second).toEqual(first);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage — compileRecipeSet's cross-recipe aggregate IRs.
// ---------------------------------------------------------------------------

const componentWithSiteSubfolder = (handle: string, name: string, subfolder: string): Recipe => ({
  kind: "component-template",
  schemaVersion: "1",
  handle,
  name,
  displayName: name,
  fields: [{ name: "Title", shape: "text" }],
  datasource: {
    locations: [{ scope: "site", subfolder }],
  },
});

describe("compileRecipeSet — Shared Data Folders aggregate", () => {
  const CTX: CompileContext = {
    ...CONTEXT,
    componentsRoot: "/sitecore/templates/Project/test-site/Components",
    contentItemsRoot: "/sitecore/content/test-tenant/test-site/Data",
  };

  it("emits no Shared Data Folders IR when no site subfolder is shared by ≥2 recipes", () => {
    // Single component touching the subfolder → singleton, not shared.
    const irs = compileRecipeSet([componentWithSiteSubfolder("badge@1", "Badge", "ui")], CTX);
    expect(irs.find((ir) => ir.recipeHandle === "__shared-data-folders__")).toBeUndefined();
  });

  it("emits a shared template + SV + base-templates for a subfolder shared by 2 recipes", () => {
    const irs = compileRecipeSet(
      [
        componentWithSiteSubfolder("badge@1", "Badge", "ui/badges"),
        componentWithSiteSubfolder("tag@1", "Tag", "ui/badges"),
      ],
      CTX
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__shared-data-folders__");
    expect(aggregate).toBeDefined();
    // Template-creation IR (Insert Options SetField is split into a
    // separate, later IR — see the ordering test below):
    // CreateItem template, SetBaseTemplates, CreateItem __Standard
    // Values, SetStandardValues.
    const opKinds = aggregate!.operations.map((op) => op.op);
    expect(opKinds).toEqual(["CreateItem", "SetBaseTemplates", "CreateItem", "SetStandardValues"]);
    // Multi-segment subfolder `ui/badges`: leaf becomes `badges Data Folder`.
    const tpl = aggregate!.operations.find(
      (op): op is CreateItemOp => op.op === "CreateItem" && op.name.endsWith("Data Folder")
    );
    expect(tpl!.name).toBe("badges Data Folder");
  });

  it("emits the shared Insert Options SetField in a separate IR with both datasource templates", () => {
    const irs = compileRecipeSet(
      [
        componentWithSiteSubfolder("badge@1", "Badge", "ui/badges"),
        componentWithSiteSubfolder("tag@1", "Tag", "ui/badges"),
      ],
      CTX
    );
    const insertOptionsIr = irs.find(
      (ir) => ir.recipeHandle === "__shared-data-folder-insert-options__"
    );
    expect(insertOptionsIr).toBeDefined();
    expect(insertOptionsIr!.operations.map((op) => op.op)).toEqual(["SetField"]);
    const insertOptions = insertOptionsIr!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    // Insert Options aggregates both contributing recipes' datasource
    // templates, sorted by handle (badge@1 before tag@1).
    expect((insertOptions!.value as { refKeys: string[] }).refKeys).toHaveLength(2);
  });

  it("shared Insert Options union references each contributor's DATASOURCE templates, not its recipe handle", () => {
    // A compatible-datasources contributor (datasource.templates[])
    // creates no template under its own handle — the union must carry
    // its listed content templates instead.
    const compatible: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "link-list@1",
      name: "LinkList",
      displayName: "Link List",
      datasource: {
        templates: [{ handle: "link-list-content@1" }],
        autoCreate: false,
        openPropertiesAfterAdd: false,
        locations: [{ scope: "site", subfolder: "ui/badges" }],
      },
    };
    const irs = compileRecipeSet(
      [componentWithSiteSubfolder("badge@1", "Badge", "ui/badges"), compatible],
      CTX
    );
    const insertOptionsIr = irs.find(
      (ir) => ir.recipeHandle === "__shared-data-folder-insert-options__"
    );
    const insertOptions = insertOptionsIr!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    const refKeys = (insertOptions!.value as { refKeys: string[] }).refKeys;
    expect(refKeys).toContain(templateId(SITE, "badge@1"));
    expect(refKeys).toContain(templateId(SITE, "link-list-content@1"));
    expect(refKeys).not.toContain(templateId(SITE, "link-list@1"));
    // The shared subfolder still lands in the site-data-root union as a
    // shared template ref.
    const rootAggregate = irs.find((ir) => ir.recipeHandle === "__site-data-root__");
    const rootRefKeys = (
      rootAggregate!.operations.find((op): op is SetFieldOp => op.op === "SetField")!.value as {
        refKeys: string[];
      }
    ).refKeys;
    expect(rootRefKeys).toContain(sharedDataFolderTemplateId(SITE, "ui/badges"));
  });

  it("creates the shared Data Folder template BEFORE any folder item that references it", () => {
    // Regression: a shared family datasource folder (e.g. cards-and-lists
    // "Articles", shared by article-card + articles-list-grid +
    // articles-carousel) is created with `templateOf =
    // sharedDataFolderTemplateId(...)`. If the shared template lands
    // AFTER the per-recipe folder items, Authoring GraphQL aborts the
    // push with "Cannot find a template with the <id> id", which rolls
    // back the owning recipe and cascades to its siblings. The
    // template-creation IR must come before every per-recipe IR.
    const irs = compileRecipeSet(
      [
        componentWithSiteSubfolder("badge@1", "Badge", "ui/badges"),
        componentWithSiteSubfolder("tag@1", "Tag", "ui/badges"),
      ],
      CTX
    );

    const sharedTemplateIrIndex = irs.findIndex(
      (ir) => ir.recipeHandle === "__shared-data-folders__"
    );
    expect(sharedTemplateIrIndex).toBeGreaterThanOrEqual(0);

    // Every IR that creates a `site-data-folder:` ITEM referencing the
    // shared template must appear AFTER the template-creation IR.
    const folderItemIrIndexes = irs
      .map((ir, i) => ({ ir, i }))
      .filter(({ ir }) =>
        ir.operations.some(
          (op) => op.op === "CreateItem" && op.label.startsWith("site-data-folder:")
        )
      )
      .map(({ i }) => i);

    expect(folderItemIrIndexes.length).toBeGreaterThan(0);
    for (const folderIdx of folderItemIrIndexes) {
      expect(folderIdx).toBeGreaterThan(sharedTemplateIrIndex);
    }

    // And the Insert Options IR (which depends on per-recipe datasource
    // templates) must come AFTER those per-recipe folder IRs.
    const insertOptionsIrIndex = irs.findIndex(
      (ir) => ir.recipeHandle === "__shared-data-folder-insert-options__"
    );
    expect(insertOptionsIrIndex).toBeGreaterThan(Math.max(...folderItemIrIndexes));
  });
});

describe("compileRecipeSet — Site Data Root aggregate", () => {
  const CTX: CompileContext = {
    ...CONTEXT,
    componentsRoot: "/sitecore/templates/Project/test-site/Components",
    contentItemsRoot: "/sitecore/content/test-tenant/test-site/Data",
  };

  it("emits no Site Data Root IR when no recipe has a site-scoped subfolder", () => {
    const irs = compileRecipeSet([componentInSection("card@1", "Card"), uiSection], CTX);
    expect(irs.find((ir) => ir.recipeHandle === "__site-data-root__")).toBeUndefined();
  });

  it("aggregates singleton + shared Data Folder templates into the root SV Insert Options", () => {
    const irs = compileRecipeSet(
      [
        // Singleton site subfolder → one per-recipe Data Folder template.
        componentWithSiteSubfolder("hero@1", "Hero", "heroes"),
        // Shared site subfolder → coalesced shared Data Folder template.
        componentWithSiteSubfolder("badge@1", "Badge", "badges"),
        componentWithSiteSubfolder("tag@1", "Tag", "badges"),
      ],
      CTX
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__site-data-root__");
    expect(aggregate).toBeDefined();
    expect(aggregate!.operations.map((op) => op.op)).toEqual(["CreateItem", "SetField"]);
    const insertOptions = aggregate!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    const refKeys = (insertOptions!.value as { refKeys: string[] }).refKeys;
    // Folder template + 1 singleton (hero) + 1 shared subfolder (badges).
    expect(refKeys).toHaveLength(3);
  });

  it("references the per-LOCATION template for singletons with allowedTemplates — not the never-created legacy per-recipe template", () => {
    // Regression: avatar-block@1's only site location declares
    // `allowedTemplates`, so `emitSiteDataFolderTemplate` emits a
    // per-LOCATION template and skips the legacy per-recipe one. The
    // root aggregate referenced the legacy id anyway — a refKey no
    // CreateItem defines, written to the tenant as a broken GUID.
    const avatar: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "avatar-block@1",
      name: "AvatarBlock",
      displayName: "Avatar Block",
      section: { handle: "ui-section@1" },
      datasource: {
        templates: [{ handle: "author@1" }],
        autoCreate: false,
        openPropertiesAfterAdd: false,
        locations: [
          { scope: "site", subfolder: "Authors", allowedTemplates: [{ handle: "author@1" }] },
        ],
      },
    };
    const irs = compileRecipeSet([uiSection, avatar], CTX);
    const aggregate = irs.find((ir) => ir.recipeHandle === "__site-data-root__");
    expect(aggregate).toBeDefined();
    const insertOptions = aggregate!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    const refKeys = (insertOptions!.value as { refKeys: string[] }).refKeys;
    expect(refKeys).toContain(
      siteDataFolderTemplateIdForLocation(SITE, "avatar-block@1", "Authors")
    );
    expect(refKeys).not.toContain(siteDataFolderTemplateId(SITE, "avatar-block@1"));

    // Closed loop: every refKey the aggregate emits must be defined by
    // some CreateItem in the compiled set (or be the well-known Folder
    // template) — an undefined refKey aborts or corrupts the apply.
    const defined = new Set(
      irs.flatMap((ir) =>
        ir.operations.filter((op): op is CreateItemOp => op.op === "CreateItem").map((op) => op.id)
      )
    );
    for (const refKey of refKeys) {
      expect(defined.has(refKey) || refKey === SITECORE_TEMPLATES.FOLDER).toBe(true);
    }
  });
});

describe("compileRecipeSet — Enumerations Root aggregate", () => {
  const enumRecipe = (handle: string, name: string): Recipe => ({
    kind: "enumeration",
    schemaVersion: "1",
    handle,
    name,
    values: [{ name: "alpha" }, { name: "beta" }],
  });

  it("emits no Enumerations Root IR when there are no enumeration recipes", () => {
    const irs = compileRecipeSet([componentInSection("card@1", "Card"), uiSection], CONTEXT);
    expect(irs.find((ir) => ir.recipeHandle === "__enumerations-root__")).toBeUndefined();
  });

  it("emits the root item + SV + Insert Options aggregating every enumeration handle", () => {
    const irs = compileRecipeSet(
      [enumRecipe("tone@1", "Tone"), enumRecipe("size@1", "Size")],
      CONTEXT
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__enumerations-root__");
    expect(aggregate).toBeDefined();
    // root CreateItem + SV CreateItem + Insert Options SetField.
    expect(aggregate!.operations.map((op) => op.op)).toEqual([
      "CreateItem",
      "CreateItem",
      "SetField",
    ]);
    const insertOptions = aggregate!.operations.find(
      (op): op is SetFieldOp => op.op === "SetField"
    );
    // Folder template + one folder per enumeration handle.
    expect((insertOptions!.value as { refKeys: string[] }).refKeys).toHaveLength(3);
  });
});

describe("compileRecipeSet — Enumeration Templates aggregate", () => {
  const enumRecipe = (handle: string, name: string): Recipe => ({
    kind: "enumeration",
    schemaVersion: "1",
    handle,
    name,
    values: [{ name: "alpha" }, { name: "beta" }],
  });

  it("emits no Enumeration Templates IR when there are no enumeration recipes", () => {
    const irs = compileRecipeSet([componentInSection("card@1", "Card"), uiSection], CONTEXT);
    expect(irs.find((ir) => ir.recipeHandle === "__enumeration-templates__")).toBeUndefined();
  });

  it("owns the shared template trio + __Standard Values under the stable handle, exactly once", () => {
    const irs = compileRecipeSet(
      [enumRecipe("tone@1", "Tone"), enumRecipe("size@1", "Size")],
      CONTEXT
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__enumeration-templates__");
    expect(aggregate).toBeDefined();

    // The shared template trio + both `__Standard Values` blocks live in
    // the aggregate — NOT in any per-recipe enum IR.
    const svLabels = aggregate!.operations.filter((op) =>
      op.label?.startsWith("enumeration-template-standard-values:")
    );
    expect(svLabels).toHaveLength(2); // Enumerations Folder + Enumeration
    expect(aggregate!.operations.some((op) => op.label?.startsWith("enumeration-template:"))).toBe(
      true
    );

    // Every `__Standard Values` op appears exactly once across the WHOLE
    // set — the regression this fix prevents is two enum recipes each
    // emitting (and racing to own) the same shared SV.
    const allSvOps = irs.flatMap((ir) =>
      ir.operations.filter((op) => op.label?.startsWith("enumeration-template-standard-values:"))
    );
    expect(allSvOps).toHaveLength(2);

    // The per-recipe enum IRs carry ONLY their container + value items,
    // never the shared template scaffolding.
    for (const handle of ["tone@1", "size@1"]) {
      const perRecipe = irs.find((ir) => ir.recipeHandle === handle);
      expect(perRecipe).toBeDefined();
      expect(
        perRecipe!.operations.some(
          (op) =>
            op.label?.startsWith("enumeration-template:") ||
            op.label?.startsWith("enumeration-template-standard-values:")
        )
      ).toBe(false);
    }

    // FRONT ordering: the templates aggregate applies before any per-recipe
    // enum IR that references them via `templateOf`.
    const aggregateIndex = irs.findIndex((ir) => ir.recipeHandle === "__enumeration-templates__");
    const firstEnumIndex = irs.findIndex((ir) => ir.recipeHandle === "tone@1");
    expect(aggregateIndex).toBeLessThan(firstEnumIndex);
  });
});

describe("compileRecipeSet — Shared Folders aggregate", () => {
  const enumWithFolder = (handle: string, name: string, folder: string[]): Recipe =>
    ({
      kind: "enumeration",
      schemaVersion: "1",
      handle,
      name,
      location: { scope: "site", folder },
      values: [{ name: "alpha" }],
    }) as Recipe;

  it("emits no Shared Folders IR when nothing uses grouping/group folders", () => {
    const irs = compileRecipeSet(
      [
        {
          kind: "enumeration",
          schemaVersion: "1",
          handle: "flat@1",
          name: "Flat",
          values: [{ name: "a" }],
        } as Recipe,
      ],
      CONTEXT
    );
    expect(irs.find((ir) => ir.recipeHandle === "__shared-folders__")).toBeUndefined();
  });

  it("owns enum grouping folders once, deduping shared prefixes, and drops them from per-recipe IRs", () => {
    const irs = compileRecipeSet(
      [
        enumWithFolder("tone@1", "Tone", ["Theme", "Color"]),
        enumWithFolder("size@1", "Size", ["Theme", "Size"]),
      ],
      CONTEXT
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__shared-folders__");
    expect(aggregate).toBeDefined();

    // Grouping folders: Theme (shared prefix, once), Theme/Color, Theme/Size.
    const groupingLabels = aggregate!.operations
      .filter((op) => op.label?.startsWith("enumerations-grouping-folder:"))
      .map((op) => op.label);
    expect(groupingLabels).toEqual([
      "enumerations-grouping-folder:default:Theme",
      "enumerations-grouping-folder:default:Theme/Color",
      "enumerations-grouping-folder:default:Theme/Size",
    ]);

    // No per-recipe enum IR carries the grouping-folder ops anymore.
    for (const handle of ["tone@1", "size@1"]) {
      const perRecipe = irs.find((ir) => ir.recipeHandle === handle);
      expect(
        perRecipe!.operations.some((op) => op.label?.startsWith("enumerations-grouping-folder:"))
      ).toBe(false);
    }
  });

  it("orders __enumeration-templates__ before __shared-folders__ (grouping folders need the template)", () => {
    const irs = compileRecipeSet([enumWithFolder("tone@1", "Tone", ["Theme"])], CONTEXT);
    const templatesIndex = irs.findIndex((ir) => ir.recipeHandle === "__enumeration-templates__");
    const foldersIndex = irs.findIndex((ir) => ir.recipeHandle === "__shared-folders__");
    expect(templatesIndex).toBeGreaterThanOrEqual(0);
    expect(foldersIndex).toBeGreaterThanOrEqual(0);
    expect(templatesIndex).toBeLessThan(foldersIndex);
  });

  it("owns Content Models group folders (meta.tax.group) when contentModelsRoot is set", () => {
    const ctx: CompileContext = {
      ...CONTEXT,
      contentModelsRoot: "/sitecore/content/test-tenant/test-site/Data/Content Models",
    };
    const irs = compileRecipeSet(
      [
        {
          kind: "content-template",
          schemaVersion: "1",
          handle: "author@1",
          name: "Author",
          displayName: "Author",
          meta: { tax: { group: "People" } },
          fields: [{ name: "Name", shape: "text" }],
        } as Recipe,
      ],
      ctx
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__shared-folders__");
    expect(aggregate).toBeDefined();
    expect(
      aggregate!.operations.some((op) => op.label === "content-models-group-folder:default:People")
    ).toBe(true);
    // Dropped from the per-recipe content-template IR.
    const perRecipe = irs.find((ir) => ir.recipeHandle === "author@1");
    expect(
      perRecipe!.operations.some((op) => op.label?.startsWith("content-models-group-folder:"))
    ).toBe(false);
  });
});

describe("compileRecipeSet — Placeholder Settings aggregate", () => {
  const CTX_WITH_PH: CompileContext = {
    ...CONTEXT,
    placeholderSettingsRoot:
      "/sitecore/content/test-tenant/test-site/Presentation/Placeholder Settings",
  };

  const placeholderRecipe = (handle: string, key: string, folder?: string | string[]): Recipe => ({
    kind: "placeholder",
    schemaVersion: "1",
    handle,
    key,
    name: key.replace(/[^a-zA-Z0-9]/g, "") || "ph",
    displayName: key,
    ...(folder
      ? {
          folder: Array.isArray(folder) ? folder : folder.split("/").filter(Boolean),
        }
      : {}),
  });

  it("emits no Placeholder Settings IR when the set declares no placeholders", () => {
    const irs = compileRecipeSet([componentInSection("card@1", "Card"), uiSection], CTX_WITH_PH);
    expect(irs.find((ir) => ir.recipeHandle === "__placeholder-settings__")).toBeUndefined();
  });

  it("throws INPUT_INVALID when placeholders are declared but placeholderSettingsRoot is unset", () => {
    expect(() => compileRecipeSet([placeholderRecipe("hdr@1", "/header")], CONTEXT)).toThrow(
      /placeholderSettingsRoot/
    );
  });

  it("emits a CreateItem + Allowed Controls SetField per standalone placeholder recipe", () => {
    const irs = compileRecipeSet(
      [placeholderRecipe("hdr@1", "/header"), placeholderRecipe("ftr@1", "/footer")],
      CTX_WITH_PH
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__placeholder-settings__");
    expect(aggregate).toBeDefined();
    // Two placeholders × (CreateItem + SetField).
    const creates = aggregate!.operations.filter((op) => op.op === "CreateItem");
    const sets = aggregate!.operations.filter((op) => op.op === "SetField");
    expect(creates).toHaveLength(2);
    expect(sets).toHaveLength(2);
  });

  it("materialises grouping folders for a placeholder declared with a multi-segment folder", () => {
    const irs = compileRecipeSet(
      [placeholderRecipe("hdr@1", "/header", "Partial Design/Header")],
      CTX_WITH_PH
    );
    const aggregate = irs.find((ir) => ir.recipeHandle === "__placeholder-settings__")!;
    const folderCreates = aggregate.operations.filter(
      (op): op is CreateItemOp =>
        op.op === "CreateItem" && op.label.startsWith("placeholder-settings-folder:")
    );
    // One CreateOnly folder per path segment: "Partial Design", "Header".
    expect(folderCreates.map((op) => op.name)).toEqual(["Partial Design", "Header"]);
    for (const op of folderCreates) {
      expect(op.policy).toBe("CreateOnly");
    }
  });

  it("unions a component's placedIn into the placeholder Allowed Controls whitelist", () => {
    const componentPlacedIn: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "hero@1",
      name: "Hero",
      displayName: "Hero",
      fields: [{ name: "Title", shape: "text" }],
      placedIn: ["/header"],
    };
    const irs = compileRecipeSet([placeholderRecipe("hdr@1", "/header"), componentPlacedIn], {
      ...CTX_WITH_PH,
      headlessVariantsRoot: CONTEXT.headlessVariantsRoot,
    });
    const aggregate = irs.find((ir) => ir.recipeHandle === "__placeholder-settings__")!;
    const allowControls = aggregate.operations.find(
      (op): op is SetFieldOp =>
        op.op === "SetField" && op.label.startsWith("placeholder-allowed-controls:")
    );
    // hero@1 named /header in placedIn → it joins the whitelist.
    expect((allowControls!.value as { refKeys: string[] }).refKeys).toHaveLength(1);
  });

  it("collects an inline component placeholder slot into the aggregate", () => {
    const componentWithInlineSlot: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "grid@1",
      name: "Grid",
      displayName: "Grid",
      fields: [{ name: "Title", shape: "text" }],
      placeholders: [{ key: "grid-content", displayName: "Grid Content" }],
    };
    const irs = compileRecipeSet([componentWithInlineSlot], {
      ...CTX_WITH_PH,
      headlessVariantsRoot: CONTEXT.headlessVariantsRoot,
    });
    const aggregate = irs.find((ir) => ir.recipeHandle === "__placeholder-settings__")!;
    const create = aggregate.operations.find(
      (op): op is CreateItemOp =>
        op.op === "CreateItem" && op.label.startsWith("placeholder-settings:")
    );
    expect(create).toBeDefined();
    expect(create!.label).toContain("grid-content");
  });
});

describe("compileComponentTemplateRecipe — layout-only (no fields, no datasource)", () => {
  // Mirrors the registry's `container@1` / `column-splitter@1` /
  // `row-splitter@1` recipes: only params + placeholders, no fields,
  // no datasource block. Pure-layout renderings in stock SXA are
  // dropped without a "create or pick a datasource" prompt — and
  // Pages gates that prompt on the `Datasource Template` shared
  // field being non-empty. The compiler must NOT emit a value for
  // that field when the recipe describes no datasource surface.
  const LAYOUT_HANDLE = "container@1";
  const layoutRecipe: Recipe = {
    kind: "component-template",
    schemaVersion: "1",
    handle: LAYOUT_HANDLE,
    name: "container",
    displayName: "Container",
    params: [
      {
        name: "BackgroundImage",
        shape: "image",
        sitecore: { type: "image", sortOrder: 100 },
      },
    ],
    dynamicPlaceholders: true,
    placeholders: [{ key: "container-{*}" }],
  };

  const ir = compileComponentTemplateRecipe(layoutRecipe, CONTEXT);

  it("rendering item omits the Datasource Template field entirely (so Pages doesn't prompt for a content item)", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, LAYOUT_HANDLE)
    );
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)).toBeUndefined();
  });

  it("rendering still carries componentName + Parameters Template (params are unaffected)", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, LAYOUT_HANDLE)
    );
    expect(findField(op.fields, RENDERING_FIELDS.COMPONENT_NAME)?.value).toEqual({
      kind: "string",
      value: "container",
    });
    expect(findField(op.fields, RENDERING_FIELDS.PARAMETERS_TEMPLATE)?.value).toEqual({
      kind: "ref-recipe",
      refKey: designParametersTemplateId(SITE, LAYOUT_HANDLE),
    });
  });

  it("still emits Datasource Template when the recipe declares inline fields (existing behavior)", () => {
    const withFields: Recipe = {
      ...layoutRecipe,
      handle: "with-fields@1",
      name: "with-fields",
      displayName: "With Fields",
      fields: [
        {
          name: "Title",
          shape: "text",
          sitecore: { type: "single-line-text" },
        },
      ],
    };
    const ir2 = compileComponentTemplateRecipe(withFields, CONTEXT);
    const op = onlyOp(
      ir2.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, "with-fields@1")
    );
    const tpl = onlyOp(
      ir2.operations,
      "CreateItem",
      (o) => o.id === templateId(SITE, "with-fields@1")
    );
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)?.value).toEqual({
      kind: "string",
      value: tpl.path,
    });
  });

  it("still emits Datasource Template when the recipe declares an explicit datasource.template (compatible-data-source pattern)", () => {
    const withExplicitDatasource: Recipe = {
      ...layoutRecipe,
      handle: "explicit-ds@1",
      name: "explicit-ds",
      displayName: "Explicit Datasource",
      datasource: { template: { handle: "shared-author@1" } },
    };
    const ir3 = compileComponentTemplateRecipe(withExplicitDatasource, CONTEXT);
    const op = onlyOp(
      ir3.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, "explicit-ds@1")
    );
    // The referenced content template isn't in the compiled set, so its
    // path is unknown: fall back to its GUID.
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)?.value).toEqual({
      kind: "ref-recipe",
      refKey: templateId(SITE, "shared-author@1"),
    });
  });

  it("writes the content template's path when the explicit datasource.template is in the compiled set", () => {
    const withExplicitDatasource: Recipe = {
      ...layoutRecipe,
      // The set compile needs a placeholderSettingsRoot for placeholders;
      // this test is only about the Datasource Template field.
      placeholders: undefined,
      handle: "explicit-ds@1",
      name: "explicit-ds",
      displayName: "Explicit Datasource",
      datasource: { template: { handle: "shared-author@1" } },
    };
    const author: Recipe = {
      schemaVersion: "1",
      kind: "content-template",
      handle: "shared-author@1",
      name: "Author",
      displayName: "Author",
      meta: { tax: { group: "People" } },
      fields: [{ name: "Name", shape: "text", sitecore: { type: "single-line-text" } }],
    } as Recipe;
    const ctx: CompileContext = {
      ...CONTEXT,
      contentModelsRoot: "/sitecore/templates/Project/test-site/Content Models",
    };
    const irs = compileRecipeSet([author, withExplicitDatasource], ctx);
    const ops = irs.flatMap((i) => i.operations);
    const rendering = onlyOp(ops, "CreateItem", (o) => o.id === renderingId(SITE, "explicit-ds@1"));
    const tpl = onlyOp(ops, "CreateItem", (o) => o.id === templateId(SITE, "shared-author@1"));
    expect(tpl.path).toBe("/sitecore/templates/Project/test-site/Content Models/People/Author");
    expect(findField(rendering.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)?.value).toEqual({
      kind: "string",
      value: tpl.path,
    });
  });

  it("emits a ref-recipe-list when datasource.templates lists multiple compatible templates", () => {
    const multiTemplate: Recipe = {
      ...layoutRecipe,
      handle: "multi-ds@1",
      name: "multi-ds",
      displayName: "Multi Datasource",
      datasource: {
        templates: [{ handle: "author@1" }, { handle: "avatar@1" }],
      },
    };
    const ir = compileComponentTemplateRecipe(multiTemplate, CONTEXT);
    const op = onlyOp(ir.operations, "CreateItem", (o) => o.id === renderingId(SITE, "multi-ds@1"));
    expect(findField(op.fields, RENDERING_FIELDS.DATASOURCE_TEMPLATE)?.value).toEqual({
      kind: "ref-recipe-list",
      refKeys: [templateId(SITE, "author@1"), templateId(SITE, "avatar@1")],
    });
  });

  // Both halves of dynamicPlaceholders: true — without the base
  // template, Pages chrome has no DynamicPlaceholderID field to write
  // per-placement IDs to, and nested children ship out under the
  // wrong slot key. Regression coverage to keep both writes wired.
  it("params template inherits _IDynamicPlaceholder when dynamicPlaceholders: true", () => {
    const op = onlyOp(
      ir.operations,
      "SetBaseTemplates",
      (o) => o.itemRefKey === designParametersTemplateId(SITE, LAYOUT_HANDLE)
    );
    expect(op.baseTemplates).toEqual([
      ...SXA_HEADLESS_PARAMS_BASE_TEMPLATES,
      IDYNAMIC_PLACEHOLDER_TEMPLATE_ID,
    ]);
  });

  it("rendering item carries IsRenderingsWithDynamicPlaceholders=true + UsePlaceholderDatasourceContext=true in OtherProperties", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, LAYOUT_HANDLE)
    );
    const otherProps = findField(op.fields, RENDERING_FIELDS.OTHER_PROPERTIES);
    // UsePlaceholderDatasourceContext rides with the dynamic-placeholder
    // chain — without it children in the rendering's slots can lose
    // their relative-datasource binding when the layout service
    // serialises the placeholder map. Both halves match the SXA / XM
    // Cloud starter Container rendering.
    expect(otherProps?.value).toEqual({
      kind: "url-string-map",
      entries: {
        IsRenderingsWithDynamicPlaceholders: "true",
        UsePlaceholderDatasourceContext: "true",
      },
    });
  });

  // Pure-layout renderings (no fields, no insertOptions, no datasource)
  // skip the data-template emission entirely. Matches the XM Cloud
  // starter Container, which has only a Rendering item + Parameters
  // Template — no data template in the templates tree.
  it("does not emit a data template when the recipe declares no fields and no insertOptions", () => {
    const dataTemplateOp = ir.operations.find(
      (o) => o.op === "CreateItem" && o.id === templateId(SITE, LAYOUT_HANDLE)
    );
    expect(dataTemplateOp).toBeUndefined();
  });

  it("still emits a data template when the recipe declares insertOptions but no inline fields (child-items pattern)", () => {
    const withChildren: Recipe = {
      ...layoutRecipe,
      handle: "with-children@1",
      name: "with-children",
      displayName: "With Children",
      insertOptions: ["accordion-item@1"],
    };
    const irKids = compileComponentTemplateRecipe(withChildren, CONTEXT);
    const dataTemplateOp = irKids.operations.find(
      (o) => o.op === "CreateItem" && o.id === templateId(SITE, "with-children@1")
    );
    expect(dataTemplateOp).toBeDefined();
  });

  // The Placeholders (plural) Treelist field on the SXA Headless
  // rendering chain is what the layout service reads to enumerate slots
  // on a rendering. The value is a list of refs to the matching
  // Placeholder Settings items — NOT a free-form string of keys. Each
  // referenced settings item carries the slot's `Placeholder Key`
  // (e.g. `container-{*}`) that the runtime substitutes. Without this
  // field the layout service ships no `placeholders` array and the
  // headless SDK warns `Placeholder '<slot>-1' was not found in the
  // current rendering data`.
  it("rendering item references the Placeholder Settings items in the Placeholders Treelist", () => {
    const op = onlyOp(
      ir.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, LAYOUT_HANDLE)
    );
    expect(findField(op.fields, RENDERING_FIELDS.PLACEHOLDERS)?.value).toEqual({
      kind: "ref-recipe-list",
      refKeys: [placeholderSettingsId(SITE, "container-{*}")],
    });
  });

  it("joins multiple placeholder refs in declaration order in the Placeholders Treelist", () => {
    const multiSlot: Recipe = {
      ...layoutRecipe,
      handle: "multi-slot@1",
      name: "multi-slot",
      displayName: "Multi Slot",
      placeholders: [
        { key: "header-start-{*}" },
        { key: "header-nav-{*}" },
        { key: "header-end-{*}" },
      ],
    };
    const irMulti = compileComponentTemplateRecipe(multiSlot, CONTEXT);
    const op = onlyOp(
      irMulti.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, "multi-slot@1")
    );
    expect(findField(op.fields, RENDERING_FIELDS.PLACEHOLDERS)?.value).toEqual({
      kind: "ref-recipe-list",
      refKeys: [
        placeholderSettingsId(SITE, "header-start-{*}"),
        placeholderSettingsId(SITE, "header-nav-{*}"),
        placeholderSettingsId(SITE, "header-end-{*}"),
      ],
    });
  });

  it("omits the Placeholders field when the recipe declares no placeholders", () => {
    const noPlaceholders: Recipe = {
      ...layoutRecipe,
      handle: "no-placeholders@1",
      name: "no-placeholders",
      displayName: "No Placeholders",
      dynamicPlaceholders: false,
      placeholders: undefined,
    };
    const irNone = compileComponentTemplateRecipe(noPlaceholders, CONTEXT);
    const op = onlyOp(
      irNone.operations,
      "CreateItem",
      (o) => o.id === renderingId(SITE, "no-placeholders@1")
    );
    expect(findField(op.fields, RENDERING_FIELDS.PLACEHOLDERS)).toBeUndefined();
  });

  it("params template does NOT inherit _IDynamicPlaceholder when dynamicPlaceholders is false/absent", () => {
    const noDynamic: Recipe = {
      ...layoutRecipe,
      handle: "no-dynamic@1",
      name: "no-dynamic",
      displayName: "No Dynamic",
      dynamicPlaceholders: false,
    };
    const irNoDynamic = compileComponentTemplateRecipe(noDynamic, CONTEXT);
    const op = onlyOp(
      irNoDynamic.operations,
      "SetBaseTemplates",
      (o) => o.itemRefKey === designParametersTemplateId(SITE, "no-dynamic@1")
    );
    expect(op.baseTemplates).toEqual([...SXA_HEADLESS_PARAMS_BASE_TEMPLATES]);
    expect(op.baseTemplates).not.toContain(IDYNAMIC_PLACEHOLDER_TEMPLATE_ID);
  });

  // External params-template references are owned by a separate
  // DesignParametersTemplateRecipe deployment. Adding `_IDynamicPlaceholder`
  // to that shared template's base list would silently affect every
  // other consumer, so the compiler rejects the combination. Authors
  // who need both must inline `params:` (the IDynamicPlaceholder base
  // chains onto the synthesised per-recipe template).
  it("rejects dynamicPlaceholders + external parameters with INPUT_INVALID", () => {
    const externalRef: Recipe = {
      ...layoutRecipe,
      handle: "ext-ref@1",
      name: "ext-ref",
      displayName: "External Ref",
      params: [],
      parameters: { handle: "shared-params@1" },
    };
    expect(() => compileComponentTemplateRecipe(externalRef, CONTEXT)).toThrow(
      /combines an external 'parameters' template with 'dynamicPlaceholders/i
    );
  });
});

describe("compileRecipe — front-door dispatcher remaining kinds", () => {
  it("dispatches an enumeration recipe", () => {
    const ir = compileRecipe(
      {
        kind: "enumeration",
        schemaVersion: "1",
        handle: "tone@1",
        name: "Tone",
        values: [{ name: "calm" }, { name: "bold" }],
      },
      CONTEXT
    );
    expect(ir.recipeHandle).toBe("tone@1");
  });

  it("dispatches a workflow recipe", () => {
    const ir = compileRecipe(
      {
        kind: "workflow",
        schemaVersion: "1",
        handle: "editorial@1",
        name: "Editorial",
        displayName: "Editorial Workflow",
        initialState: "draft",
        states: [
          { key: "draft", name: "Draft", displayName: "Draft", final: false },
          { key: "published", name: "Published", displayName: "Published", final: true },
        ],
      },
      CONTEXT
    );
    expect(ir.recipeHandle).toBe("editorial@1");
  });
});

describe("compileRecipeSet — intra-rank topological ordering", () => {
  // Regression for "ref-source-fields … not yet in captured map":
  // a component-template referencing a content-template by handle
  // (via `field.sitecore.source.types`) used to fail at push time
  // when the dependent recipe came first in file-glob order. Both
  // kinds sit at rank 0; stable sort alone wasn't enough.
  it("orders dependent recipes AFTER the templates they reference, even within a single rank", () => {
    const accordionBlock: Recipe = {
      kind: "component-template",
      schemaVersion: "1",
      handle: "accordion-block@1",
      name: "AccordionBlock",
      displayName: "Accordion Block",
      fields: [
        {
          name: "Items",
          shape: "reference",
          multiple: true,
          sitecore: {
            type: "treelist",
            source: { kind: "filter", types: ["faq-content@1"] },
          },
        },
      ],
    };
    const faqContent: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "faq-content@1",
      name: "FaqContent",
      displayName: "FAQ",
      fields: [{ name: "Question", shape: "text" }],
    };
    // Input order matches the failing file-glob case
    // (accordion-block.recipe.ts < faq-content.recipe.ts lexically).
    const irs = compileRecipeSet([accordionBlock, faqContent], CONTEXT);
    const recipeIrs = irs.filter(
      (ir) => ir.recipeHandle === "accordion-block@1" || ir.recipeHandle === "faq-content@1"
    );
    const accordionIdx = recipeIrs.findIndex((ir) => ir.recipeHandle === "accordion-block@1");
    const faqIdx = recipeIrs.findIndex((ir) => ir.recipeHandle === "faq-content@1");
    expect(faqIdx).toBeGreaterThanOrEqual(0);
    expect(accordionIdx).toBeGreaterThan(faqIdx);
  });

  it("preserves input order among recipes that don't reference each other", () => {
    const a: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "a@1",
      name: "A",
      displayName: "A",
      fields: [{ name: "Title", shape: "text" }],
    };
    const b: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "b@1",
      name: "B",
      displayName: "B",
      fields: [{ name: "Title", shape: "text" }],
    };
    const c: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "c@1",
      name: "C",
      displayName: "C",
      fields: [{ name: "Title", shape: "text" }],
    };
    const irs = compileRecipeSet([a, b, c], CONTEXT);
    const order = irs.map((ir) => ir.recipeHandle).filter((h) => ["a@1", "b@1", "c@1"].includes(h));
    expect(order).toEqual(["a@1", "b@1", "c@1"]);
  });

  it("orders by `insertOptions` references too", () => {
    const child: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "child@1",
      name: "Child",
      displayName: "Child",
      fields: [{ name: "Title", shape: "text" }],
    };
    const parent: Recipe = {
      kind: "content-template",
      schemaVersion: "1",
      handle: "parent@1",
      name: "Parent",
      displayName: "Parent",
      fields: [{ name: "Title", shape: "text" }],
      insertOptions: ["child@1"],
    };
    const irs = compileRecipeSet([parent, child], CONTEXT);
    const order = irs
      .map((ir) => ir.recipeHandle)
      .filter((h) => ["parent@1", "child@1"].includes(h));
    expect(order).toEqual(["child@1", "parent@1"]);
  });
});
