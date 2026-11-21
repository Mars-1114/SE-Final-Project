# Implementation Plan: [FEATURE]

**Branch**: `[###-feature-name]` | **Date**: [DATE] | **Spec**: [link]

**Input**: Feature specification from `/specs/[###-feature-name]/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

[Extract from feature spec: primary requirement + technical approach from research]

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: [e.g., Python 3.11, Swift 5.9, Rust 1.75 or NEEDS CLARIFICATION]

**Primary Dependencies**: [e.g., FastAPI, UIKit, LLVM or NEEDS CLARIFICATION]

**Storage**: [if applicable, e.g., PostgreSQL, CoreData, files or N/A]

**Testing**: [e.g., pytest, XCTest, cargo test or NEEDS CLARIFICATION]

**Target Platform**: [e.g., Linux server, iOS 15+, WASM or NEEDS CLARIFICATION]

**Project Type**: [e.g., library/cli/web-service/mobile-app/compiler/desktop-app or NEEDS CLARIFICATION]

**Performance Goals**: [domain-specific, e.g., 1000 req/s, 10k lines/sec, 60 fps or NEEDS CLARIFICATION]

**Constraints**: [domain-specific, e.g., <200ms p95, <100MB memory, offline-capable or NEEDS CLARIFICATION]

**Scale/Scope**: [domain-specific, e.g., 10k users, 1M LOC, 50 screens or NEEDS CLARIFICATION]

## Constitution Check

*GATE: Record PASS, FAIL, or N/A with evidence for each item. Resolve all FAIL items
before Phase 0 research, then re-check after Phase 1 design. Explain any N/A.*

- **MVP scope — [PASS/FAIL/N/A]**: Only explicitly accepted requirements are included. Evidence: [evidence]
- **Input validation — [PASS/FAIL/N/A]**: Every applicable user input has validation rules, boundary behavior, and a clear error message. Evidence: [evidence]
- **Interface language — [PASS/FAIL/N/A]**: User-facing interface text uses Traditional Chinese and Taiwan usage. Evidence or N/A reason: [evidence]
- **Viewport fit, reachable overflow, and focus stability — [PASS/FAIL/N/A]**: Each user-facing page uses available space for primary controls and work areas, fits its specified target viewports without page-level scrolling, and keeps overflowing content operable in an internal region without hiding or clipping. Background updates preserve active input, focus, caret/selection, and scroll position. Evidence or N/A reason: [evidence]
- **Sensitive data — [PASS/FAIL/N/A]**: Secrets are kept out of source code and logs and use environment variables or an appropriate secure store. Evidence or N/A reason: [evidence]
- **Diagram blueprint — [PASS/FAIL/N/A]**: PlantUML component, class, and sequence diagrams and their PNG renders exist in `./diagrams/` and are used as the primary architecture blueprints. Evidence: [evidence]
- **Test coverage — [PASS/FAIL/N/A]**: Every feature has at least one test case, and tests cover every identified edge case. Evidence: [evidence]
- **Test reporting — [PASS/FAIL/N/A]**: The plan identifies how to run the tests so the completion report can state exact commands and results. Evidence: [evidence]
- **Proportionate complexity — [PASS/FAIL/N/A]**: Design choices are justified by documented requirements. Evidence: [evidence]

## Project Structure

### Documentation (this feature)

```text
specs/[###-feature]/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
# [REMOVE IF UNUSED] Option 1: Single project (DEFAULT)
src/
├── models/
├── services/
├── cli/
└── lib/

tests/
├── contract/
├── integration/
└── unit/

# [REMOVE IF UNUSED] Option 2: Web application (when "frontend" + "backend" detected)
backend/
├── src/
│   ├── models/
│   ├── services/
│   └── api/
└── tests/

frontend/
├── src/
│   ├── components/
│   ├── pages/
│   └── services/
└── tests/

# [REMOVE IF UNUSED] Option 3: Mobile + API (when "iOS/Android" detected)
api/
└── [same as backend above]

ios/ or android/
└── [platform-specific structure: feature modules, UI flows, platform tests]
```

**Structure Decision**: [Document the selected structure and reference the real
directories captured above]

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| [e.g., 4th project] | [current need] | [why 3 projects insufficient] |
| [e.g., Repository pattern] | [specific problem] | [why direct DB access insufficient] |
