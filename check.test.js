const test = require("node:test"), assert = require("node:assert");
const { analyse, findChecks } = require("./check.js");
const { out, call, edit, sh } = require("./samples/make.js");
const run = (...steps) => analyse(steps.flat().map((r) => JSON.stringify(r)).join("\n"));
const v = (...s) => run(...s).verdict;
const kinds = (c) => findChecks(c).map((x) => x.kind + (x.masked ? "?" : "")).join();

test("example sessions give the verdict they are named for", () => {
  assert.equal(analyse(out.checked).verdict, "checked");
  assert.equal(analyse(out.partly).verdict, "partly");
  assert.equal(analyse(out.hidden).verdict, "failed");
});
test("a change after the tests is not checked", () => {
  assert.equal(v(sh("pytest", "4 passed"), edit("a.py")), "unchecked");
  assert.equal(v(edit("a.py"), sh("pytest", "4 passed")), "checked");
});
test("a pass followed by a failure is a failure", () =>
  assert.equal(v(edit("a.py"), sh("pytest", "4 passed"), sh("pytest", "1 failed", true)), "failed"));
test("a failure fixed by a later run counts as checked", () =>
  assert.equal(v(edit("a.py"), sh("pytest", "1 failed", true), edit("a.py"), sh("pytest", "4 passed")), "checked"));
test("a pipe hides the exit code, so the output decides", () => {
  assert.equal(v(edit("a.py"), sh("pytest | tail -3", "1 failed, 3 passed")), "failed");
  assert.equal(v(edit("a.py"), sh("pytest | tail -3", "4 passed")), "checked");
  assert.equal(v(edit("a.py"), sh("pytest > log.txt || true", "")), "partly");
});
test("masking rules", () => {
  assert.equal(kinds("npm test"), "test");
  assert.equal(kinds("cd app && CI=1 npm test 2>&1"), "test");
  assert.equal(kinds("npm test; echo done"), "test?");
  assert.equal(kinds("npm test | tail"), "test?");
  assert.equal(kinds("set -o pipefail; npm test | tail"), "test");
  assert.equal(kinds("npm test && npm run build"), "test,build");
});
test("mentioning a test is not running one", () => {
  for (const c of ['git commit -m "npm test passes"', "echo 'pytest'", "grep -r 'npm test' .", "cat <<'EOF' > ci.sh\nnpm test\nEOF", "# npm test", "npm testify", "ls jest.config.js", "vitest --version"])
    assert.equal(kinds(c), "", c);
});
test("common runners are recognised", () => {
  for (const c of ["npx vitest run", "uv run pytest -q", "python3 -m unittest", "node --test", "go test ./...", "cargo test", "pnpm test:unit", "make test", "bun test", "npm run test -- --run"])
    assert.equal(kinds(c), "test", c);
});
test("no tests found is not a pass", () => assert.equal(v(edit("a.py"), sh("pytest", "no tests ran in 0.01s")), "partly"));
test("background runs are unclear", () => assert.equal(v(edit("a.py"), call("Bash", { command: "pytest", run_in_background: true }, "started")), "partly"));
test("a refused edit changes nothing", () => assert.equal(v(call("Edit", { file_path: "/x/a.py" }, "denied", true)), "nothing"));
test("docs do not need checks", () => assert.equal(v(edit("README.md")), "nothing"));
test("damaged lines are counted, not fatal", () => {
  const r = analyse(out.checked + '{"type":"assis');
  assert.equal(r.verdict, "checked"); assert.equal(r.bad, 1);
});
test("other files are rejected", () => { assert.equal(analyse("hello").verdict, "invalid"); assert.equal(analyse("").verdict, "invalid"); });
test("shell edits are reported", () => {
  assert.equal(run(sh("sed -i '' s/a/b/ x.ts")).shell.length, 1);
  assert.equal(run(sh("npm test 2>&1 >/dev/null")).shell.length, 0);
});
