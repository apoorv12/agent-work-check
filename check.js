// Reads a Claude Code session (.jsonl) and answers one question:
// after the agent's last change to each code file, did a check actually pass?
// No dependencies. Runs in the browser and in Node (for the tests).
(function (root) {
  const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
  const NOT_CODE = /\.(md|mdx|txt|rst|pdf|png|jpe?g|gif|webp|svg|csv)$/i;

  const RUN = "(?:(?:npx|bunx|pnpx|uv run|uvx|poetry run|pipenv run|pnpm exec|yarn exec|bundle exec)\\s+(?:-\\S+\\s+)*)?";
  const PM = "(?:npm|pnpm|yarn|bun)\\s+(?:-\\S+\\s+)*(?:run\\s+|run-script\\s+)?";
  const KINDS = [
    ["test", new RegExp("^(?:" + PM + "(?:test(?:[:-][\\w:-]+)?|t)(?![\\w-])|" + RUN +
      "(?:vitest|jest|mocha|ava|pytest|py\\.test|playwright test|cypress run|rspec|phpunit|tox|nox)(?![\\w.-])|" +
      RUN + "python[\\d.]*\\s+(?:-\\w\\s+)*-m\\s+(?:pytest|unittest)|" +
      "node\\s+(?:\\S+\\s+)*--test(?![\\w-])|deno test|go test|cargo (?:test|nextest)|dotnet test|swift test|mix test|make (?:test|check)(?![\\w-])|(?:\\./)?(?:gradlew|gradle|mvnw?)\\s+(?:\\S+\\s+)*(?:test|verify)(?![\\w-]))")],
    ["type check", new RegExp("^(?:" + PM + "(?:typecheck|type-check|tsc)(?![\\w-])|" + RUN + "(?:tsc|vue-tsc|mypy|pyright|basedpyright)(?![\\w.-])|cargo check|go vet)")],
    ["lint", new RegExp("^(?:" + PM + "lint(?:[:-][\\w:-]+)?(?![\\w-])|" + RUN + "(?:eslint|biome (?:check|lint|ci)|ruff check|flake8|pylint|oxlint)(?![\\w.-])|cargo clippy|golangci-lint)")],
    ["build", new RegExp("^(?:" + PM + "build(?:[:-][\\w:-]+)?(?![\\w-])|" + RUN + "(?:vite|next|astro|webpack) build|cargo build|go build|make build|dotnet build|swift build)")],
  ];

  // Splits a shell command at && || ; | & and new lines, ignoring quotes and heredoc bodies.
  // Without this, `git commit -m "run npm test"` would count as a test run.
  function splitCommand(command) {
    const src = command
      .replace(/\\\n/g, " ")
      .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "$3");
    const parts = [];
    let text = "", quote = null;
    const push = (op) => { parts.push({ text: text.trim(), next: op }); text = ""; };
    for (let i = 0; i < src.length; i++) {
      const c = src[i], two = src.slice(i, i + 2);
      if (quote) {
        text += c;
        if (c === "\\" && quote === '"') text += src[++i] ?? "";
        else if (c === quote) quote = null;
      } else if (c === "\\") { text += c + (src[++i] ?? ""); }
      else if (c === "'" || c === '"') { quote = c; text += c; }
      else if (c === "#" && (i === 0 || /\s/.test(src[i - 1]))) { while (i + 1 < src.length && src[i + 1] !== "\n") i++; }
      else if (two === "&&" || two === "||") { push(two); i++; }
      else if (two === "|&") { push("|"); i++; }
      else if (c === "&" && (src[i - 1] === ">" || src[i + 1] === ">")) text += c;
      else if (c === ";" || c === "|" || c === "&" || c === "\n") push(c);
      else text += c;
    }
    push(null);
    return parts.filter((p) => p.text);
  }

  const bare = (s) => s.replace(/^[({\s]+/, "")
    .replace(/^(?:(?:env\s+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "")
    .replace(/^(?:time|command|nice|timeout\s+\S+)\s+/, "");

  // Finds checks in a command, and whether the command's exit code can be trusted for each one.
  // `npm test | tail` exits 0 even when the tests fail, because the shell reports tail's result.
  function findChecks(command) {
    const parts = splitCommand(command);
    const pipefail = parts.some((p) => /^set\s+.*pipefail/.test(p.text));
    const errexit = parts.some((p) => /^set\s+-\w*e/.test(p.text));
    const found = [];
    parts.forEach((p, i) => {
      const text = bare(p.text);
      const kind = KINDS.find(([, re]) => re.test(text));
      if (!kind || /\bvitest list\b/.test(text) || /\s(?:--version|--help|--listTests|--collect-only|--co|--list|--no-run)(?:\s|$)/.test(text)) return;
      const rest = parts.slice(i).map((q) => q.next).filter(Boolean);
      const masked = rest.some((op) => !(op === "&&" || (op === "|" && pipefail) || ((op === ";" || op === "\n") && errexit)));
      let j = i; const pipe = [];
      while (parts[j].next === "|" && parts[j + 1]) pipe.push(parts[++j].text);
      const cut = pipe.some((t) => /^(?:head|awk|sed)\b/.test(t) || (/^(?:e?grep|rg)\b/.test(t) && (!/fail/i.test(t) || /\s(?:-[a-zA-Z]*v|--invert-match)/.test(t))));
      const skippable = i > 0 && parts[i - 1].next === "||";
      const place = parts.slice(0, i).filter((q) => /^(?:cd|pushd|export)\s/.test(bare(q.text))).map((q) => q.text);
      found.push({ kind: kind[0], text, where: [...place, p.text].join(" && "), masked: masked || skippable, cut, preceded: i > 0, followed: i < parts.length - 1 });
    });
    return found;
  }

  const FAILED = /\b[1-9]\d* (?:failed|failing|failures?|errors?)\b|^\s*(?:--- )?FAIL(?:ED)?\b|^(?:#|ℹ) fail [1-9]|error TS\d+|test result: FAILED|failures=[1-9]/m;
  const PASSED = /\b[1-9]\d* (?:passed|passing)\b|^(?:#|ℹ) pass [1-9]|^OK\b|test result: ok\. [1-9]|^ok\s+\S+\s+[\d.(]|\bFound 0 errors\b/m;
  const FAIL_SUMMARY = /^\s*Tests:?\s.*\b[1-9]\d* failed|^(?:=+ )?.*\b[1-9]\d* failed\b.*\bin [\d.]+m?s|^\s*[1-9]\d* failing\b|^(?:#|ℹ) fail [1-9]|test result: FAILED|^\s*--- FAIL/m;
  const EMPTY = /\[no test files\]|^running 0 tests|^(?:#|ℹ) pass 0\b/m;
  const NOTHING_RAN = /no tests ran|no tests? (?:files? )?found|\bran 0 tests\b|collected 0 items|^(?:#|ℹ) tests 0\b/im;

  function outcome(check, result, background) {
    if (background || (result && /^Command (?:running in background|did not complete within .* moved to the background|was (?:moved to the background|manually backgrounded))/m.test(result.text))) return ["unclear", "It ran in the background, so this file doesn't show how it ended."];
    if (!result) return ["unclear", "The session has no result for this command."];
    const text = result.text, clean = text.replace(/^\s*(?:✓|✔|√|ok \d+ ).*$/gm, ""); // a passing test may be named "shows 2 errors"
    const passed = PASSED.test(text) && !check.cut;
    if (check.kind === "test" && (NOTHING_RAN.test(text) || (EMPTY.test(text) && !PASSED.test(text)))) return ["unclear", "The command ran, but it found no tests."];
    // Some npm scripts swallow failures, so a failure summary outranks a clean exit.
    if (FAIL_SUMMARY.test(clean)) return ["failed", result.error ? "The command failed." : "The command reported success, but its output shows failures."];
    if (result.error && check.followed && passed) return ["unclear", "The output shows a pass, but part of this command failed."];
    if (!check.masked && !result.error) return ["passed", "The command succeeded."];
    if (!check.masked && !check.preceded && !check.followed) return ["failed", "The command failed."];
    if (FAILED.test(clean)) return ["failed", result.error ? "The command failed." : "The command reported success, but its output shows failures."];
    if (result.error && !check.masked) return ["unclear", "Part of this command failed, but the output doesn't show which part."];
    if (passed) return ["passed", "The exit code was hidden, but the output shows a pass."];
    return ["unclear", "The way the command was written hides whether it failed."];
  }

  const SHELL_WRITE = /^(?:sed\s+(?:-\S+\s+)*-i|perl\s+-\S*i|git (?:apply|checkout|restore|reset|stash|merge|rebase|pull)\b|patch\b|mv\b|cp\b|rm\b)|(?:^|[^>&\d])>{1,2}\s*(?!&|\/dev\/)[\w./~"'$-]/;

  function analyse(jsonl) {
    const results = new Map(), calls = [], seen = new Set();
    let bad = 0, rows = 0, cwd = "";
    for (const line of jsonl.split("\n")) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { bad++; continue; }
      if (!row || (row.type !== "assistant" && row.type !== "user")) continue;
      rows++;
      cwd = cwd || row.cwd || "";
      const content = row.message && row.message.content;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (b.type === "tool_use" && !seen.has(b.id)) { seen.add(b.id); calls.push({ ...b, cwd: row.cwd }); }
        if (b.type === "tool_result") {
          const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join("\n");
          results.set(b.tool_use_id, { error: !!b.is_error, text });
        }
      }
    }
    if (!rows) return { verdict: "invalid", files: [], events: [], bad };

    const short = (p) => (cwd && p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : p);
    const events = [], shell = [];
    for (const c of calls) {
      const input = c.input || {}, result = results.get(c.id);
      if (EDIT_TOOLS.has(c.name)) {
        const path = input.file_path || input.notebook_path;
        // An edit that was refused or failed changed nothing.
        if (path && result && !result.error) events.push({ type: "edit", path: short(path), code: !NOT_CODE.test(path) });
      } else if (c.name === "Bash" && typeof input.command === "string") {
        const denied = result && result.error && /^(?:The user doesn't want to proceed|Permission for this (?:action|command)|PreToolUse:\S+ hook error|<tool_use_error>)/.test(result.text);
        if (denied) continue;
        for (const check of findChecks(input.command)) {
          const [status, why] = outcome(check, result, input.run_in_background);
          events.push({ type: "check", kind: check.kind, ran: (c.cwd || "") + ": " + check.where.replace(/\s*\d?>&?\s*\S+/g, "").trim(), command: check.masked ? input.command.trim() : check.text, status, why });
        }
        for (const p of splitCommand(input.command)) {
          const t = p.text.replace(/"[^"]*"|'[^']*'/g, "''");
          if (SHELL_WRITE.test(bare(t))) { shell.push(p.text); break; }
        }
      }
    }

    const last = new Map();
    events.forEach((e, i) => { if (e.type === "edit") last.set(e.path, { path: e.path, code: e.code, at: i, edits: (last.get(e.path)?.edits || 0) + 1 }); });
    const files = [...last.values()].map((f) => {
      if (!f.code) return { ...f, state: "skipped", note: "Not code, so no check is expected." };
      const after = events.slice(f.at + 1).filter((e) => e.type === "check");
      // Only the newest run of each kind matters: a pass followed by a failure is a failure.
      const newest = (k) => after.filter((e) => e.kind === k).pop();
      const test = newest("test"), tested = !!test && test.status === "passed", others = ["type check", "lint", "build"].map(newest).filter(Boolean);
      const broken = [test, ...others].find((e) => e && e.status === "failed");
      if (broken) return { ...f, tested, state: "failed", note: `The last ${broken.kind} after this change failed.` };
      // A failed run is only cleared by the same command passing later, not by a narrower one.
      const open = after.some((e, i) => e.kind === "test" && e.status === "failed" && !after.slice(i + 1).some((l) => l.status === "passed" && l.ran === e.ran));
      if (open && test.status === "passed") return { ...f, state: "partly", note: "A test run failed after the last change, and only a different test command passed since." };
      if (test && test.status === "passed") return { ...f, tested, state: "checked", note: "Tests passed after the last change." };
      if (test) return { ...f, state: "partly", note: "Tests ran after the last change, but the result is unclear." };
      const ok = others.filter((e) => e.status === "passed").map((e) => e.kind);
      if (ok.length) return { ...f, state: "partly", note: `Only ${ok.join(" and ")} passed after the last change. No tests ran.` };
      if (others.length) return { ...f, state: "partly", note: "A check ran after the last change, but the result is unclear." };
      const before = events.slice(0, f.at).some((e) => e.type === "check" && e.kind === "test");
      return { ...f, state: "unchecked", note: before ? "Tests ran earlier, but this file changed afterwards." : "Nothing checked this file after it changed." };
    });

    const code = files.filter((f) => f.code), has = (s) => code.some((f) => f.state === s);
    const verdict = !code.length ? "nothing" : has("failed") ? "failed"
      : code.every((f) => f.state === "checked") ? "checked"
      : code.every((f) => f.state === "unchecked") ? "unchecked" : "partly";
    return { verdict, files, events, shell, bad };
  }

  const api = { analyse, findChecks, splitCommand };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AgentCheck = api;
})(typeof self !== "undefined" ? self : this);
