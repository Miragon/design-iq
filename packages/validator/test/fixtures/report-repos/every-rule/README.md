# every-rule

A content repository whose models are broken on purpose: together they trigger every rule the
validator emits on a model, and with `--decisions` the decision gate's rules, but for the ones
`NOT_IN_A_GOLDEN` in test/rule-ids.test.ts names, each with why. The CLI's report on it is pinned
in `../../cli-report/` (test/cli-report.test.ts).
