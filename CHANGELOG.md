# Changelog

## [6.1.0](https://github.com/Miragon/design-iq/compare/v6.0.0...v6.1.0) (2026-12-30)


### Features

* **local:** designIQ local tells open modelers what its agent works on ([#643](https://github.com/Miragon/design-iq/issues/643)) ([c29f579](https://github.com/Miragon/design-iq/commit/c29f5792f71c48f3e40d5d4b1b97bc223c24cb49))
* **vscode:** give other extensions the live session's presence ([#612](https://github.com/Miragon/design-iq/issues/612)) ([2d14357](https://github.com/Miragon/design-iq/commit/2d1435787c40b00f0dee6308369dae97d564f9ad))


### Bug Fixes

* **model-engines:** a change of a board with a note very far off answers again ([#648](https://github.com/Miragon/design-iq/issues/648)) ([46213dc](https://github.com/Miragon/design-iq/commit/46213dce4212d5c8b1d10423f1bdfd35747bc946))
* **model-engines:** a new context keeps clear of the lines and leaves room for their chips ([#629](https://github.com/Miragon/design-iq/issues/629)) ([7324bf6](https://github.com/Miragon/design-iq/commit/7324bf63e04f7f85e3587f4038d1340a3f176c95))
* **model-engines:** Team Topology's catalog fits the kit's limit under the suite's id ([#661](https://github.com/Miragon/design-iq/issues/661)) ([b7da05e](https://github.com/Miragon/design-iq/commit/b7da05eb37ec419fe8c0497707ee6a5db84b89b7))
* **notations:** a team drawn around others is no party to an interaction ([#656](https://github.com/Miragon/design-iq/issues/656)) ([5d979b3](https://github.com/Miragon/design-iq/commit/5d979b3e7bde1e6bcc725140484d83b948afbff6))

## [6.0.0](https://github.com/Miragon/design-iq/compare/v5.22.1...v6.0.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* **model-engines:** apply, contextOf, notationOf, targetOf and texts become the methods apply, context, notation, target and texts of KitRun (new KitRun(subject)); engineRun(engine, ctx) becomes new DirectEngineRun(engine, ctx). Every caller in designIQ is migrated.

### Bug Fixes

* **deps:** move to the modeler suite's 2026-12-22 release ([#631](https://github.com/Miragon/design-iq/issues/631)) ([a0b1f5f](https://github.com/Miragon/design-iq/commit/a0b1f5fb45868114c563a390d105a0acd3837348))


### Code Refactoring

* **model-engines:** the kit the suite copies holds its rules ([#626](https://github.com/Miragon/design-iq/issues/626)) ([583acfd](https://github.com/Miragon/design-iq/commit/583acfd477e32001989bf952be3c046252844aca))

## [5.22.1](https://github.com/Miragon/design-iq/compare/v5.22.0...v5.22.1) (2026-12-21)


### Bug Fixes

* **decisions:** a decision without an id no longer crashes the analysis ([#607](https://github.com/Miragon/design-iq/issues/607)) ([dc0723f](https://github.com/Miragon/design-iq/commit/dc0723f8cf4e8a71a0393f944382c99a053436c7))
* **decisions:** the DRD loop reads a string as its column's type as dmn-js-simulation 0.8.0 does ([#590](https://github.com/Miragon/design-iq/issues/590)) ([147caba](https://github.com/Miragon/design-iq/commit/147caba4d683c24d42d10021c9214a4a89ff8a47))
* **docker:** move Node 26 base image to 26.15.1 for CVE-2026-143945 ([#624](https://github.com/Miragon/design-iq/issues/624)) ([d205d53](https://github.com/Miragon/design-iq/commit/d205d53c9931dbd7dd4834a77e0ac9d00b94b54d))
* **local:** the .mcpb and the plugin zip carry their bundled packages' licences ([#619](https://github.com/Miragon/design-iq/issues/619)) ([458e535](https://github.com/Miragon/design-iq/commit/458e535319a5ff1d9fb0b2297c70b22b1f274a66))

## [5.22.0](https://github.com/Miragon/design-iq/compare/v5.21.0...v5.22.0) (2026-12-15)


### Features

* **decisions:** long FEEL texts no longer stall checks, runs or edits ([#582](https://github.com/Miragon/design-iq/issues/582)) ([160b91c](https://github.com/Miragon/design-iq/commit/160b91c61c94c61fc4cd7c2d47779b9e8616452e))
* **local, web:** one modeler widget opens a model of any notation in place ([#572](https://github.com/Miragon/design-iq/issues/572)) ([7f79ed1](https://github.com/Miragon/design-iq/commit/7f79ed1500da6e0d51a33b1d5d43fecdcca3d3b0))
* **local, web:** the models shown recently head Open… ([#566](https://github.com/Miragon/design-iq/issues/566)) ([f20ab38](https://github.com/Miragon/design-iq/commit/f20ab386059264196911152d1e50510e195a776a))
* **local:** each open names its modeler, and designIQ keeps on disk what that modeler shows ([#562](https://github.com/Miragon/design-iq/issues/562)) ([7391221](https://github.com/Miragon/design-iq/commit/7391221be1f5cebdc2bb9945d383607d9173d0b0))
* **local:** modeler_state tells Claude which model each modeler shows ([#564](https://github.com/Miragon/design-iq/issues/564)) ([0986c11](https://github.com/Miragon/design-iq/commit/0986c11fba11517b155ef0d0e0266c809e97a9b8))
* **local:** Open… lists the models of every notation as a folder tree ([#546](https://github.com/Miragon/design-iq/issues/546)) ([885573f](https://github.com/Miragon/design-iq/commit/885573fabe7f8b7bb78794df288577202eb18d88))
* **web:** after a chat reload a modeler shows the model it showed last ([#563](https://github.com/Miragon/design-iq/issues/563)) ([3c55d95](https://github.com/Miragon/design-iq/commit/3c55d9500d3d8d02fa413d7953e6ca9d85518dd5))
* **web:** Back in the modeler's menu returns to the model it showed before ([#565](https://github.com/Miragon/design-iq/issues/565)) ([bed5b39](https://github.com/Miragon/design-iq/commit/bed5b394ae07bfacaef96a300127f3866ce7049a))
* **web:** Open… says beforehand which models open through Claude and which have no modeler yet ([#561](https://github.com/Miragon/design-iq/issues/561)) ([0962ac4](https://github.com/Miragon/design-iq/commit/0962ac4bc8ebf2f363d3d170eecc0dfada733ff9))
* **web:** the folders of the menu's model path open Open… at that folder ([#567](https://github.com/Miragon/design-iq/issues/567)) ([1559f5e](https://github.com/Miragon/design-iq/commit/1559f5ea0e9d7cdc8827a913fd5a7f6509dc4fce))


### Bug Fixes

* **decisions:** long allowed lists, exponent tables and wide requirement graphs stay linear ([#578](https://github.com/Miragon/design-iq/issues/578)) ([47a6b70](https://github.com/Miragon/design-iq/commit/47a6b7027a94556b8cf6bf4caa37406de31536b8))
* **decisions:** the analysis stays linear and runs no loop of a model ([#579](https://github.com/Miragon/design-iq/issues/579)) ([cf56bc2](https://github.com/Miragon/design-iq/commit/cf56bc271d170909d78eeaf83969c7475bf0135c))
* **decisions:** the analysis stays linear, and no answer of it ends a process ([#577](https://github.com/Miragon/design-iq/issues/577)) ([c037d40](https://github.com/Miragon/design-iq/commit/c037d40e1bbaeb9ff0a436b1ded086d05e8c1947))
* **deps:** drop the board-renderer DOMPurify override now that @miragon/board-renderer 0.2.2 ships 3.5.1 ([#568](https://github.com/Miragon/design-iq/issues/568)) ([266944d](https://github.com/Miragon/design-iq/commit/266944de924402f975737bd2e2a11b8bddb3520b))
* **local, web:** a modeler never reads or saves outside its own folder ([#574](https://github.com/Miragon/design-iq/issues/574)) ([e156f0c](https://github.com/Miragon/design-iq/commit/e156f0c267d59a266118ecc5de6edb61e3fd317e))
* **model-engines, local, validator:** large DMN files stay linear ([#581](https://github.com/Miragon/design-iq/issues/581)) ([85209ef](https://github.com/Miragon/design-iq/commit/85209ef194dd59c6a35d615871d33db46c107e03))
* **vscode:** keep a bound document's mtime and report its size in bytes, so saves pass ([#532](https://github.com/Miragon/design-iq/issues/532)) ([fc9597e](https://github.com/Miragon/design-iq/commit/fc9597e72897f4fcc567298bf93121322d002132)), closes [#522](https://github.com/Miragon/design-iq/issues/522)
* **vscode:** merge a refused remote edit and a save instead of reverting a peer's change ([#531](https://github.com/Miragon/design-iq/issues/531)) ([992af1d](https://github.com/Miragon/design-iq/commit/992af1de991c95f0ec41983c6464b7dafc8ba42f)), closes [#521](https://github.com/Miragon/design-iq/issues/521)
* **web:** a todo's Implement says where the work order is, not that it was sent ([#573](https://github.com/Miragon/design-iq/issues/573)) ([6fe4832](https://github.com/Miragon/design-iq/commit/6fe483296cb80dadaeec1f77e8e5fd3a4f1cb623))


### Performance Improvements

* **decisions:** large decisions simulate, test and report quickly ([#580](https://github.com/Miragon/design-iq/issues/580)) ([31949e0](https://github.com/Miragon/design-iq/commit/31949e06a7b7007bcc0fe341b7904164c0e2b77d))

## [5.21.0](https://github.com/Miragon/design-iq/compare/v5.20.0...v5.21.0) (2026-12-10)


### Features

* **decisions:** the analysis names rules a UNIQUE table lets match together ([#547](https://github.com/Miragon/design-iq/issues/547)) ([2bfc3cc](https://github.com/Miragon/design-iq/commit/2bfc3cc12527f35a5047dd129d4652ca82f8061e))
* **local:** the desktop extension is called Miragon Design ([#545](https://github.com/Miragon/design-iq/issues/545)) ([7fae6ac](https://github.com/Miragon/design-iq/commit/7fae6ace0d65035b55e8604b710913e349f280ac))
* **local:** the desktop extension's file is miragon-design.mcpb ([#552](https://github.com/Miragon/design-iq/issues/552)) ([d5f6df0](https://github.com/Miragon/design-iq/commit/d5f6df02f9b9c86abdd3f012eb44a4863e4022e1))
* **local:** whereami names the build's commit ([#540](https://github.com/Miragon/design-iq/issues/540)) ([46b1627](https://github.com/Miragon/design-iq/commit/46b1627971d233749185fe6761b8f56995cd6f22))
* **model-engines:** a Team Topology refusal offers the free side to send instead ([#543](https://github.com/Miragon/design-iq/issues/543)) ([ecd258b](https://github.com/Miragon/design-iq/commit/ecd258ba3c77d4d63c1ac1e0aa489e7d317bb303))


### Bug Fixes

* **deps:** raise the minimatch override to 11.0.10, past GHSA-3924-r96c-gp9w ([#548](https://github.com/Miragon/design-iq/issues/548)) ([b680b89](https://github.com/Miragon/design-iq/commit/b680b896a716b80d13432e5aa652243d31e197a1))
* **local, model-engines:** small texts and errors the guide probes found ([#542](https://github.com/Miragon/design-iq/issues/542)) ([146639a](https://github.com/Miragon/design-iq/commit/146639a12c7b17f5bc4098f66725a87340ceb4f4))
* **model-engines:** a Team Topology add and move leave the same gap ([#541](https://github.com/Miragon/design-iq/issues/541)) ([206288f](https://github.com/Miragon/design-iq/commit/206288f24fc62d16faabaa3631993b054e4acb50))

## [5.20.0](https://github.com/Miragon/design-iq/compare/v5.19.0...v5.20.0) (2026-12-09)


### Features

* **local:** edit_model, describe_operations and layout_model through the engine registry ([#510](https://github.com/Miragon/design-iq/issues/510)) ([cbdeab1](https://github.com/Miragon/design-iq/commit/cbdeab194172958d2d47574c179325732b3dc111))
* **local:** the modelers open in Claude's side panel ([#538](https://github.com/Miragon/design-iq/issues/538)) ([edecbbd](https://github.com/Miragon/design-iq/commit/edecbbd9ea06063dc098083e607ec4cba4dc862f))
* **model-engines, local:** DMN behaviour diff and accept ([#526](https://github.com/Miragon/design-iq/issues/526)) ([325a7f3](https://github.com/Miragon/design-iq/commit/325a7f3761fe6c1657ec320dc973025fd0c252af))
* **model-engines, local:** the Board engine ([#515](https://github.com/Miragon/design-iq/issues/515)) ([fcfcdeb](https://github.com/Miragon/design-iq/commit/fcfcdebdff57316bc3c02c5643a2a76ba54f4eeb))
* **model-engines, local:** the Context Map engine ([#511](https://github.com/Miragon/design-iq/issues/511)) ([aeb0b1f](https://github.com/Miragon/design-iq/commit/aeb0b1fe29bc4f08ee0e8c41b342935d1b879edf))
* **model-engines, local:** the Team Topology engine ([#519](https://github.com/Miragon/design-iq/issues/519)) ([15b99b8](https://github.com/Miragon/design-iq/commit/15b99b8d36c84f96b5cdd29eb2e581509d8bdbbe))
* **model-engines, local:** the Value Chain engine ([#517](https://github.com/Miragon/design-iq/issues/517)) ([96f374d](https://github.com/Miragon/design-iq/commit/96f374d5a94db61fb4a0581e609d9c1d3e2032df))
* **model-engines:** DMN cell checks ([#509](https://github.com/Miragon/design-iq/issues/509)) ([e51b092](https://github.com/Miragon/design-iq/commit/e51b0922527d51bb284947e5137481d77de6f2a8))
* **model-engines:** DMN decision tables ([#518](https://github.com/Miragon/design-iq/issues/518)) ([2a3ff7e](https://github.com/Miragon/design-iq/commit/2a3ff7e84bb5992a80620b2e9d0c432cc25ef223))
* **model-engines:** DMN requirements diagram ([#530](https://github.com/Miragon/design-iq/issues/530)) ([39643dd](https://github.com/Miragon/design-iq/commit/39643ddeb923aaf55794a821b28a1430890e41af))
* **model-engines:** Team Topology arrangement and placement ([#514](https://github.com/Miragon/design-iq/issues/514)) ([936b22c](https://github.com/Miragon/design-iq/commit/936b22c14942548c530d935940bf8ccab14accf8))
* **model-engines:** the Value Chain layouter ([#513](https://github.com/Miragon/design-iq/issues/513)) ([50375e4](https://github.com/Miragon/design-iq/commit/50375e4d47db13b3410063e9a418ba420ef125b8))
* **notations, validator, local:** Team Topology interaction ends and warnings ([#505](https://github.com/Miragon/design-iq/issues/505)) ([19e68b6](https://github.com/Miragon/design-iq/commit/19e68b67f8c04f38cc35fc913e4d51724d175354))
* **web:** a person sets a failing test case to today's result in the decision modeler ([#539](https://github.com/Miragon/design-iq/issues/539)) ([db70775](https://github.com/Miragon/design-iq/commit/db70775e2561f8d1e1477b7ba091ec4089e44c22))


### Bug Fixes

* **local:** a create through a dangling folder link is refused in words ([#533](https://github.com/Miragon/design-iq/issues/533)) ([1c085ad](https://github.com/Miragon/design-iq/commit/1c085ad337e45fabd92c81d132bb117f8c895b15))
* **local:** a modeler loads a model near the size cap ([#529](https://github.com/Miragon/design-iq/issues/529)) ([0ebff02](https://github.com/Miragon/design-iq/commit/0ebff028ecf286c3cd9ddd427bfb3ee54554122f))
* **local:** every free-text field of a graph outline is cut ([#534](https://github.com/Miragon/design-iq/issues/534)) ([20ff0d2](https://github.com/Miragon/design-iq/commit/20ff0d272cb4d71ffc44439fdf74d6d88497deab))
* **model-engines, local:** the save gate line agrees with the warnings a change added ([#536](https://github.com/Miragon/design-iq/issues/536)) ([4540e7f](https://github.com/Miragon/design-iq/commit/4540e7f344cf7a8ec78fbe592668d02e0443762d))
* **model-engines:** a move goes next to its neighbour or is refused in words ([#537](https://github.com/Miragon/design-iq/issues/537)) ([7cbd9c0](https://github.com/Miragon/design-iq/commit/7cbd9c01dfaa1dc7c265c459168960904646c8d1))
* **model-engines:** a Team Topology redraw seats a widened platform under every column it serves ([#523](https://github.com/Miragon/design-iq/issues/523)) ([5116b3e](https://github.com/Miragon/design-iq/commit/5116b3e54b35af90435342aaf049780a8342beca))
* **model-engines:** RectIndex bounds the work for large boxes ([#525](https://github.com/Miragon/design-iq/issues/525)) ([26be14b](https://github.com/Miragon/design-iq/commit/26be14b03212e6a093aefb8f7da994cb0a233d3a))
* **model-engines:** the Context Map tidy moves an element a bounded number of times ([#516](https://github.com/Miragon/design-iq/issues/516)) ([f9cedf2](https://github.com/Miragon/design-iq/commit/f9cedf28992818c7bba792a1c00ccfd15b572b92))


### Performance Improvements

* **local:** the outline ids of a change are read off the server thread ([#528](https://github.com/Miragon/design-iq/issues/528)) ([d3c185a](https://github.com/Miragon/design-iq/commit/d3c185a119778a470a8bfa4c444c502a45be8c19))

## [5.19.0](https://github.com/Miragon/design-iq/compare/v5.18.1...v5.19.0) (2026-12-07)


### Features

* **local, web:** a cap for the model lists, and every model still reachable ([#498](https://github.com/Miragon/design-iq/issues/498)) ([de06647](https://github.com/Miragon/design-iq/commit/de0664740c55eed3d22f4ee37ef4068a0e8cc5c5))
* **local:** designIQ local on Windows, as a preview ([#493](https://github.com/Miragon/design-iq/issues/493)) ([01b3ace](https://github.com/Miragon/design-iq/commit/01b3ace228780a56309ab398fa3a4077231282d1))
* **local:** designIQ local phase 1, a stdio MCP server with all seven modelers (ADR 0010) ([#490](https://github.com/Miragon/design-iq/issues/490)) ([5ea01c2](https://github.com/Miragon/design-iq/commit/5ea01c2e06c2f8025812fd9c62c7e27f514b7c31))
* **local:** files in and out, with import_model and image export for BPMN and DMN ([#494](https://github.com/Miragon/design-iq/issues/494)) ([f43fd15](https://github.com/Miragon/design-iq/commit/f43fd159ea3b3b4becc3f94e70edfb9b016430a1))
* **local:** start without a folder, with the designIQ workspace and recent folders ([#491](https://github.com/Miragon/design-iq/issues/491)) ([41f3a99](https://github.com/Miragon/design-iq/commit/41f3a991659b0ae9f4512f75adaf4128dd571700))
* **local:** the .mcpb as a release asset, installable on macOS ([#492](https://github.com/Miragon/design-iq/issues/492)) ([190a2ba](https://github.com/Miragon/design-iq/commit/190a2ba9e445c6e6de17f769b52ded1ce6dd5cd7))
* **web, local:** switch and create models inside the modeler ([#495](https://github.com/Miragon/design-iq/issues/495)) ([db0b0fd](https://github.com/Miragon/design-iq/commit/db0b0fd38448c9cdedd661a961b3f211dea1c9bf))


### Bug Fixes

* **deps, web:** board renderer on DOMPurify 3.5.0, plus ADR 0010 ([#487](https://github.com/Miragon/design-iq/issues/487)) ([0d2c140](https://github.com/Miragon/design-iq/commit/0d2c140e38ad00f5cbf17289fc025ca29ac86b50))
* **live-host:** a join's first sync step is never refused on the size estimate ([#502](https://github.com/Miragon/design-iq/issues/502)) ([b08cfdb](https://github.com/Miragon/design-iq/commit/b08cfdb63148f9aeb3f6b65b3b4ec7d5c1bfcdbb))
* **live-host:** a refusal answers at its deadline, never sooner, also when Node's timer fires early ([#499](https://github.com/Miragon/design-iq/issues/499)) ([9fc89c9](https://github.com/Miragon/design-iq/commit/9fc89c98752aaa655ae7c835ec4b60665deae556))
* **live-host:** a refusal ends its wait in turns of the event loop, not on a timer ([#501](https://github.com/Miragon/design-iq/issues/501)) ([66441f3](https://github.com/Miragon/design-iq/commit/66441f395da9badcf94a95b6d66f747195e69d37))
* **local:** rule d does not search upward from the desktop app's fixed start folder ([#497](https://github.com/Miragon/design-iq/issues/497)) ([39f98df](https://github.com/Miragon/design-iq/commit/39f98dff29d307dca7fb73e256e39759365cadd1))
* **notations, live-host:** a rename beside a store no longer keeps the retired room loaded ([#503](https://github.com/Miragon/design-iq/issues/503)) ([6f04898](https://github.com/Miragon/design-iq/commit/6f0489858c71e8e1c9eca82d8eb287eef196587f))

## [5.18.1](https://github.com/Miragon/design-iq/compare/v5.18.0...v5.18.1) (2026-12-03)


### Bug Fixes

* **deps:** Markdown diagrams draw on Mermaid 12.4.1 and read `agentflow`; Vite 8.4.0, ws 8.23.1 ([#485](https://github.com/Miragon/design-iq/issues/485)) ([b9bee6d](https://github.com/Miragon/design-iq/commit/b9bee6d8da9fe928f555a2cbdadd7945f883d058))
* **live-host:** a GitHub rate limit locks nobody out, and permission checks ask GitHub far less ([#483](https://github.com/Miragon/design-iq/issues/483)) ([5016ad7](https://github.com/Miragon/design-iq/commit/5016ad74510a47b4f67c1e56e050f6c893f5082d))

## [5.18.0](https://github.com/Miragon/design-iq/compare/v5.17.0...v5.18.0) (2026-12-02)


### Features

* **live-host, docs, deploy:** a GitLab user id claim names each person, not their username ([#481](https://github.com/Miragon/design-iq/issues/481)) ([ecd5386](https://github.com/Miragon/design-iq/commit/ecd53860913eb40515014e9a3c90e04782f39a91))
* **live-host, web, docs:** AI clients sign in with Entra ID directly, and a client allowlist ([#475](https://github.com/Miragon/design-iq/issues/475)) ([c8668fc](https://github.com/Miragon/design-iq/commit/c8668fc1ddbef0a9f6010c4c7031a03c134b5463))
* **live-host, web, mcp, decisions:** AI clients connect with OAuth, Entra ID signs people in ([#472](https://github.com/Miragon/design-iq/issues/472)) ([1a6ab5d](https://github.com/Miragon/design-iq/commit/1a6ab5d7a3a1d2bb8956730c78128aca4a631aa6))
* **live-host:** connect a GitLab, alone or next to the GitHub App ([#446](https://github.com/Miragon/design-iq/issues/446)) ([46bdcdd](https://github.com/Miragon/design-iq/commit/46bdcdd301fddba09139e87901554d50efebbdcf))


### Bug Fixes

* **ci, docker:** only main is released, after its image boots, with attested provenance ([#450](https://github.com/Miragon/design-iq/issues/450)) ([30a22e2](https://github.com/Miragon/design-iq/commit/30a22e2f3c9857014ffb0a87af8f3378e17b7ac0))
* **decisions, notations, validator:** correct decisions, Camunda 8 calls and a CI decision gate ([#457](https://github.com/Miragon/design-iq/issues/457)) ([fc85678](https://github.com/Miragon/design-iq/commit/fc85678299eed33a26e305f7e4dce8e2574fe64c))
* **deps:** update @emaarco/dmn-js-simulation to 0.5.0 ([#476](https://github.com/Miragon/design-iq/issues/476)) ([2bd876f](https://github.com/Miragon/design-iq/commit/2bd876f60dcdd1f0aadab302d9e72aab16f4c565))
* **deps:** update @emaarco/dmn-js-simulation to 0.5.1 and drop its patch ([#479](https://github.com/Miragon/design-iq/issues/479)) ([d97fcb2](https://github.com/Miragon/design-iq/commit/d97fcb2262e7c65da0fa523ce6001028c6d391fe))
* **deps:** update cross-spawn to 7.1.2 for GHSA-ghv9-86vm-4v8m ([#477](https://github.com/Miragon/design-iq/issues/477)) ([fc7eea1](https://github.com/Miragon/design-iq/commit/fc7eea133a24023e39693a438f10aba5f1372bd3))
* **docker, live-host, mcp:** a lean image, closed defaults and no credential at rest ([#453](https://github.com/Miragon/design-iq/issues/453)) ([3c9bdef](https://github.com/Miragon/design-iq/commit/3c9bdef4394f087fa55304bd88eae3ebb61071d6))
* **docs, live-host, deploy:** on-prem GitLab install, sizing, upgrades and unclean stops ([#473](https://github.com/Miragon/design-iq/issues/473)) ([f7332cb](https://github.com/Miragon/design-iq/commit/f7332cbe0f01d60bbb3963e00f31427fe3d7106a))
* **live-client, live-host:** write line by line, merge stale agent saves ([#436](https://github.com/Miragon/design-iq/issues/436)) ([e6e2d41](https://github.com/Miragon/design-iq/commit/e6e2d4162cdf699ad7f835dc36163defcfb50d0c))
* **live-client:** a session destroyed while it connects throws no unheard error in Node ([#448](https://github.com/Miragon/design-iq/issues/448)) ([ddcbfdd](https://github.com/Miragon/design-iq/commit/ddcbfdda470ba00b55aba63fda2467004db1390f))
* **live-host, deploy:** stops in a second, one host per data dir, pinned upgrades, safe logs ([#452](https://github.com/Miragon/design-iq/issues/452)) ([fc375b0](https://github.com/Miragon/design-iq/commit/fc375b08d908989463bb67f42b7bb1d6d9329aad))
* **live-host, github-app:** a stalled git remote or GitHub no longer holds a repository ([#444](https://github.com/Miragon/design-iq/issues/444)) ([f9a213e](https://github.com/Miragon/design-iq/commit/f9a213e9c9bc6b0a869f7dc0a236ebec4756b5b9))
* **live-host, live-client, web:** presence replays, named refusals, a refused GitHub key, tests ([#474](https://github.com/Miragon/design-iq/issues/474)) ([38b4709](https://github.com/Miragon/design-iq/commit/38b47095671b3184df84fb00b192a7b212ce7a24))
* **live-host, notations, mcp:** one user can no longer freeze the host ([#443](https://github.com/Miragon/design-iq/issues/443)) ([63c9bef](https://github.com/Miragon/design-iq/commit/63c9befd77be91228430d84509338196e8494269))
* **live-host, notations, validator:** no link in a content repo leads out of it ([#442](https://github.com/Miragon/design-iq/issues/442)) ([01feadd](https://github.com/Miragon/design-iq/commit/01feadd6c86d6791a760bc75ed9a0d9d386d8ed0))
* **live-host, vscode:** browser and sign-in hardening for the pentest ([#445](https://github.com/Miragon/design-iq/issues/445)) ([1ef5507](https://github.com/Miragon/design-iq/commit/1ef55077b8f87d64537907dad1aa7774a58ce653))
* **live-host, web, contracts:** an expired GitLab token, releases at once and an outage are told ([#469](https://github.com/Miragon/design-iq/issues/469)) ([ee66b90](https://github.com/Miragon/design-iq/commit/ee66b9038555428b76d75a1f1d30d4060b679d62))
* **live-host, web, contracts:** what a release or a todo quotes acts on nothing on GitLab or GitHub ([#467](https://github.com/Miragon/design-iq/issues/467)) ([1616105](https://github.com/Miragon/design-iq/commit/1616105cff7a9c6a8998ee91ce78bb63a9dacb99))
* **live-host, web, live-client:** live editing keeps up and releases say where each change stands ([#471](https://github.com/Miragon/design-iq/issues/471)) ([6da94b6](https://github.com/Miragon/design-iq/commit/6da94b645be9bbf2cd6006300d75c6b7cb5f0536))
* **live-host, web, live-client:** renames and resets keep every edit, boards say when they wait ([#460](https://github.com/Miragon/design-iq/issues/460)) ([0389ad9](https://github.com/Miragon/design-iq/commit/0389ad931de52188cae554c18c4ebde9634f4f24))
* **live-host, web, live-client:** safety nets for discarding, restoring, renaming and a file gone while offline ([#441](https://github.com/Miragon/design-iq/issues/441)) ([6ebebce](https://github.com/Miragon/design-iq/commit/6ebebce0fe92a09d4957b6fdb91b252b3d3bb76d))
* **live-host, web, vscode:** a sign-out, a session's end or a lost right ends open live rooms ([#451](https://github.com/Miragon/design-iq/issues/451)) ([b6cc2de](https://github.com/Miragon/design-iq/commit/b6cc2de5643d1e47e98a4f773b6a1fac79cb6bef))
* **live-host, web:** the catch-up survives force-pushes and open files, renames keep their work ([#461](https://github.com/Miragon/design-iq/issues/461)) ([1616dd4](https://github.com/Miragon/design-iq/commit/1616dd48f15d3ef9f5b9fce396cfa67d09ab8eec))
* **live-host, web:** the page holds no session, errors name no internals, repos cannot be probed ([#470](https://github.com/Miragon/design-iq/issues/470)) ([10d87fe](https://github.com/Miragon/design-iq/commit/10d87fe009ceb0bbf609dc001e6d4fa9d50424e5))
* **live-host:** continue a room's lineage with a rewritten file, refuse another document's history ([#437](https://github.com/Miragon/design-iq/issues/437)) ([78efa64](https://github.com/Miragon/design-iq/commit/78efa649aab0a064c8d6d1adeebe8bbd7439dc89))
* **live-host:** count WebSocket connections per user after sign-in, trust a forwarded address only from named proxies ([#435](https://github.com/Miragon/design-iq/issues/435)) ([a75ca54](https://github.com/Miragon/design-iq/commit/a75ca542391edd750857547c9061061f4acbd364))
* **live-host:** GitLab todos file with the project's templates, releases credit the GitLab user ([#459](https://github.com/Miragon/design-iq/issues/459)) ([43b06b1](https://github.com/Miragon/design-iq/commit/43b06b155b0d80b4477e45da55ace243173742f1))
* **live-host:** run in a corporate network, proxy and internal CA for Node and git ([#434](https://github.com/Miragon/design-iq/issues/434)) ([279d506](https://github.com/Miragon/design-iq/commit/279d506a6a68e5534fc49e565d71de4e060a7ebd))
* **live-host:** store honestly, write files in one step and only when they changed ([#439](https://github.com/Miragon/design-iq/issues/439)) ([bc4cf2e](https://github.com/Miragon/design-iq/commit/bc4cf2e736d05cda2b67719302c5df5d11036c45))
* **live-host:** WAL for live.db, backups that run in the image, unreleased edits survive a lost checkout ([#440](https://github.com/Miragon/design-iq/issues/440)) ([72bac66](https://github.com/Miragon/design-iq/commit/72bac66a777642bf4ed23f27910b24a42605735f))
* **validator, live-client, live-host, web:** broken models are flagged, never saved incomplete ([#449](https://github.com/Miragon/design-iq/issues/449)) ([cf02b85](https://github.com/Miragon/design-iq/commit/cf02b85e7838281a8b6891920d18af91a991caf7))
* **vscode, beluga, ci:** edits survive a sign-in, a .vsix per release, recording needs a click ([#458](https://github.com/Miragon/design-iq/issues/458)) ([3914931](https://github.com/Miragon/design-iq/commit/3914931b94fe1bb0af22423d29ea52484890f178))
* **web, live-client:** show a dropped connection, guard unsaved changes, sign out only on a 401 ([#438](https://github.com/Miragon/design-iq/issues/438)) ([0880f03](https://github.com/Miragon/design-iq/commit/0880f03e06c43bd481e053892200676413ea4589))
* **web, live-host, api-client:** a failed load says why, a missing model says so, lists stay live ([#463](https://github.com/Miragon/design-iq/issues/463)) ([f87650c](https://github.com/Miragon/design-iq/commit/f87650c8273e043b6807f74488fbfa75a69cfac6))
* **web, live-host, live-client:** modal dialogs, undo across peers, folder rename and delete ([#464](https://github.com/Miragon/design-iq/issues/464)) ([86c47f5](https://github.com/Miragon/design-iq/commit/86c47f5cf80e8e3518fe8757f840ea7a1c61d1b1))
* **web, live-host:** a small start page, compressed assets and a reload after a deploy ([#462](https://github.com/Miragon/design-iq/issues/462)) ([ee4e854](https://github.com/Miragon/design-iq/commit/ee4e854edfc8f36da437d2e781427abc93595b20))

## [5.17.0](https://github.com/Miragon/design-iq/compare/v5.16.0...v5.17.0) (2026-11-23)


### Features

* **skills:** the plugin design-iq comes from Miragon/skills, with designIQ's version ([#429](https://github.com/Miragon/design-iq/issues/429)) ([4152a49](https://github.com/Miragon/design-iq/commit/4152a497df5337c3f79392871c3778a7f4b45c86))


### Bug Fixes

* **web:** a board node loads the model list anew before it says its model is not there ([#431](https://github.com/Miragon/design-iq/issues/431)) ([93063a1](https://github.com/Miragon/design-iq/commit/93063a1e2565a2649cdbe62e3538566829a32bb3))

## [5.16.0](https://github.com/Miragon/design-iq/compare/v5.15.0...v5.16.0) (2026-11-22)


### Features

* **beluga,skills:** a local workshop transcriber an agent can drive, and the collaborative-modeling skill ([#419](https://github.com/Miragon/design-iq/issues/419)) ([0914853](https://github.com/Miragon/design-iq/commit/0914853741323fe03c479cae62b7dbe33e03aca3))

## [5.15.0](https://github.com/Miragon/design-iq/compare/v5.14.0...v5.15.0) (2026-11-22)


### Features

* **live-host:** move to @miragon/bpmn-cli 0.10.0 ([#392](https://github.com/Miragon/design-iq/issues/392)) ([1203fa0](https://github.com/Miragon/design-iq/commit/1203fa001dcd6790df8ceb2900be76fc90271ac2))
* **notations,web,live-host:** the board, a canvas of the repository's own files, on modeler-api 2.0 ([#409](https://github.com/Miragon/design-iq/issues/409)) ([dbb5f42](https://github.com/Miragon/design-iq/commit/dbb5f42c59e850ff92a0993b35a68355ba16d269))


### Bug Fixes

* **ui:** track the miragon-brand 1.32.0 tokens and use their status colours as the design system prescribes ([#397](https://github.com/Miragon/design-iq/issues/397)) ([db1f3ec](https://github.com/Miragon/design-iq/commit/db1f3ec1722ddda1854ea32c0c2584ccbb2ae5b1))

## [5.14.0](https://github.com/Miragon/design-iq/compare/v5.13.3...v5.14.0) (2026-10-31)


### Features

* **live-host:** report the detected mode and missing settings at startup ([#385](https://github.com/Miragon/design-iq/issues/385)) ([5ba5c93](https://github.com/Miragon/design-iq/commit/5ba5c936973b02fcacba3ef9a9cf7d26f8b11b91)), closes [#2](https://github.com/Miragon/design-iq/issues/2)
* **notations,validator,live-host:** start a new BPMN model with just one start event ([#383](https://github.com/Miragon/design-iq/issues/383)) ([e488163](https://github.com/Miragon/design-iq/commit/e4881632a188bec5691c17770ef10936c6def91a)), closes [#183](https://github.com/Miragon/design-iq/issues/183)
* **web:** the logo leads to the current repository's home ([#382](https://github.com/Miragon/design-iq/issues/382)) ([1c27317](https://github.com/Miragon/design-iq/commit/1c273178872ec0405a73ed6bad88d16364c71c48)), closes [#184](https://github.com/Miragon/design-iq/issues/184)


### Bug Fixes

* **live-host:** run the container as a non-root user ([#384](https://github.com/Miragon/design-iq/issues/384)) ([d221343](https://github.com/Miragon/design-iq/commit/d221343bcd298eb89ab49edf215eef15866bd8ef)), closes [#3](https://github.com/Miragon/design-iq/issues/3)

## [5.13.3](https://github.com/Miragon/design-iq/compare/v5.13.2...v5.13.3) (2026-10-31)


### Bug Fixes

* **web:** take Context Maps' own palette fix for short canvases ([#380](https://github.com/Miragon/design-iq/issues/380)) ([f50d1d6](https://github.com/Miragon/design-iq/commit/f50d1d6194c3a80ee1008d93a683b69cc97f2811)), closes [#374](https://github.com/Miragon/design-iq/issues/374)

## [5.13.2](https://github.com/Miragon/design-iq/compare/v5.13.1...v5.13.2) (2026-10-31)


### Bug Fixes

* **live-host:** move to bpmn-cli 0.9.0 ([#378](https://github.com/Miragon/design-iq/issues/378)) ([95f55b6](https://github.com/Miragon/design-iq/commit/95f55b6b4d8c2dedab431668fb4e4cd2232408e3))

## [5.13.1](https://github.com/Miragon/design-iq/compare/v5.13.0...v5.13.1) (2026-10-31)


### Bug Fixes

* **decisions,web:** move to dmn-js-simulation 0.4.0 ([#375](https://github.com/Miragon/design-iq/issues/375)) ([73f0ce3](https://github.com/Miragon/design-iq/commit/73f0ce38377cd8e18fd84803358b790efc277271))
* **live-client,web:** wait for the user's gesture through the Miragon modelers' own signal ([#376](https://github.com/Miragon/design-iq/issues/376)) ([90cea6d](https://github.com/Miragon/design-iq/commit/90cea6dace4551bdaf4b650242381df53628e6db))
* **web,live-client,notations,validator,mcp:** move to the Miragon releases of 2026-10-30 ([#371](https://github.com/Miragon/design-iq/issues/371)) ([0f7af11](https://github.com/Miragon/design-iq/commit/0f7af1113c8aea7c46e069d21e2b39beede9a21f))
* **web:** open Map size and X-axis labels over the diagram from the source-only view ([#374](https://github.com/Miragon/design-iq/issues/374)) ([edbf19b](https://github.com/Miragon/design-iq/commit/edbf19bd2ee4eb66fa96ac94a56394b66f80a8d7))

## [5.13.0](https://github.com/Miragon/design-iq/compare/v5.12.0...v5.13.0) (2026-10-30)


### Features

* **web,validator,mcp:** use the Miragon shell's dialog and PNG export and move to the 2026-10-28 releases ([#362](https://github.com/Miragon/design-iq/issues/362)) ([af3c5ff](https://github.com/Miragon/design-iq/commit/af3c5ff541ef2b0e8fa22c1e411176ac838fe76a))


### Bug Fixes

* **notations,web:** refuse Value Chain connections as todo anchors and keep the wheel's zoom direction on Miragon canvases ([#363](https://github.com/Miragon/design-iq/issues/363)) ([d7628be](https://github.com/Miragon/design-iq/commit/d7628be8f8af11a58806fee7c9343b19667efe16))
* **web,notations,live-host:** match todo anchors and Wardley stages to what each canvas draws ([#364](https://github.com/Miragon/design-iq/issues/364)) ([655a5f2](https://github.com/Miragon/design-iq/commit/655a5f286076cb0493a6f89161443a0784d7911c))
* **web:** leave the peers out of Miragon exports and let renderer dialogs take clicks and Escape ([#366](https://github.com/Miragon/design-iq/issues/366)) ([f3cc27b](https://github.com/Miragon/design-iq/commit/f3cc27b33b45b8a8eb3aa33558e39b654acf49e1))
* **web:** make the editor's dialogs native modal dialogs that hold the focus ([#365](https://github.com/Miragon/design-iq/issues/365)) ([2a4990a](https://github.com/Miragon/design-iq/commit/2a4990a130d7bfb3ce7c92958da13eb02ac5dc4f))

## [5.12.0](https://github.com/Miragon/design-iq/compare/v5.11.1...v5.12.0) (2026-10-28)


### Features

* **notations,live-host:** use the canvas ids of Wardley components and refuse unknown todo anchors ([#356](https://github.com/Miragon/design-iq/issues/356)) ([2c15d04](https://github.com/Miragon/design-iq/commit/2c15d049ad456a23d26e92d0ae7c8ea671f53f39))
* **web,live-host,notations:** open Value Chain models in the visual modeler and as an MCP-App widget ([#357](https://github.com/Miragon/design-iq/issues/357)) ([df18c5e](https://github.com/Miragon/design-iq/commit/df18c5e77f5f8893947e1bb112769651aa7f6f5b))
* **web:** give Team Topologies its menu, dialogs and legend ([#355](https://github.com/Miragon/design-iq/issues/355)) ([6081a6d](https://github.com/Miragon/design-iq/commit/6081a6d6398ef087f598f89748ecc4bff77c0bc3))


### Bug Fixes

* **web,validator:** move to the contract 1.4 Miragon renderer releases ([#352](https://github.com/Miragon/design-iq/issues/352)) ([42659dc](https://github.com/Miragon/design-iq/commit/42659dcad66190f391fb2e6bbc09495df3b0c0ce))
* **web:** drop the key hold for the Miragon notations ([#358](https://github.com/Miragon/design-iq/issues/358)) ([54b2f2b](https://github.com/Miragon/design-iq/commit/54b2f2b112f1e419c75617e772c97f4699455997))
* **web:** route the zoom keys of the BPMN and DMN views through the shared chrome keys ([#351](https://github.com/Miragon/design-iq/issues/351)) ([c4cfac0](https://github.com/Miragon/design-iq/commit/c4cfac074a27c28f6ba233686aa7d034b5c2f65b))

## [5.11.1](https://github.com/Miragon/design-iq/compare/v5.11.0...v5.11.1) (2026-10-25)


### Bug Fixes

* **web:** keep the source's Monaco inside its host at a fractional size ([#344](https://github.com/Miragon/design-iq/issues/344)) ([f0a812b](https://github.com/Miragon/design-iq/commit/f0a812bdc445f8326b4da71cf84f9a277bf38eb5))

## [5.11.0](https://github.com/Miragon/design-iq/compare/v5.10.0...v5.11.0) (2026-10-25)


### Features

* **notations:** show a Team Topology's flows, annotations and title in its model view ([#321](https://github.com/Miragon/design-iq/issues/321)) ([4ea488c](https://github.com/Miragon/design-iq/commit/4ea488cf276c8780f9bcd5ffc2b363d80df8dcf5))
* **web,live-host:** GitHub links into the repository open in designIQ, anchors update the address ([#291](https://github.com/Miragon/design-iq/issues/291)) ([#335](https://github.com/Miragon/design-iq/issues/335)) ([88d4366](https://github.com/Miragon/design-iq/commit/88d43665c5db7a4c0dc81d11102bed4ada2239ca))
* **web,notations:** render GFM footnotes in the Markdown view ([#291](https://github.com/Miragon/design-iq/issues/291)) ([#334](https://github.com/Miragon/design-iq/issues/334)) ([b98b5da](https://github.com/Miragon/design-iq/commit/b98b5da5bff5a8238479a4470087a1626499838a))
* **web:** export a Context Map as Context Mapper CML ([#331](https://github.com/Miragon/design-iq/issues/331)) ([f618ed2](https://github.com/Miragon/design-iq/commit/f618ed2492ec9a3457723f5559623298329f18f2))
* **web:** render GitHub's raw HTML subset in the Markdown view ([#291](https://github.com/Miragon/design-iq/issues/291)) ([#332](https://github.com/Miragon/design-iq/issues/332)) ([db03ae6](https://github.com/Miragon/design-iq/commit/db03ae61b84ddbe9eb8e849cc485415eca379829))


### Bug Fixes

* **live-client:** merge a canvas edit line by line with a peer's change to other lines ([#328](https://github.com/Miragon/design-iq/issues/328)) ([da9fd89](https://github.com/Miragon/design-iq/commit/da9fd893b38018390c3e7525e7870a73919afe28))
* **live-host:** tie a peer's presence to its connection after a reconnect ([#325](https://github.com/Miragon/design-iq/issues/325)) ([144310d](https://github.com/Miragon/design-iq/commit/144310d6146da8adfb0ce97adb351895b6771d59)), closes [#310](https://github.com/Miragon/design-iq/issues/310)
* **notations,web:** read a Mermaid diagram type in every casing mermaid draws ([#323](https://github.com/Miragon/design-iq/issues/323)) ([5159cfb](https://github.com/Miragon/design-iq/commit/5159cfb52538459956006f056fbf1f03d6b43700))
* **web:** draw Mermaid section palettes in CI greys and keep every diagram id unique ([#329](https://github.com/Miragon/design-iq/issues/329)) ([9d8b06b](https://github.com/Miragon/design-iq/commit/9d8b06bda500f2c138234feee5c08d6ad8bf6033))
* **web:** draw the PNG exports' labels in Geist ([#333](https://github.com/Miragon/design-iq/issues/333)) ([ac97868](https://github.com/Miragon/design-iq/commit/ac97868a057c1615a9499d7a908543fa542795fe))
* **web:** hand the canvas the focus after a click on the view switch or the menu ([#330](https://github.com/Miragon/design-iq/issues/330)) ([8daeaef](https://github.com/Miragon/design-iq/commit/8daeaef2e11ee468fbda7e2e72d3f5759e886ff5))
* **web:** keep each Mermaid drawing in one block after a relayout or a redraw ([#343](https://github.com/Miragon/design-iq/issues/343)) ([3017521](https://github.com/Miragon/design-iq/commit/3017521b07ac0ff7c643c0ab75d793d082585a81))
* **web:** keep Monaco's scrollbar and find widget clear of the side panels ([#326](https://github.com/Miragon/design-iq/issues/326)) ([af0d10a](https://github.com/Miragon/design-iq/commit/af0d10aeb716865f3315a53a652f5e44d2447a86))
* **web:** keep the reader's selection, focus and scroll in the Markdown view while others edit ([#327](https://github.com/Miragon/design-iq/issues/327)) ([31ad7c9](https://github.com/Miragon/design-iq/commit/31ad7c91d583794873fc1fcb07a3cb670d2b5cd6))
* **web:** keep wide Mermaid diagrams readable and let them scroll sideways ([#292](https://github.com/Miragon/design-iq/issues/292)) ([#339](https://github.com/Miragon/design-iq/issues/339)) ([6282d3f](https://github.com/Miragon/design-iq/commit/6282d3fd1cb55ac13216309f74bfaf2642a9a105))
* **web:** name the repository search's / key for the US and the German keyboard ([#341](https://github.com/Miragon/design-iq/issues/341)) ([34ada75](https://github.com/Miragon/design-iq/commit/34ada75e64be56aeaa740084a102913c307901f1))
* **web:** step the zoom buttons and keys on the design guide's fixed zoom steps ([#324](https://github.com/Miragon/design-iq/issues/324)) ([8c337c2](https://github.com/Miragon/design-iq/commit/8c337c2ee10d10324088bfa55f638872af541c3a))

## [5.10.0](https://github.com/Miragon/design-iq/compare/v5.9.0...v5.10.0) (2026-10-23)


### Features

* **live-host,web:** todos on every notation but DMN and Value Chain ([#275](https://github.com/Miragon/design-iq/issues/275)) ([#317](https://github.com/Miragon/design-iq/issues/317)) ([c53f1a8](https://github.com/Miragon/design-iq/commit/c53f1a80975939cd02d89b873e2b7e5de0b08a3a))

## [5.9.0](https://github.com/Miragon/design-iq/compare/v5.8.1...v5.9.0) (2026-10-23)


### Features

* **live-host,web:** file todos with the repo's issue templates in the UI and through the agent ([#313](https://github.com/Miragon/design-iq/issues/313)) ([#315](https://github.com/Miragon/design-iq/issues/315)) ([2f574e0](https://github.com/Miragon/design-iq/commit/2f574e029dfe0da615a00c997fbad94f31491ec5))
* **web:** fit every Miragon canvas to the content box its renderer reports (contract 1.3) ([#318](https://github.com/Miragon/design-iq/issues/318)) ([9cbc224](https://github.com/Miragon/design-iq/commit/9cbc224ba47133f16c2ae5cf64adc944a50325f2))

## [5.8.1](https://github.com/Miragon/design-iq/compare/v5.8.0...v5.8.1) (2026-10-23)


### Bug Fixes

* **live-client,web:** repair when the first-ranked writer leaves, and say when the shared text stays unrenderable ([#308](https://github.com/Miragon/design-iq/issues/308)) ([139cc90](https://github.com/Miragon/design-iq/commit/139cc9016c443ce871d3b933ae3f08c0a99f4d78))
* **live-client:** hold a peer's change back while a drag or palette create runs on the canvas ([#307](https://github.com/Miragon/design-iq/issues/307)) ([b7a26eb](https://github.com/Miragon/design-iq/commit/b7a26ebafa840d88188536054eb1ee6423e44c7f))

## [5.8.0](https://github.com/Miragon/design-iq/compare/v5.7.0...v5.8.0) (2026-10-22)


### Features

* **web:** show a Markdown document's repository images, and images from other sites only on the reader's click ([#304](https://github.com/Miragon/design-iq/issues/304)) ([945cbe7](https://github.com/Miragon/design-iq/commit/945cbe78fb5c7f9b2e8827b065a7aebccf75ce0a))


### Bug Fixes

* **web:** draw Mermaid diagrams in a frame that runs and loads nothing ([#306](https://github.com/Miragon/design-iq/issues/306)) ([98004a6](https://github.com/Miragon/design-iq/commit/98004a63ae0ac26805d8d46fa289e7ce1384f942))

## [5.7.0](https://github.com/Miragon/design-iq/compare/v5.6.0...v5.7.0) (2026-10-21)


### Features

* **web:** keyboard zoom, the renderers' menus and the Context Maps legend panel on modeler-shell core ([#280](https://github.com/Miragon/design-iq/issues/280)) ([48ee73f](https://github.com/Miragon/design-iq/commit/48ee73fbdac81fd6c7e1c8870ccb254f31793379))
* **web:** move to the contract 1.2 renderer releases and drop the workarounds ([bcd8868](https://github.com/Miragon/design-iq/commit/bcd88688a513a0cb9dd0e03767b77f1559276c8c))


### Bug Fixes

* **live-client:** repair a shared text that concurrent canvas edits broke ([#277](https://github.com/Miragon/design-iq/issues/277)) ([beb0d5a](https://github.com/Miragon/design-iq/commit/beb0d5afc81448713096f7bc3394adae0e265f63))
* **notations:** move to mermaid 12.2.0 and read diagrams the way it does ([#276](https://github.com/Miragon/design-iq/issues/276)) ([1769822](https://github.com/Miragon/design-iq/commit/17698227453ff669e9c0dfb76d67363cd58431a0))
* refuse a Team Topology interaction without position or size unless the file is version 1 ([bcd8868](https://github.com/Miragon/design-iq/commit/bcd88688a513a0cb9dd0e03767b77f1559276c8c))
* **validator:** report what the Team Topologies 0.12 and Context Maps 0.4 schema models refuse, in their own words ([bcd8868](https://github.com/Miragon/design-iq/commit/bcd88688a513a0cb9dd0e03767b77f1559276c8c))
* **web:** draw Mermaid diagrams with mermaid 12, keeping mermaid 11's look and layout ([6d8c66f](https://github.com/Miragon/design-iq/commit/6d8c66ff287670b424e263f95289f7d3efaa5ae1))
* **web:** fit the Wardley widget to the plot with its axes, clear of the chrome ([bcd8868](https://github.com/Miragon/design-iq/commit/bcd88688a513a0cb9dd0e03767b77f1559276c8c))

## [5.6.0](https://github.com/Miragon/design-iq/compare/v5.5.0...v5.6.0) (2026-10-20)


### Features

* **validator:** check Team Topologies, Context Maps and Value Chain files against their schema models ([#271](https://github.com/Miragon/design-iq/issues/271)) ([096bfd1](https://github.com/Miragon/design-iq/commit/096bfd18e0d43a303d5e8475fb30631bcf823519))
* **web:** mount the Miragon modelers through the modeler-api contract ([#272](https://github.com/Miragon/design-iq/issues/272)) ([529f944](https://github.com/Miragon/design-iq/commit/529f944cfab03fd9cc99c972b01d9514b3e3df30))

## [5.5.0](https://github.com/Miragon/design-iq/compare/v5.4.0...v5.5.0) (2026-10-19)


### Features

* diagrams live in Markdown, the standalone Mermaid notation is withdrawn ([#260](https://github.com/Miragon/design-iq/issues/260)) ([b2130af](https://github.com/Miragon/design-iq/commit/b2130af9669cc611793d3b608aff7a63e65ed903))
* **web:** highlight Mermaid diagrams in the Markdown source ([#262](https://github.com/Miragon/design-iq/issues/262)) ([b7f9b94](https://github.com/Miragon/design-iq/commit/b7f9b94c3c7fdebe0c8aedef74b5666356f072a0))
* **web:** insert a Mermaid diagram from the Markdown editor ([#263](https://github.com/Miragon/design-iq/issues/263)) ([d518d72](https://github.com/Miragon/design-iq/commit/d518d721e8541ceb5b9ce8aedf10440b9639345f))
* **web:** split view for Markdown, source and preview side by side ([#261](https://github.com/Miragon/design-iq/issues/261)) ([206e4d0](https://github.com/Miragon/design-iq/commit/206e4d0c8eb8cacd11026eb9134fee762894f1eb))


### Bug Fixes

* **web:** keep keys from a canvas that is not in front ([#258](https://github.com/Miragon/design-iq/issues/258)) ([55f5f1a](https://github.com/Miragon/design-iq/commit/55f5f1a6b30bc34e0198dd0ae105cb4b48aa3455))

## [5.4.0](https://github.com/Miragon/design-iq/compare/v5.3.0...v5.4.0) (2026-10-18)


### Features

* Mermaid diagrams, viewer and editor ([#256](https://github.com/Miragon/design-iq/issues/256)) ([0ff05ef](https://github.com/Miragon/design-iq/commit/0ff05ef1e8af91285c0fa70d3ab41f46e3e6034a))
* **web:** render Markdown documents in a live read view ([#255](https://github.com/Miragon/design-iq/issues/255)) ([c1540c5](https://github.com/Miragon/design-iq/commit/c1540c556e8fa200bf52a9ff1c3f471e041ac2a9))

## [5.3.0](https://github.com/Miragon/design-iq/compare/v5.2.0...v5.3.0) (2026-10-13)


### Features

* **live-host:** semantic BPMN editing on /mcp with @miragon/bpmn-cli as the engine ([#236](https://github.com/Miragon/design-iq/issues/236)) ([#244](https://github.com/Miragon/design-iq/issues/244)) ([3e34902](https://github.com/Miragon/design-iq/commit/3e34902dbf84ee71de563a8bb4c9ea1b84f4d50b))

## [5.2.0](https://github.com/Miragon/design-iq/compare/v5.1.0...v5.2.0) (2026-10-11)


### Features

* adopt the Miragon corporate identity in light mode ([#238](https://github.com/Miragon/design-iq/issues/238)) ([#240](https://github.com/Miragon/design-iq/issues/240)) ([65fc120](https://github.com/Miragon/design-iq/commit/65fc1207f5913a0e6ee952673dc5010b2a393f6a))
* GitHub-style start page — filter, favorites, recently opened and last change ([#213](https://github.com/Miragon/design-iq/issues/213)) ([#237](https://github.com/Miragon/design-iq/issues/237)) ([6d690ca](https://github.com/Miragon/design-iq/commit/6d690ca40b38055744aea5332496647d7398b5b7))
* rework the MCP-App widget chrome — frameless canvas, corner chrome, menu, sync pill ([#241](https://github.com/Miragon/design-iq/issues/241)) ([3a7de5f](https://github.com/Miragon/design-iq/commit/3a7de5fac19b9b7b705d341c67735377ae4de3c5))

## [5.1.0](https://github.com/Miragon/design-iq/compare/v5.0.0...v5.1.0) (2026-10-04)


### Features

* count live changes and models of every notation — repo cards and VS Code picker ([#234](https://github.com/Miragon/design-iq/issues/234)) ([170c720](https://github.com/Miragon/design-iq/commit/170c720e53eb288848041c38791476fc8e6d3ca5))
* **mcp:** display titles for every tool; notation labels in prose ([#230](https://github.com/Miragon/design-iq/issues/230)) ([07cc044](https://github.com/Miragon/design-iq/commit/07cc044b64e7ee1b1c5c80389e594435be802d44))
* **overview:** count the models of every notation on the repo cards ([#231](https://github.com/Miragon/design-iq/issues/231)) ([b39fa25](https://github.com/Miragon/design-iq/commit/b39fa2516f09788c942cb1ecf34c1140b5aa67ef))


### Bug Fixes

* **notations:** spell notation nouns with their registry labels ([#233](https://github.com/Miragon/design-iq/issues/233)) ([826623f](https://github.com/Miragon/design-iq/commit/826623f5cc8ebafa7f4b59e659ec281062fe4431))

## [5.0.0](https://github.com/Miragon/design-iq/compare/v4.3.1...v5.0.0) (2026-10-04)


### ⚠ BREAKING CHANGES

* the container image is published as ghcr.io/miragon/designiq-live-host only; the npm packages move to @miragon/design-iq-validator and @miragon/design-iq-mcp; session cookies and the Keycloak quickstart ids are renamed (everyone signs in once). See docs/upgrading-to-5.md.

### Features

* rename the product to designIQ ([#226](https://github.com/Miragon/design-iq/issues/226)) ([9dc09cf](https://github.com/Miragon/design-iq/commit/9dc09cf8ca4170d5a3ca178a64c63b76689005d3))

## [4.3.1](https://github.com/Miragon/design-iq/compare/v4.3.0...v4.3.1) (2026-10-03)


### Bug Fixes

* **mcp,validator:** point repository.url at the renamed repo ([#224](https://github.com/Miragon/design-iq/issues/224)) ([bdb479b](https://github.com/Miragon/design-iq/commit/bdb479b6c80e436772cadb7220ffdebcaf85479d))

## [4.3.0](https://github.com/Miragon/bpm-iq/compare/v4.2.0...v4.3.0) (2026-10-02)


### Features

* **notations,live-host,mcp:** read the future designiq names alongside bpmiq ([#222](https://github.com/Miragon/bpm-iq/issues/222)) ([b73cb34](https://github.com/Miragon/bpm-iq/commit/b73cb34ddf9731f79b73a865d96e9fa847911b6b))

## [4.2.0](https://github.com/Miragon/bpm-iq/compare/v4.1.0...v4.2.0) (2026-09-30)


### Features

* **live-host,web:** rename, duplicate and delete models; multi-select in the overview ([#208](https://github.com/Miragon/bpm-iq/issues/208), [#209](https://github.com/Miragon/bpm-iq/issues/209), [#210](https://github.com/Miragon/bpm-iq/issues/210)) ([#215](https://github.com/Miragon/bpm-iq/issues/215)) ([6006ad3](https://github.com/Miragon/bpm-iq/commit/6006ad32e9221cbe7d799a17663aca47d617f397))
* **live-host,web:** the repo overview renders instantly and revalidates in the background ([#212](https://github.com/Miragon/bpm-iq/issues/212)) ([#217](https://github.com/Miragon/bpm-iq/issues/217)) ([2641807](https://github.com/Miragon/bpm-iq/commit/2641807a66dc4e0c9644691faea220d79c990ba0))

## [4.1.0](https://github.com/Miragon/bpm-iq/compare/v4.0.1...v4.1.0) (2026-09-28)


### Features

* **live-host,web:** move models into another folder ([#182](https://github.com/Miragon/bpm-iq/issues/182)) ([#203](https://github.com/Miragon/bpm-iq/issues/203)) ([284fad0](https://github.com/Miragon/bpm-iq/commit/284fad0e3d14760d93bf818e3538cc0fc507b649))
* **live-host,web:** the workspace catches up with main per file ([#185](https://github.com/Miragon/bpm-iq/issues/185)) ([#204](https://github.com/Miragon/bpm-iq/issues/204)) ([bfe3ea8](https://github.com/Miragon/bpm-iq/commit/bfe3ea86191ddbecd96872eac5f6da0ce88a1bb2))
* **web,notations:** Team Topologies modeler 0.8.0 — multi-selection, annotations, in-place label editing ([#206](https://github.com/Miragon/bpm-iq/issues/206)) ([d86a1db](https://github.com/Miragon/bpm-iq/commit/d86a1dbdf5fe4c101767d515108684e2127bce3a))
* **web:** colour BPMN elements from the context pad ([#189](https://github.com/Miragon/bpm-iq/issues/189)) ([#195](https://github.com/Miragon/bpm-iq/issues/195)) ([da9ce76](https://github.com/Miragon/bpm-iq/commit/da9ce76a01f45c7d683393ef731f802f9a85b996))
* **web:** copy & paste sticky notes, keeping size, text and kind ([#187](https://github.com/Miragon/bpm-iq/issues/187)) ([#198](https://github.com/Miragon/bpm-iq/issues/198)) ([54e1266](https://github.com/Miragon/bpm-iq/commit/54e1266068cbe200220896e4fd4b5ad90b8cd73a))
* **web:** groups in the t.BPM workshop palette, named right on creation ([#190](https://github.com/Miragon/bpm-iq/issues/190)) ([#194](https://github.com/Miragon/bpm-iq/issues/194)) ([1b8fdc7](https://github.com/Miragon/bpm-iq/commit/1b8fdc7988f8dc2ff800cf60790dcaa62e5a0012))
* **web:** sticky note text auto-fits the note size ([#188](https://github.com/Miragon/bpm-iq/issues/188)) ([#205](https://github.com/Miragon/bpm-iq/issues/205)) ([607ed8e](https://github.com/Miragon/bpm-iq/commit/607ed8eef38a029e8ee4852f4f58c3c178e6a579))


### Bug Fixes

* **web:** creating a folder stays on the current level ([#181](https://github.com/Miragon/bpm-iq/issues/181)) ([#202](https://github.com/Miragon/bpm-iq/issues/202)) ([538cef4](https://github.com/Miragon/bpm-iq/commit/538cef4e2d2062a037a904f5443f2580a60c1b81))

## [4.0.1](https://github.com/Miragon/bpm-iq/compare/v4.0.0...v4.0.1) (2026-09-14)


### Bug Fixes

* **live-host:** a port-mapped none-mode host syncs again — plus the Docker quickstart and the starter content it exposed ([#178](https://github.com/Miragon/bpm-iq/issues/178)) ([3e0123b](https://github.com/Miragon/bpm-iq/commit/3e0123ba439b162b6c696925e0f6be56d06586f6))

## [4.0.0](https://github.com/Miragon/bpm-iq/compare/v3.10.0...v4.0.0) (2026-09-13)


### ⚠ BREAKING CHANGES

* **live-host:** GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are ignored and /auth/github is gone — the browser login is the OIDC IdP (LIVE_OIDC_*), which LIVE_AUTH=oidc now requires together with a GitHub App connection; a bearer-only host (no LIVE_OIDC_CLIENT_ID) no longer starts.
* **live-host,web,vscode:** LIVE_DEV_TOKEN is refused at startup (use LIVE_AUTH=none); a host without any configured login no longer starts in an implicit no-auth mode — set LIVE_AUTH=none explicitly, or configure the OIDC login. VS Code: the bpmLive.token setting is gone.

### Features

* agent presence — MCP clients show up in the roster and on the canvas ([#167](https://github.com/Miragon/bpm-iq/issues/167)) ([250cf85](https://github.com/Miragon/bpm-iq/commit/250cf857389ce86746b3df88cd841122860fdf7f))
* **deploy,docs:** the Keycloak identity-provider quickstart, verified end to end (ADR 0007, step 3) ([#177](https://github.com/Miragon/bpm-iq/issues/177)) ([75621c6](https://github.com/Miragon/bpm-iq/commit/75621c6f95e3a714fb3ab1c1cbb1ac0c2c8358ac))
* **live-host,vscode,contracts:** editor sign-in and presence for the VS Code extension ([#170](https://github.com/Miragon/bpm-iq/issues/170)) ([4f244ac](https://github.com/Miragon/bpm-iq/commit/4f244ac7bfc11c31079e6f209fb1cdf670090884))
* **live-host,web,vscode:** LIVE_AUTH=none replaces the dev token (ADR 0007, step 1) ([#175](https://github.com/Miragon/bpm-iq/issues/175)) ([a0551e5](https://github.com/Miragon/bpm-iq/commit/a0551e598d76dfdfbb269a57fe231f43eef16c02))
* **live-host:** the IdP is the one login — GitHub OAuth login and stored user tokens retired (ADR 0007, step 2) ([#176](https://github.com/Miragon/bpm-iq/issues/176)) ([953a0a8](https://github.com/Miragon/bpm-iq/commit/953a0a8cfb57f3ea279ef68b4621b4bb7b611a45))
* **vscode:** bind open documents two-way to their room — the M1 sync layer ([#172](https://github.com/Miragon/bpm-iq/issues/172)) ([fd3e688](https://github.com/Miragon/bpm-iq/commit/fd3e688f77111dd5984dd8637931970975b3d46b))
* **vscode:** identity from the host, and sign-in with a pasted session token ([#173](https://github.com/Miragon/bpm-iq/issues/173)) ([5fc779c](https://github.com/Miragon/bpm-iq/commit/5fc779cf2a1a78c8a6c6995520545e394f968280))
* **vscode:** pick the model to open from the host's repositories and models ([#171](https://github.com/Miragon/bpm-iq/issues/171)) ([ce43962](https://github.com/Miragon/bpm-iq/commit/ce43962ed6bc063222e3e60b453c7614d5ccad27))

## [3.10.0](https://github.com/Miragon/bpm-iq/compare/v3.9.0...v3.10.0) (2026-09-07)


### Features

* **live-host:** generic MCP model tools for ANY notation — get/save content, create, validate, ws ticket ([#160](https://github.com/Miragon/bpm-iq/issues/160)) ([9b797ad](https://github.com/Miragon/bpm-iq/commit/9b797ad4e476f66b7af6d2ed3cad3f0b9c7bee03))
* **notations,live-client,web:** mount the Miragon context-maps modeler as an editor plugin ([#162](https://github.com/Miragon/bpm-iq/issues/162)) ([e5a68a9](https://github.com/Miragon/bpm-iq/commit/e5a68a9a881390334bb4738b34696c4ba2b9620b))
* **web,live-host:** MCP-App widget core — one lifecycle, per-notation widgets, generated open_&lt;notation&gt;_modeler tools ([#156](https://github.com/Miragon/bpm-iq/issues/156)) ([#163](https://github.com/Miragon/bpm-iq/issues/163)) ([241dbc5](https://github.com/Miragon/bpm-iq/commit/241dbc5db1af6e1b0c81927c5d3aa85cbd3fe372))
* **web,live-host:** the Context Map modeler widget — open_context_map_modeler on the widget core ([#164](https://github.com/Miragon/bpm-iq/issues/164)) ([d098e01](https://github.com/Miragon/bpm-iq/commit/d098e013ee79200feca53fe7e7b85471162812e3))
* **web:** "Analyse with AI" for every Miragon notation ([#166](https://github.com/Miragon/bpm-iq/issues/166)) ([00d3ecd](https://github.com/Miragon/bpm-iq/commit/00d3ecd9a1a3bbc2278d3f1d0e1c9c41af4cf2df))

## [3.9.0](https://github.com/Miragon/bpm-iq/compare/v3.8.0...v3.9.0) (2026-09-04)


### Features

* **notations,live-client,web:** mount the Miragon event-storming modeler as an editor plugin ([#152](https://github.com/Miragon/bpm-iq/issues/152)) ([1e53dc9](https://github.com/Miragon/bpm-iq/commit/1e53dc9a0bce063641eeb5e508863728e22464fc))
* **web:** redesign the editor toolbar — grouped chrome, overflow menu, Design mode ([#144](https://github.com/Miragon/bpm-iq/issues/144)) ([9c75a49](https://github.com/Miragon/bpm-iq/commit/9c75a49f08502e04f3cbb02da57ad2a7054182e3))


### Bug Fixes

* **web:** don't surface transient ws drops as a dead live document ([#147](https://github.com/Miragon/bpm-iq/issues/147)) ([076b632](https://github.com/Miragon/bpm-iq/commit/076b632a0930f1c4709a0353fd2e47cc85fb87b8))
* **web:** keep the Design switch's knob inside its track ([#148](https://github.com/Miragon/bpm-iq/issues/148)) ([965c0d1](https://github.com/Miragon/bpm-iq/commit/965c0d1f8206e45c0dcfe079676083231f5183ee))
* **web:** scope vendor CSS onto the renderer root, not below it ([#146](https://github.com/Miragon/bpm-iq/issues/146)) ([0f99fe6](https://github.com/Miragon/bpm-iq/commit/0f99fe6d25cf5b44efd8270293dc04d6339e5b9a))

## [3.8.0](https://github.com/Miragon/bpm-iq/compare/v3.7.0...v3.8.0) (2026-08-27)


### Features

* bpmiq:sticky — the t.BPM discussion layer on the BPMN canvas ([#117](https://github.com/Miragon/bpm-iq/issues/117)) ([#141](https://github.com/Miragon/bpm-iq/issues/141)) ([ee77534](https://github.com/Miragon/bpm-iq/commit/ee775347f08b5464205a91c4d9c5b921af2cf133))
* **contracts,live-client,web,live-host:** live canvas cursors + presence ([#115](https://github.com/Miragon/bpm-iq/issues/115)) ([#138](https://github.com/Miragon/bpm-iq/issues/138)) ([0312b48](https://github.com/Miragon/bpm-iq/commit/0312b489a184ba7cfbf02dd6d436e49f9e4b3793))
* **contracts,notations,live-client,live-host,web:** the structured live-doc shape — dark launch ([#137](https://github.com/Miragon/bpm-iq/issues/137)) ([40e76ae](https://github.com/Miragon/bpm-iq/commit/40e76ae8960c5a34e4e2f831891e3c94d9ed64fa))
* cross-notation reference meta-model — typed refs, RepoIndex, one dangling rule, ruleIds ([#122](https://github.com/Miragon/bpm-iq/issues/122)) ([#132](https://github.com/Miragon/bpm-iq/issues/132)) ([d1d7bcc](https://github.com/Miragon/bpm-iq/commit/d1d7bcc6c76683c9379a42993664c3016afd923e))
* **mcp,live-host,notations:** registry-driven MCP tools — get_view, graphHints graph analyses, contribution hooks ([#133](https://github.com/Miragon/bpm-iq/issues/133)) ([b1ff979](https://github.com/Miragon/bpm-iq/commit/b1ff9796542efb271acf09df66855bde98cec97c))
* **notations,contracts,live-host,web:** create models of ANY notation from the platform ([#139](https://github.com/Miragon/bpm-iq/issues/139)) ([#140](https://github.com/Miragon/bpm-iq/issues/140)) ([a202f18](https://github.com/Miragon/bpm-iq/commit/a202f1890c50ccb3fd469573aff4601277ad0fc3))
* **notations,validator,live-host,mcp:** capability slots — data descriptor, deriveView/templateFor dispatch, one checkModel ([#131](https://github.com/Miragon/bpm-iq/issues/131)) ([fee9da0](https://github.com/Miragon/bpm-iq/commit/fee9da0f287cbd3e02165213c5bf8792321e90f3))
* **notations,validator,live-host,web:** registry-driven discovery — every notation becomes visible ([#129](https://github.com/Miragon/bpm-iq/issues/129)) ([511cbb0](https://github.com/Miragon/bpm-iq/commit/511cbb0c730631e2e309ea0cedbb8d4291f01e2d))
* **web,contracts:** editor plugin registry — lazy per-notation engines replace the isBpmn/isDmn branches ([#134](https://github.com/Miragon/bpm-iq/issues/134)) ([b5fde28](https://github.com/Miragon/bpm-iq/commit/b5fde28290452e1eafa71b2db6ca737bfd4f9a8b))
* **web,live-client:** mount the Miragon wardley + team-topologies modelers as editor plugins ([#135](https://github.com/Miragon/bpm-iq/issues/135)) ([eb00784](https://github.com/Miragon/bpm-iq/commit/eb007849727910dd320eb108012ff29141ea5a60))
* **web:** the t.BPM workshop mode — reduced suitcase palette + moderation panel ([#54](https://github.com/Miragon/bpm-iq/issues/54)) ([#142](https://github.com/Miragon/bpm-iq/issues/142)) ([1482269](https://github.com/Miragon/bpm-iq/commit/148226994da2517947052e8eb707bb2c4e7c0607))

## [3.7.0](https://github.com/Miragon/bpm-iq/compare/v3.6.0...v3.7.0) (2026-08-19)


### Features

* **web,live-host:** "Open in bpmiq" — deep-link a widget model into the web modeler ([#106](https://github.com/Miragon/bpm-iq/issues/106)) ([ecb01fd](https://github.com/Miragon/bpm-iq/commit/ecb01fd17ba0c64861fead9c30d3e8b3cb878d7f))


### Bug Fixes

* **live-host:** persist seeds eagerly and flush on SIGHUP so re-seeded live docs cannot duplicate ([#107](https://github.com/Miragon/bpm-iq/issues/107)) ([94b77ff](https://github.com/Miragon/bpm-iq/commit/94b77ff7ce4e384bdd6430e25dadde0be2ada812)), closes [#103](https://github.com/Miragon/bpm-iq/issues/103)

## [3.6.0](https://github.com/Miragon/bpm-iq/compare/v3.5.1...v3.6.0) (2026-08-19)


### Features

* **web:** "Analyse with AI" — deep-link a model into a Claude or ChatGPT chat ([#104](https://github.com/Miragon/bpm-iq/issues/104)) ([8977ae1](https://github.com/Miragon/bpm-iq/commit/8977ae18742ce7244feb1ceab4e6ec7c4ba3ed4e))


### Bug Fixes

* **web:** every decision-table input is optional, and the table gets an inset ([#101](https://github.com/Miragon/bpm-iq/issues/101)) ([2cf94e1](https://github.com/Miragon/bpm-iq/commit/2cf94e155bdbf5eaf50a72fc002a3bb163c908ab))

## [3.5.1](https://github.com/Miragon/bpm-iq/compare/v3.5.0...v3.5.1) (2026-08-17)


### Bug Fixes

* **web:** the favicon comet flies level, like miragon.io's own ([#99](https://github.com/Miragon/bpm-iq/issues/99)) ([b03cd39](https://github.com/Miragon/bpm-iq/commit/b03cd39680ba8d0d81627edd4795f9c8782b208c))

## [3.5.0](https://github.com/Miragon/bpm-iq/compare/v3.4.0...v3.5.0) (2026-08-17)


### Features

* **web:** the Miragon comet in the header, the widget toolbars and the favicon ([#97](https://github.com/Miragon/bpm-iq/issues/97)) ([8828d57](https://github.com/Miragon/bpm-iq/commit/8828d579e9afc69edb0950e4ebcce2bd9732cc4d))

## [3.4.0](https://github.com/Miragon/bpm-iq/compare/v3.3.0...v3.4.0) (2026-08-17)


### Features

* dedup L-tier — the ModelKind collapse, and repos that count decisions ([#95](https://github.com/Miragon/bpm-iq/issues/95)) ([789a349](https://github.com/Miragon/bpm-iq/commit/789a3494cc9124fe51fc910c1c2cbf34ea5a23a5))


### Bug Fixes

* dedup M-tier (2) — trusted-anchor todos, widget save-button latch, tracker vocabulary, panel rule ([#90](https://github.com/Miragon/bpm-iq/issues/90)) ([695b3ce](https://github.com/Miragon/bpm-iq/commit/695b3ce2cc7cbd4a52896cd123eaf730553f69fb))
* **live-host,web:** close the three review findings on the ModelKind collapse ([#95](https://github.com/Miragon/bpm-iq/issues/95)) ([#96](https://github.com/Miragon/bpm-iq/issues/96)) ([270ee21](https://github.com/Miragon/bpm-iq/commit/270ee2130a114ed3525c2a763f003c780b3bda2c))

## [3.3.0](https://github.com/Miragon/bpm-iq/compare/v3.2.0...v3.3.0) (2026-08-15)


### Features

* dedup M-tier — mcp-kit, tool factories, discovery resolution, MCP audit trail, shared web view-models ([#89](https://github.com/Miragon/bpm-iq/issues/89)) ([93c0b49](https://github.com/Miragon/bpm-iq/commit/93c0b49a5ab8844657a8b8a2938815897d7db345))
* simulate, analyse and test DMN decisions ([#83](https://github.com/Miragon/bpm-iq/issues/83)) ([2f2b825](https://github.com/Miragon/bpm-iq/commit/2f2b825ec56ee2e485dce82a378915a25d768ca7))


### Bug Fixes

* dedup S-tier — dead-on-arrival live-host image, MCP entry hardening, decision-link integrity ([#88](https://github.com/Miragon/bpm-iq/issues/88)) ([a69f13c](https://github.com/Miragon/bpm-iq/commit/a69f13cc46fb3b28373dd79401284322fd0a10ff))

## [3.2.0](https://github.com/Miragon/bpm-iq/compare/v3.1.0...v3.2.0) (2026-08-05)


### Features

* **live-host:** embedded BPMN modeler as an MCP App, and a resource server exact-match clients can reach ([#76](https://github.com/Miragon/bpm-iq/issues/76)) ([a2f4877](https://github.com/Miragon/bpm-iq/commit/a2f487767a458bbea5952f2053f615a2552b7154))
* **live-host:** live co-editing in the MCP-App modeler via single-use ws tickets ([#79](https://github.com/Miragon/bpm-iq/issues/79)) ([20fd8d5](https://github.com/Miragon/bpm-iq/commit/20fd8d53a1c4e26e36fe3344047e53399e2fbfff))
* **live-host:** todos as MCP tools and a todo panel in the modeler widget ([#80](https://github.com/Miragon/bpm-iq/issues/80)) ([3e6054f](https://github.com/Miragon/bpm-iq/commit/3e6054f224484548935cc86cb10f07f3376f3605))

## [3.1.0](https://github.com/Miragon/bpm-iq/compare/v3.0.1...v3.1.0) (2026-07-29)


### Features

* **live-host:** cross-tenant OIDC login asks the platform to rescope to THIS tenant ([#71](https://github.com/Miragon/bpm-iq/issues/71)) ([3f7fa05](https://github.com/Miragon/bpm-iq/commit/3f7fa05fcabf362b6bb32d43841d9d3359d3148e))


### Bug Fixes

* **build:** copy live-client into the runtime stage too — the install-layer fix alone left a dangling symlink ([#70](https://github.com/Miragon/bpm-iq/issues/70)) ([a4c6564](https://github.com/Miragon/bpm-iq/commit/a4c65648535192dc3c94d3ad205a94921cddba3d))
* **build:** live-client manifest missing from the image install layer ([#68](https://github.com/Miragon/bpm-iq/issues/68)) ([84ecac8](https://github.com/Miragon/bpm-iq/commit/84ecac87292426ea8f09eed90ca9fea249bcd72f))

## [3.0.1](https://github.com/Miragon/bpm-iq/compare/v3.0.0...v3.0.1) (2026-07-28)


### Bug Fixes

* **build:** install Corepack explicitly on Node 26 base image ([#66](https://github.com/Miragon/bpm-iq/issues/66)) ([553dab9](https://github.com/Miragon/bpm-iq/commit/553dab966a44e76dfe07bb1a6ee73ad37feccb4f))

## [3.0.0](https://github.com/Miragon/bpm-iq/compare/v2.3.0...v3.0.0) (2026-07-28)


### ⚠ BREAKING CHANGES

* **live-host:** HANDOFF_SECRET and POST /auth/handoff no longer exist; cell deployments authenticate browsers via LIVE_OIDC_CLIENT_ID (browser SSO).

### Features

* **live-host:** browser SSO — interactive OIDC login on the resource-server contract ([#64](https://github.com/Miragon/bpm-iq/issues/64)) ([b88d48f](https://github.com/Miragon/bpm-iq/commit/b88d48f0289bb6989665113a3ac43e4491a8b08a))
* **live-host:** enforce the tenant claim on OIDC tokens in cell mode ([#63](https://github.com/Miragon/bpm-iq/issues/63)) ([948e9d3](https://github.com/Miragon/bpm-iq/commit/948e9d352f04d2aa3c4ece2a45771a7ce831beb4))
* **live-host:** in-process /mcp, REST content routes, OIDC resource-server auth ([#60](https://github.com/Miragon/bpm-iq/issues/60)) ([c4c91f4](https://github.com/Miragon/bpm-iq/commit/c4c91f4bcc8b7c23da2ce68c574f5d9a83d7c265))


### Code Refactoring

* **live-host:** remove the handoff login — cells authenticate browsers via OIDC ([#65](https://github.com/Miragon/bpm-iq/issues/65)) ([46bfdb5](https://github.com/Miragon/bpm-iq/commit/46bfdb5953bd0523988e57b3057e11106d75bc63))

## [2.3.0](https://github.com/Miragon/bpm-iq/compare/v2.2.0...v2.3.0) (2026-07-17)


### Features

* hide create/release actions when a repo has no bpmiq.yml ([#53](https://github.com/Miragon/bpm-iq/issues/53)) ([34546dd](https://github.com/Miragon/bpm-iq/commit/34546dd67f85a1655681ac8cca03b42ea4b7d98f))
* visual dmn-js editor for .dmn artifacts in the web client ([#51](https://github.com/Miragon/bpm-iq/issues/51)) ([d31ce72](https://github.com/Miragon/bpm-iq/commit/d31ce728b1ac33eab97abdc524ab9b45c9b987ec))

## [2.2.0](https://github.com/Miragon/bpm-iq/compare/v2.1.0...v2.2.0) (2026-07-17)


### Features

* folder tree, create-folder and create-process in the repository view ([#50](https://github.com/Miragon/bpm-iq/issues/50)) ([d61b466](https://github.com/Miragon/bpm-iq/commit/d61b466dc536090b78fd1005f55d430d793b0881))
* load latest from main in the repository view ([#48](https://github.com/Miragon/bpm-iq/issues/48)) ([67310d8](https://github.com/Miragon/bpm-iq/commit/67310d89b72eb929364371cbfc8533d09848a8cb))

## [2.1.0](https://github.com/Miragon/bpm-iq/compare/v2.0.0...v2.1.0) (2026-07-17)


### Features

* **web:** show a repository's processes as a sortable table ([#42](https://github.com/Miragon/bpm-iq/issues/42)) ([70d185e](https://github.com/Miragon/bpm-iq/commit/70d185eaa101b87c36e4508a2c7133f193d099d2))


### Bug Fixes

* authenticate the release upstream-guard fetch ([#41](https://github.com/Miragon/bpm-iq/issues/41)) ([219a716](https://github.com/Miragon/bpm-iq/commit/219a716cbffdc8352092b6a6d617ecd595b5c911))
* **web:** pin @tanstack/react-table to an exact version ([#47](https://github.com/Miragon/bpm-iq/issues/47)) ([f1f6bf4](https://github.com/Miragon/bpm-iq/commit/f1f6bf44e7ba99a10131056d1abde161e74de896))

## [2.0.0](https://github.com/Miragon/bpm-iq/compare/v1.0.0...v2.0.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* minimal bpmiq.yml content contract + slim platform ([#36](https://github.com/Miragon/bpm-iq/issues/36))

### Features

* file history panel — compare & restore against the default branch ([#37](https://github.com/Miragon/bpm-iq/issues/37)) ([2cab2c2](https://github.com/Miragon/bpm-iq/commit/2cab2c26fc6c0138cf6bd001fa4baaefe21ab99f))
* minimal bpmiq.yml content contract + slim platform ([#36](https://github.com/Miragon/bpm-iq/issues/36)) ([2fbb4c2](https://github.com/Miragon/bpm-iq/commit/2fbb4c264eccc0e10163b6fc783c9a43f6aa246b))
* model-anchored todos as issues in the customer's tracker ([#26](https://github.com/Miragon/bpm-iq/issues/26)) ([cd3c07c](https://github.com/Miragon/bpm-iq/commit/cd3c07c742b94cf54a605a35af17569b1d53fefe))
* todos phase 2 — deep links, close from canvas, manual form, MCP tool ([#27](https://github.com/Miragon/bpm-iq/issues/27)) ([22f90f4](https://github.com/Miragon/bpm-iq/commit/22f90f4eb3a79d341843426b1e50c29c66c41010))
* **web:** subtle design.miragon.ai link in the header ([#30](https://github.com/Miragon/bpm-iq/issues/30)) ([8a39783](https://github.com/Miragon/bpm-iq/commit/8a39783a3ad8306df6fb05dd82d2a35aa6a25462))


### Bug Fixes

* drop stale process-documentation manifest from the image build ([#39](https://github.com/Miragon/bpm-iq/issues/39)) ([2de15f3](https://github.com/Miragon/bpm-iq/commit/2de15f38a2965017a33f9d7d25486e60820e606e))

## [1.0.0](https://github.com/Miragon/bpm-iq/compare/bpmiq-v0.2.0...bpmiq-v1.0.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* minimal bpmiq.yml content contract + slim platform ([#36](https://github.com/Miragon/bpm-iq/issues/36))

### Features

* file history panel — compare & restore against the default branch ([#37](https://github.com/Miragon/bpm-iq/issues/37)) ([2cab2c2](https://github.com/Miragon/bpm-iq/commit/2cab2c26fc6c0138cf6bd001fa4baaefe21ab99f))
* minimal bpmiq.yml content contract + slim platform ([#36](https://github.com/Miragon/bpm-iq/issues/36)) ([2fbb4c2](https://github.com/Miragon/bpm-iq/commit/2fbb4c264eccc0e10163b6fc783c9a43f6aa246b))
* **web:** subtle design.miragon.ai link in the header ([#30](https://github.com/Miragon/bpm-iq/issues/30)) ([8a39783](https://github.com/Miragon/bpm-iq/commit/8a39783a3ad8306df6fb05dd82d2a35aa6a25462))

## [0.2.0](https://github.com/Miragon/bpm-iq/compare/bpmiq-v0.1.0...bpmiq-v0.2.0) (2026-07-16)


### Features

* model-anchored todos as issues in the customer's tracker ([#26](https://github.com/Miragon/bpm-iq/issues/26)) ([cd3c07c](https://github.com/Miragon/bpm-iq/commit/cd3c07c742b94cf54a605a35af17569b1d53fefe))
* todos phase 2 — deep links, close from canvas, manual form, MCP tool ([#27](https://github.com/Miragon/bpm-iq/issues/27)) ([22f90f4](https://github.com/Miragon/bpm-iq/commit/22f90f4eb3a79d341843426b1e50c29c66c41010))
