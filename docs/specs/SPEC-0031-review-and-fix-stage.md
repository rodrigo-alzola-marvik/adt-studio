---
id: SPEC-0031
title: Review and Fix stage — book template, audit, fix and verify inside Studio
status: draft # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@rodrigo-alzola-marvik"
approvers: []
issues: []
prs: []
adr: ""
created: 2026-12-10
updated: 2026-12-10
---

## Problem (with evidence)

Today an exported ADT is audited and fixed **outside Studio**. The book is exported, an agent follows a written review-and-fix plan on the bundle, and the bundle is re-imported. *Shoqëria dhe mjedisi 5B* (198 screens, Albanian) went through that process twice, and each pass showed what Studio's output gets wrong and what the round trip loses.

| Problem in the export | Where it comes from |
|---|---|
| Each screen has its own design. One activity screen mixes an amber title box, a blue number circle and a grey table | `web-rendering` styles each section freely (`packages/pipeline/src/web-rendering.ts`, `render-llm.ts`) |
| 176 answer fields on questions the printed book asks for oral discussion, and one invented prompt | The renderer adds a field to every question |
| Contents page numbers not in a column, icons missing from the icon legend, page colours and bands lost, a cover with a large empty area | Likeness to the print is checked per page by `visual-review`, not per part, and its verdict is never stored (it exists only in `llm_log`) |
| Pictures covering an activity, and overlapping photos | No overlap check on the rendered screen |
| The reader's `fonts.css` forces a serif font on every element, so fonts had to be set inline | Runtime stylesheet, unlayered |

The round trip itself has three costs:
- The template is lost, because `template.json` lives outside the bundle.
- Every style ends up inline, because the editing contract allows no new CSS (`assets/AGENTS.md.liquid`).
- The fixes are invisible to the pipeline: no versions, no staleness, no transparency.

Validation in Studio today is not a pipeline stage. It is the `validation` sidebar slug (`apps/studio/src/components/pipeline/stage-config.ts`), whose view runs `POST /books/:label/package-adt` (`apps/api/src/routes/package.ts`). That route packages the book and stores the axe-core results in the `accessibility-assessment` node, and the view also shows the reviewer checklist (`reviewer-page-validation` nodes). Validation **reports**. Nothing in Studio audits the activities by operating them, checks consistency across the book, or fixes what is found.

## Goals

- **G1.** A pipeline stage, **Review and Fix**, after `package` (Validation). It audits the whole book and fixes what it finds, without leaving Studio and without human pauses.
- **G2.** A per-book **template** derived from the book's own PDF: screen types, components, measured colours, type roles, field style and interface wording. It is stored as a versioned node and is **coherent with styleguide generation**: the styleguide is generated from it, and a check keeps the two consistent.
- **G3.** An **audit** that covers the manual plan's checks:
  - B1 structure
  - B2 accessibility and layout
  - B3 screen against PDF
  - B4 activities operated by keyboard
  - B5 whole book
  - B6 triage of the Validation observations
  - B7 template conformance
  - answer fields

  It writes a **findings register** node.
- **G4.** A **fix** step that works through the register. Every change is gated by a content check and a fidelity check, saved as a new entity version, and never applied to protected (manual or unknown-authorship) work.
- **G5.** A **verify** step that re-audits and writes a **report** node, listing what changed, what was not fixed and why, and which texts need Speech regenerated.
- **G6.** Every LLM call (including agent turns) is cached and visible in Debug → LLM logs, and every screenshot it saw is stored.

## Non-goals

- Changing how `web-rendering` renders. Model screens (T6) are produced in the fix step, not in the renderer. Rendering with the template is a follow-up spec.
- Human checkpoints inside the stage. The human reviews the report at the end and can roll back any version.
- Editing the reader runtime (`apps/adt-runtime`). Runtime faults are reported, not fixed or filed automatically.
- Generating audio or word timestamps. The report lists the text ids that need them.
- Moving `POST /books/:label/generate-styleguide` into the pipeline. The on-demand route, and bundled and uploaded guides, keep working.
- Making the claude-agent or codex providers tool-capable.

## Proposed design

### Placement

- **Option A (chosen):** a new stage in `PIPELINE`, `{ name: "review-fix", dependsOn: ["package"] }`, with four steps:
  `book-template` → `book-audit` → `book-fix` → `book-verify`.
  It gets a real runner in `STAGE_RUNNERS` and an executor in `pipeline-dag.ts`. In the sidebar it sits after `validation`.
- **Option B:** extend the Validation view. Rejected, because Validation is not a stage, cannot be resumed or cancelled through the stage runner, and has no step status.

The stage packages the book into its own work area, `<book>/.review-work/bundle`. This needs a new output-directory option on `packageAdtWeb`. The published `<book>/adt` is never touched, and everything stays inside the book directory (Principle 1).

### Inputs gathered for the agent

A `ReviewContext` is built by the API service and passed into the pure pipeline functions. It contains:

| Input | Source |
|---|---|
| Page images and page text | page storage, the same source as the styleguide route |
| Fonts and type scale | `font-profile`, `type-scale`, `readTypography` |
| Book structure | `book-outline`, `page-sectioning` (section types, colours, bboxes, authorship), `toc` |
| Rendered sections and answer keys | `web-rendering` (`sections[].html`, `activityAnswers`) |
| Palette | `resolveQuizPalette` |
| Configured styleguide | `loadStyleguideContent` |
| Validation observations | `accessibility-assessment`, `reviewer-page-validation`, `visual-review` rows in `llm_log`, step warnings |
| Reader contract | `adt-round-trip/` (`inspectImportedHtmlContract`, `inspectImportedActivity`, `buildAdtRoundTripManifest`), the `AGENTS.md.liquid` checklist, the `activity_*` prompts |
| Text catalogue and packaged bundle | `.review-work/bundle` |

### Step `book-template` (plan Phase T)

- **Measured part.** A deterministic step measures the colour of each role and page part from the page-image pixels inside the `page-sectioning` bboxes. Where contrast fails it changes the shade and never the hue (4.5:1 for text, 3:1 for large text and borders). Colours are measured, not guessed by a model.
- **LLM part.** One `generateObject` call with page images (prompt `book_template`) produces:
  - the screen types, with every section assigned to one (T1);
  - the components (T2);
  - the ordered parts of each type (T4);
  - one interface string per concept (T5).

  Its `validate()` rejects any rule that removes a colour, band, icon or picture the PDF shows, or that moves content between screens. The template describes the book; it is not a new design.
- **Output.** A `BookTemplate` zod schema in `packages/types/src/book-template.ts`, modelled on the manual pass's `template.json`, stored in node `book-template`, item `book`.
- **Styleguide coherence.**
  - `generateStyleguide` gains an optional `template` input, and the prompt receives the measured tokens.
  - A validator rejects (and the call retries) any styleguide whose palette, fonts or components are not in the template.
  - The result is written as `<label>-template.md` plus its preview, which serves as the book's specimen page.
  - The template node is the source of truth.
  - If the book already uses a bundled or uploaded guide, its components are only suggestions: the measured colours win, and the conflict goes into the report.
- **Theme CSS.** `buildTemplateCss(template)` follows the pattern of `buildTypographyCss`. It emits CSS variables and semantic classes (`.adt-band-*`, `.adt-note`, `.adt-field`, `.adt-toc-row`) inside `@layer components`, together with the font override that `fonts.css` currently forces on pages. `buildTailwindCss` appends it at packaging. Fixes use these classes, not inline hex values.

### Step `book-audit` (plan Phase B)

- **Output.** Node `review-findings`, item `book`, holding `ReviewFinding[]`. Each finding has:
  `{ id, sectionId, pageId, pdfPage, category, severity: blocker|major|minor, check, evidence { screenshotHash?, selector?, measured? }, proposedFix, source: own|accessibility|reviewer|visual-review }`.
- **Checks run by script:**

  | Check | How |
  |---|---|
  | B1 structure | round-trip inspectors plus the hand-back checklist |
  | B2 accessibility and layout | `runAccessibilityAssessment` and its browser variant, plus new measurements: overflow, overlap, invisible text, touch targets under 44 px, headings |
  | B4 activities | keyboard operation with one wrong and one right answer, taken from `activityAnswers` |
  | B7 template conformance | computed styles compared with `book-template` |
  | Answer fields | a field is allowed only where the PDF leaves writing space or the instruction asks for writing |

  B2, B4 and B7 run at 390 and 1280 px. They need a new `evaluate(html, viewport, script)` capability on `ScreenshotRenderer`, in both Playwright and the Electron offscreen window.
- **Checks that use a model:**
  - B3: one vision call per section, with the PDF page and both widths, prompt `review_screen_audit`.
  - B5: batched calls for consistency per screen type.
  - B6: triage of the Validation observations against the current state, with one of four decisions: fix, already resolved, not acted on, cannot fix.

### Step `book-fix` (plan Phase C), with hybrid orchestration

- **Option A (chosen): a deterministic orchestrator plus an agent per finding group.** The orchestrator:
  1. groups findings by cause (template, or a repeated pattern), so each cause is fixed once for every section that has it;
  2. orders them blocker, then major, then minor;
  3. for each screen type, fixes one **model section** first (T6) and approves it automatically if it passes B1, B2, B4, B7, the content check and a vision look at both widths;
  4. then fixes the rest of that type, against the model.

  Each group runs `runAgentLoop` (`packages/llm/src/agent-loop.ts`), which is already cached and logged and already supports tools on openai, anthropic and google. Each finding gets at most 3 attempts; after that the last good version is kept and the finding is marked *could not fix*.
- **Option B: one long agent with every tool.** Rejected: it is less predictable, costs more, and `AgentMessage` carries text only.
- **Option C: no agent, only per-section `generateObject` calls.** Rejected, because fixes caused by a repeated pattern need several reads and writes across sections.

**Agent tools** (`packages/agents/src/tools/review-fix-tools.ts`):

| Kind | Tools |
|---|---|
| Read | `getFindings`, `getSection`, `getSectioning`, `getPdfPageText`, `getTemplate`, `getStyleguide`, `getModelSection`, `getTextCatalog`, `getActivityContract` |
| Perceive | `lookAtScreen`: runs a vision `generateObject` on the PDF page plus screenshots and returns its verdict as text, which works around text-only agent messages. `measureScreen`: returns the B2/B7 metrics as JSON |
| Act | `proposeSectionHtml`; `editSection` (the core of `aiEditSection` with `html_edit` and `html_edit_verify`); `changeActivityType` (a new `page-sectioning` version, then a re-render through the type's prompt); `addTemplatePart` |
| Control | `markFixed`, `markNotFixed`, `flagForHuman` |

**Gates.** Every proposed change is checked against the state before and after it:
- `validateSectionHtml`, `typographyPreservationErrors` and `validateActivityStructureChecks`;
- **content check:** visible text, existing `data-id`s, block order, counts of questions, fields, options and pictures, and answer keys. Template parts added with new ids are the only exception;
- **fidelity check:** background and band hues kept, relative picture sizes kept, no new overlap, aligned columns still aligned.

A change that fails any gate is discarded, and the agent receives the error.

**Persistence.**
- An accepted section is saved as a new `web-rendering` version (plus a new `page-sectioning` version if its type changed). The save is guarded by base version, the same way as `saveStoryboardNode`.
- A protected section (`isProtectedContent` in `manual-edits.ts`) is never changed. It is reported under *for human check*.

### Step `book-verify` (plan Phase D)

1. Re-package the book and run the full audit again.
2. Compare the result with the baseline versions recorded when the stage started.
3. Write node `review-report` with:
   - a summary;
   - the template;
   - *for human check*: mechanic or answer-key changes, edited pictures, moved content, protected sections;
   - the changes per section, with version ids before and after;
   - what was not fixed, with the reason;
   - the observations not acted on;
   - the text ids that need Speech;
   - runtime faults;
   - what was not verified.

### Decisions for reviewers to ratify

- **D1.** The stage sits after `package` and uses its own packaged work area.
- **D2.** The stage has no human pauses.
- **D3.** The template node is the source of truth, and the styleguide is derived from it.
- **D4.** The theme is emitted as CSS in `@layer components`, independent of the Tailwind mode.
- **D5.** Orchestration is hybrid, and vision is reached through a tool.
- **D6.** Presentation-only fixes, which the content check guarantees leave text unchanged, **do not** clear quizzes, glossary or TOC. New template-part text ids go to the text catalog, and Speech becomes `updateNeeded` through `output-freshness.ts`. (See Impact map: this changes today's cascade.)
- **D7.** `changeActivityType` is allowed, and it is always listed under *for human check*.

## Impact map

- **Types.**
  - `packages/types/src/pipeline.ts`: new `StageName` and `StepName`s.
  - `pipeline-effects.ts`: `STAGE_OUTPUT_NODES`, `STAGE_DIRECT_DEPENDENTS`, `NODE_CACHE_RESOURCES`.
  - `config.ts`: a `review_fix` block with model, reasoning effort, agent steps, attempts, widths and the enabled checks.
  - `task-models.ts`.
  - New `book-template.ts` and `review-fix.ts`.
- **Pipeline.**
  - New `packages/pipeline/src/review-fix/*`: template measurement, checks, gates, orchestrator.
  - Changes to `styleguide-generation.ts`, `tailwind.ts`, `screenshot.ts`, `packaging/web.ts` (output-directory option), `pipeline-dag.ts`.
- **Agents and LLM.** New `packages/agents/src/tools/review-fix-tools.ts`. `agent-loop.ts` is reused unchanged.
- **API.**
  - `apps/api/src/services/stage-runner.ts`.
  - New `services/review-fix/*`.
  - `page-edit-service.ts`: extract the core of `aiEditSection` so the fix step can reuse it.
  - Routes to read the template, findings and report.
- **Desktop.** `apps/desktop/src/main/services/screenshot.ts`: `evaluate` over IPC.
- **Studio.** `stage-config.ts`, `pipeline-i18n.ts`, `StageSidebar.tsx`, `StepViewRouter.tsx`, a new `stages/ReviewFixView.tsx` (tabs: Template, Findings, Changes, Report), and the `.po` files for 5 locales.
- **Prompts.** New `book_template`, `review_screen_audit`, `review_triage`, `review_fix_agent`, plus template input to `styleguide_generation`.
- **Invariants touched.**
  - Entity versioning: every fix is a new version.
  - Stable IDs: the content check keeps every existing `data-id`.
  - Staleness: D6, and a stage input signature that follows the `source-generation-state.ts` pattern.
  - Manual-edit preservation: SPEC-0002.
  - Layer rules: Studio imports only `@adt/types` constants.
  - Prompt contracts: four new prompts and one changed.
  - The DAG diagram in `docs/ARCHITECTURE.md` must be updated.
- **Data.** Three new nodes (`book-template`, `review-findings`, `review-report`) and no schema migration, because node data is JSON in `node_data`.
- **Concurrent work this collides with.**
  - **SPEC-0009** (#885, validation fix-routing, in review). It routes Validation findings to a repair surface for the human. This spec fixes them automatically. B6 should reuse SPEC-0009's routing targets, and the two specs must agree on who owns a finding's status.
  - **SPEC-0004** (style guide, Styles panel, token-enforced rendering, draft). D3 and D4 overlap with token enforcement, so the two must converge on one token model.
  - **SPEC-0029** (#1308, import/export fidelity suite). The content and fidelity checks should share helpers with it.
  - **SPEC-0001** and **SPEC-0002**: freshness and manual-edit protection, which this spec depends on.

## Acceptance criteria

- [ ] AC-1: `PIPELINE` has a `review-fix` stage depending on `package`, with steps `book-template`, `book-audit`, `book-fix` and `book-verify` in that order. `dag.test.ts` covers every `StepName`.
- [ ] AC-2: Running the stage never writes to `<book>/adt`. All working files live under `<book>/.review-work/`.
- [ ] AC-3: `book-template` stores a `BookTemplate` that validates against its zod schema. Every section of the book is assigned to exactly one screen type.
- [ ] AC-4: Template colours come from pixel measurement. A synthetic page with a known band colour yields that colour, within tolerance. A contrast-failing pair is adjusted in lightness only, and its hue is unchanged.
- [ ] AC-5: The styleguide generated with a template uses only the template's colours, fonts and components. A styleguide that adds a colour is rejected and retried.
- [ ] AC-6: `buildTemplateCss` emits the template's tokens inside `@layer components`, and packaging appends them to `tailwind_output.css`.
- [ ] AC-7: `book-audit` writes a `review-findings` node. Each finding has a severity, a check id, evidence and a source.
- [ ] AC-8: The field check reports an answer field on a question that has no writing space in the PDF and no written instruction.
- [ ] AC-9: B4 operates every activity by keyboard. A correct answer that is rejected, or a wrong answer that is accepted, becomes a blocker finding.
- [ ] AC-10: B6 gives every `accessibility-assessment` violation and `reviewer-page-validation` failure one of four decisions: fix, already resolved, not acted on, cannot fix.
- [ ] AC-11: The content check fails a change that alters visible text, drops or moves an existing `data-id`, reorders blocks, or changes counts or answer keys. Template parts with new ids pass.
- [ ] AC-12: The fidelity check fails a change that changes a band's hue, introduces an overlap, or breaks an aligned column.
- [ ] AC-13: An accepted fix creates a new `web-rendering` version, and the previous version is still selectable. A change that fails any gate is not saved.
- [ ] AC-14: A section whose `page-sectioning` is `manual` or has unknown authorship is never changed by `book-fix`. It appears under *for human check*.
- [ ] AC-15: For each screen type, the model section is fixed and approved before any other section of that type is changed.
- [ ] AC-16: After 3 failed attempts on a finding, the section keeps its last good version and the finding is marked *could not fix*, with the attempts recorded.
- [ ] AC-17: `book-verify` writes a `review-report` with every section listed in the plan. Every change between the baseline and final versions is explained by a finding.
- [ ] AC-18: A presentation-only fix does not clear the step runs of quizzes, glossary or TOC. A new template-part text id marks Speech `updateNeeded`.
- [ ] AC-19: Changing the template, the styleguide, or any `web-rendering` or `page-sectioning` version after a run marks the stage as needing an update.
- [ ] AC-20: Every LLM call and agent turn of the stage appears in Debug → LLM logs, with `taskType: "review-fix"`, a `correlationId` per finding group, and its screenshots retrievable. A rerun with unchanged inputs makes no new model calls apart from the uncached tool executions.
- [ ] AC-21: Studio shows the stage after Validation, with Template, Findings, Changes and Report tabs. All strings are translated in en, pt-BR, es, fr and sq.
- [ ] AC-22: Config validation warns when `review_fix.model` is a provider without agent tools (claude-agent, codex).

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | unit | `packages/pipeline/src/__tests__/dag.test.ts` | `AC-1: review-fix stage and step order` |
| AC-2 | API | `apps/api/src/services/review-fix/runner.test.ts` | `AC-2: never writes the published adt directory` |
| AC-3 | unit | `packages/types/src/__tests__/book-template.test.ts` | `AC-3: template schema and one type per section` |
| AC-4 | unit | `packages/pipeline/src/review-fix/__tests__/template-measure.test.ts` | `AC-4: measured colours, shade-only contrast fix` |
| AC-5 | unit | `packages/pipeline/src/__tests__/styleguide-generation.test.ts` | `AC-5: styleguide restricted to template tokens` |
| AC-6 | unit | `packages/pipeline/src/__tests__/tailwind.test.ts` | `AC-6: template css appended in components layer` |
| AC-7–9 | unit | `packages/pipeline/src/review-fix/__tests__/audit-checks.test.ts` | `AC-7…AC-9: …` (fixture HTML and bundle) |
| AC-10 | unit | `packages/pipeline/src/review-fix/__tests__/triage.test.ts` | `AC-10: every observation gets a decision` |
| AC-11–12 | unit | `packages/pipeline/src/review-fix/__tests__/gates.test.ts` | `AC-11 / AC-12: …` |
| AC-13–16 | unit | `packages/pipeline/src/review-fix/__tests__/fix-orchestrator.test.ts` | `AC-13…AC-16: …` (stub agent backend) |
| AC-17 | unit | `packages/pipeline/src/review-fix/__tests__/verify.test.ts` | `AC-17: report accounts for every change` |
| AC-18–19 | API | `apps/api/src/services/review-fix/staleness.test.ts` | `AC-18 / AC-19: …` |
| AC-20 | API | `apps/api/src/services/review-fix/transparency.test.ts` | `AC-20: logged, cached, screenshots stored` |
| AC-21 | UI | `apps/studio/src/components/pipeline/stages/ReviewFixView.test.tsx` | `AC-21: stage view and tabs` |
| AC-22 | unit | `packages/types/src/__tests__/config-validation.test.ts` | `AC-22: warns on tool-less agent provider` |

**End to end.** Run the stage on *Shoqëria dhe mjedisi 5B* (its Studio project database and PDF) and compare the results with the outputs of the second manual pass:
- the oral-discussion fields;
- the contents column;
- the icon legend;
- the overlaps;
- the fonts;
- the `template.json` tokens.

Record the result under `docs/verification/`.

## Rollout

The stage is opt-in. It is skipped unless `review_fix.enabled: true`, so existing books are unaffected.

It is delivered in separate PRs, one issue each:
1. types and stage skeleton;
2. `book-template`, styleguide coherence and theme CSS;
3. scripted audit checks and `evaluate` on the renderer;
4. model audit checks (B3, B5, B6);
5. `book-fix` orchestrator, tools, gates and persistence;
6. `book-verify`, the report and the Studio view.

To revert, disable the stage. Every fix is a new version, so a book can roll back to the versions recorded as the stage's baseline.

## Open questions

- **OQ-1** (owner @rodrigo-alzola-marvik, by 2026-12-17): How do D6 and the current `clearStepRuns` cascade on storyboard saves fit together? Does this need a SPEC-0001 amendment for presentation-only versions?
- **OQ-2** (owner @rodrigo-alzola-marvik with the SPEC-0009 owner, by 2026-12-17): Which spec owns a Validation finding's status once Review and Fix has acted on it?
- **OQ-3** (owner @rodrigo-alzola-marvik with the SPEC-0004 owner, by 2026-12-17): Do we use one token model for the template and the Styles panel?
- **OQ-4** (owner @rodrigo-alzola-marvik, by 2026-12-17): `SectionRendering` has no `source` field, and authorship lives on `page-sectioning`. Is section-level protection enough for fixes to `web-rendering`?
- **OQ-5** (owner @rodrigo-alzola-marvik, by 2026-12-17): What is the cost budget per book? What is the per-section ceiling for B3 vision calls on a 198-screen book, and should B3 be limited to sections with script findings when the budget is low?
