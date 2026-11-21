<!--
Sync Impact Report
- Version change: 2.0.0 → 2.1.0 (MINOR: materially expanded Principle VI to require focus-stable live updates and use of available desktop viewport space).
- Modified principles: VI. Viewport-Fit, Reachable Overflow, and Focus Stability (preserve active input, caret/selection and scroll during background updates; keep primary controls and work areas reachable by using the available viewport).
- Added sections: None.
- Removed sections: None.
- Templates: ✅ .specify/templates/spec-template.md; ✅ .specify/templates/plan-template.md; ✅ .specify/templates/tasks-template.md; N/A .specify/templates/constitution-template.md (generic principle slots support project-specific principles).
- Spec Kit guidance: ✅ .agents/skills/speckit-specify/SKILL.md; ✅ .agents/skills/speckit-checklist/SKILL.md; ✅ .agents/skills/speckit-tasks/SKILL.md; ✅ .agents/skills/speckit-plan/SKILL.md reviewed (loads the principle dynamically; no text change required).
- Dependent feature docs: N/A for 001–003; this amendment establishes criteria for subsequent specifications and does not retroactively change their accepted scope.
- Runtime guidance: ✅ README.md reviewed; no conflicting live-update or layout rule is defined there.
- Deferred TODO: Original ratification date is unknown and must be filled in when confirmed.

- Version change: 1.2.0 → 2.0.0 (MAJOR: redefined the project-wide input baseline from touch-capable to computer-operated interfaces).
- Modified principles: VI. Viewport-Fit Layout and Reachable Overflow (now assumes computer use and requires mouse and keyboard access; touch validation is out of scope).
- Added sections: None.
- Removed sections: None.
- Templates: ✅ .specify/templates/plan-template.md; ✅ .specify/templates/spec-template.md; ✅ .specify/templates/tasks-template.md; N/A .specify/templates/constitution-template.md (generic principle slots support project-specific principles).
- Dependent feature docs: ✅ specs/001-login-authentication and specs/002-import-guided-notes specifications, plans/research, quickstarts, tasks, requirement checklists, and the 002 implementation report synchronized with the computer-use baseline.
- Spec Kit guidance: ✅ .agents/skills/speckit-specify/SKILL.md; ✅ .agents/skills/speckit-checklist/SKILL.md; ✅ .agents/skills/speckit-tasks/SKILL.md. Other installed Spec Kit guidance loads principles dynamically and has no conflicting hard-coded list.
- Runtime guidance: ✅ README.md reviewed; no page-layout policy is defined there. Both feature quickstarts now specify computer-browser testing with mouse and keyboard.
- Deferred TODO: Original ratification date is unknown and must be filled in when confirmed.
-->

# SE-Final-Project Constitution

## Core Principles

### I. MVP Scope and Verifiable Quality
Implementation MUST deliver the smallest complete solution that satisfies explicitly accepted requirements. Feature specifications MUST define the MVP scope, acceptance criteria, and verifiable outcomes. The project MUST NOT add unrequested features; additional scope requires an explicit requirement update before implementation. This keeps student project work focused and reviewable.

### II. Traditional Chinese UX and Input Validation
All user-facing interface text MUST use Traditional Chinese and Taiwan usage. Established technical terms MAY remain in English when translation would be unclear. Every user-input field MUST have defined validation rules and a clear, actionable error message for invalid input. Specifications MUST cover relevant invalid and boundary inputs. This makes the interface understandable and its behavior predictable.

### III. Sensitive Data Protection
Secrets and sensitive values MUST NOT be hard-coded in source code or written to logs. They MUST be provided through environment variables or an appropriate secure store. Passwords MUST be stored as salted, one-way hashes. Other sensitive data MUST use encryption or an appropriate hash where applicable. This reduces accidental disclosure and protects stored credentials.

### IV. Mandatory Test Coverage
Each feature MUST have at least one test case. Tests MUST also cover every edge case identified for that feature. Test cases MUST be traceable to requirements or acceptance scenarios. Completion reports MUST state the test command and result; if a test cannot run, the report MUST state why. This makes functionality verifiable and supports reliable review.

### V. PlantUML Diagram-Driven Design
During the `speckit.specify` phase, the project MUST generate PlantUML source files for a component diagram, a class diagram, and a sequence diagram. Store all `.puml` files in `./diagrams/`.

After creating the source files, the project MUST render all `.puml` files to PNG using the PlantUML CLI (`java -jar plantuml.jar "./diagrams/*.puml"`). Store the generated PNG files in `./diagrams/` as well.

During the `speckit.plan` phase, these diagrams MUST serve as the primary blueprints for the application architecture and its components.

After code generation in the `speckit.implement` phase, the implementation MUST be validated against the diagrams to ensure the final code is consistent with them.

### VI. Viewport-Fit, Reachable Overflow, and Focus Stability
All users are assumed to operate the application on a computer. For every user-facing page, the outer document MUST fit each specified target viewport and MUST NOT create page-level horizontal or vertical scrolling. Primary controls and the main work areas MUST use the available viewport space so routine work does not require long page scrolling; long content MUST remain fully reachable in an operable internal region through mouse and keyboard interactions. Background synchronization MUST NOT reload or navigate the page, remove or replace an actively edited field, change its value, focus, caret or selection, or move the user's scroll position. Touch interaction is not an acceptance requirement. The implementation MUST NOT hide or clip content to suppress overflow. This keeps the full interface usable within the computer window assigned to it.

## Implementation Constraints

- Keep implementation and task scope within the agreed MVP.
- Define validation rules and expected error behavior for each applicable user-input flow.
- Keep user-facing interface text in Traditional Chinese and Taiwan usage, subject to Principle II.
- For every user-facing page, specify target computer-browser viewport dimensions and keep the outer document within them without page-level scrolling. Use the available space for primary controls and work areas; route long content through operable internal regions reachable by mouse and keyboard. Background updates must preserve active input, focus, caret/selection and scroll position. Do not hide or clip content. Touch interaction is not an acceptance requirement.
- Do not expose sensitive values in source code, fixtures, test output, or logs. Use safe synthetic test data and the required secret handling.
- Choose implementation complexity in proportion to the documented need.

## Development Workflow

- Feature specifications and implementation plans MUST include a Constitution Check for every applicable principle.
- Specifications for user-facing pages MUST identify target viewport dimensions and define how overflow remains operable without page-level scrolling, hiding, or clipping.
- Task lists MUST include tests for each feature and every identified edge case. Complete the required tests before marking the feature complete.
- Review completed work against its specification, plan, and required tests. Report exact test commands and results; explain any tests that could not run.
- Document deviations and their rationale in the plan before implementation.

## Governance

This Constitution governs feature specifications, plans, tasks, implementation, and completion review. Amendments MUST be made explicitly in this file and synchronized with dependent templates and workflow guidance. Each amendment MUST record its version rationale and date in the Sync Impact Report.

Use semantic versioning: MAJOR for incompatible principle changes; MINOR for adding principles or sections or materially expanding requirements; PATCH for clarifications that do not change requirements. Reviewers MUST check scope, input validation, interface language, sensitive-data handling, viewport fit and reachable overflow, live-update focus stability, and test coverage at specification, planning, implementation, and completion review. Any deviation MUST be documented with its rationale in the feature plan and reviewed before implementation.

**Version**: 2.1.0 | **Ratified**: TODO(RATIFICATION_DATE): original adoption date unknown | **Last Amended**: 2026-11-21
