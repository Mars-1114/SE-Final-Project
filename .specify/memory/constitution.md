<!--
Sync Impact Report
- Version change: 1.0.0 → 1.1.0 (MINOR: added the PlantUML diagram-driven design principle).
- Modified principles: V. 圖表生成 → V. PlantUML Diagram-Driven Design (translated and polished).
- Added sections: None.
- Removed sections: None.
- Removed sections: None.
- Templates: ✅ .specify/templates/constitution-template.md; ✅ .specify/templates/plan-template.md; ✅ .specify/templates/spec-template.md; ✅ .specify/templates/tasks-template.md.
- Spec Kit guidance: ✅ .agents/skills/speckit-specify/SKILL.md; ✅ .agents/skills/speckit-plan/SKILL.md; ✅ .agents/skills/speckit-tasks/SKILL.md; ✅ .agents/skills/speckit-implement/SKILL.md.
- Runtime guidance: ✅ README.md reviewed; it contains only the project name and has no conflicting rules.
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

## Implementation Constraints

- Keep implementation and task scope within the agreed MVP.
- Define validation rules and expected error behavior for each applicable user-input flow.
- Keep user-facing interface text in Traditional Chinese and Taiwan usage, subject to Principle II.
- Do not expose sensitive values in source code, fixtures, test output, or logs. Use safe synthetic test data and the required secret handling.
- Choose implementation complexity in proportion to the documented need.

## Development Workflow

- Feature specifications and implementation plans MUST include a Constitution Check for every applicable principle.
- Task lists MUST include tests for each feature and every identified edge case. Complete the required tests before marking the feature complete.
- Review completed work against its specification, plan, and required tests. Report exact test commands and results; explain any tests that could not run.
- Document deviations and their rationale in the plan before implementation.

## Governance

This Constitution governs feature specifications, plans, tasks, implementation, and completion review. Amendments MUST be made explicitly in this file and synchronized with dependent templates and workflow guidance. Each amendment MUST record its version rationale and date in the Sync Impact Report.

Use semantic versioning: MAJOR for incompatible principle changes; MINOR for adding principles or sections or materially expanding requirements; PATCH for clarifications that do not change requirements. Reviewers MUST check scope, input validation, interface language, sensitive-data handling, and test coverage at specification, planning, implementation, and completion review. Any deviation MUST be documented with its rationale in the feature plan and reviewed before implementation.

**Version**: 1.1.0 | **Ratified**: TODO(RATIFICATION_DATE): original adoption date unknown | **Last Amended**: 2026-11-16
