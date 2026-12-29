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

// Cases below came from reviews that tried to make the tool claim a pass that never happened.
const E = edit("src/a.ts");
test("a command moved to the background is unclear", () =>
  assert.equal(v(E, sh("npm test", "Command did not complete within its 120s timeout and was moved to the background (ID: b12).")), "partly"));
test("a narrower pass does not clear an earlier failure", () => {
  const fail = sh("npm test", "Tests  3 failed | 9 passed (12)", true);
  assert.equal(v(E, fail, sh("npx vitest run src/b.test.ts", "Tests  2 passed (2)")), "partly");
  assert.equal(v(E, fail, sh("npm test 2>&1 | tail -5", "Tests  12 passed (12)")), "checked");
});
test("a filter can cut the failure out of the output", () => {
  assert.equal(v(E, sh("npx mocha 2>&1 | grep passing", "  11 passing (2s)")), "partly");
  assert.equal(v(E, sh("go test ./... 2>&1 | head -3", "ok  \tshop/cart\t0.012s\n--- FAIL: TestPrice (0.00s)")), "failed");
});
test("exit code 0 without any test is not a pass", () => {
  assert.equal(v(E, sh("npx playwright test --list", "Total: 1 test in 1 file")), "unchecked");
  assert.equal(v(E, sh("cargo test --no-run", "Finished")), "unchecked");
  assert.equal(v(E, sh("go test ./...", "?   \tshop/cart\t[no test files]")), "partly");
  assert.equal(v(E, sh("cargo test", "running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored")), "partly");
  assert.equal(v(E, sh("git diff --quiet || npm test", "")), "partly");
});
test("other errors are not blamed on the tests", () => {
  const pass = "Tests  12 passed (12)";
  assert.equal(v(E, sh("npm test && git push", pass + "\n ! [rejected] main -> main (fetch first)", true)), "partly");
  assert.equal(v(E, sh("npm test", pass), sh("npm test", "The user doesn't want to proceed with this tool use.", true)), "checked");
  assert.equal(v(E, sh("npm test 2>&1 | tail -20", " ✓ shows 2 errors on an empty form\n" + pass)), "checked");
});
test("a failure summary outranks a clean exit", () =>
  assert.equal(v(E, sh("npm test", "# tests 2\n# pass 1\n# fail 1")), "failed"));
test("a filter's own exit code is not the test result", () => {
  assert.equal(v(E, sh("node --test x.cjs | grep '^# pass'", "# pass 1")), "partly");
  assert.equal(v(E, sh("node --test x.cjs | grep 'not ok'", "", true)), "partly");
});
test("a test that never started is unclear", () => {
  assert.equal(v(E, sh("test -f package.json || npm test", "")), "partly");
  assert.equal(v(E, sh("cd missing && npm test", "cd: missing: No such file or directory", true)), "partly");
  assert.equal(v(E, sh("node --test", "# pass 0\n# skipped 1")), "partly");
});
test("passing tests and failing lint are reported separately", () => {
  const r = run(E, sh("npm test", "12 passed"), sh("npm run lint", "1 error", true));
  assert.equal(r.verdict, "failed"); assert.equal(r.files[0].tested, true);
  assert.match(r.files[0].note, /lint/);
});
test("grep -v can remove the failures", () =>
  assert.equal(v(E, sh("npx mocha | grep -v failing", "  11 passing (2s)")), "partly"));
test("the same command in another folder or with other settings is a different run", () => {
  const no = (c) => sh(c, "1 failed", true), yes = (c) => sh(c, "4 passed");
  assert.equal(v(E, no("cd api && npm test"), yes("cd web && npm test")), "partly");
  assert.equal(v(E, no("CI=1 npm test"), yes("CI=0 npm test")), "partly");
  assert.equal(v(E, no("cd api && npm test"), yes("cd api && npm test 2>&1 | tail -5")), "checked");
});
test("passing tests with a missed coverage limit are not a clean pass", () =>
  assert.equal(v(E, sh("set -o pipefail; npm test | cat", "12 passed\nERROR: Coverage for lines (71%) does not meet threshold (80%)", true)), "partly"));
