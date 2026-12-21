# Architecture Decision Records

Decisions that shape the platform, with the evidence that led to them.
Format: context → decision → consequences. Superseded ADRs stay in place,
marked as such. The history is the point.

Naming: ADRs 0001–0007 predate the rename to designIQ ([ADR 0008](0008-rename-to-designiq.md))
and keep the names of their time: product, packages, image, repository and VS Code
extension appear there under their old names. ADR 0008 lists the new ones.

| ADR                                                       | Title                                                                                      | Status   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------- |
| [0001](0001-zero-stored-user-tokens.md)                   | Zero stored user tokens: authorization via installation token                              | accepted |
| [0002](0002-multi-tenant-cell-architecture.md)            | Multi-tenant SaaS: cell per tenant + thin control plane                                    | accepted |
| [0003](0003-module-architecture-and-shared-packages.md)   | Module architecture: hexagonal backends, shared packages                                   | accepted |
| [0004](0004-open-source-split.md)                         | Open-source split: public platform monorepo, private SaaS overlay                          | accepted |
| [0005](0005-in-process-mcp-and-oidc-resource-server.md)   | AI write access in-process: /mcp + content REST, OIDC RS, no self-built AS                 | accepted |
| [0006](0006-notation-plugins-and-structured-doc-shape.md) | Notation plugins: capability slots, reference meta-model, structured doc shape             | accepted |
| [0007](0007-idp-only-login-and-no-auth-mode.md)           | One login: IdP everywhere, explicit no-auth mode, GitHub OAuth login and dev token retired | accepted |
| [0008](0008-rename-to-designiq.md)                        | Rename to designIQ: readers before writers, stored identifiers frozen                      | accepted |
| [0009](0009-bpmn-editing-through-bpmn-cli.md)             | Semantic BPMN editing through bpmn-cli: outline, operations, layout on /mcp                | accepted |
| [0010](0010-local-designiq.md)                            | designIQ local: a stdio MCP server on the open content repo, plugin plus Desktop extension | accepted |
| [0011](0011-modeling-tools-in-the-modeler-suite.md)       | Modeling tools in Miragon/modeler-suite: engines, readings, the local app, BPMN and DMN    | accepted |

Operational: the SaaS activation runbook lives with the control plane (`apps/control-plane/docs/saas-activation.md`). It turns ADR 0002 from code-complete into a running SaaS.
