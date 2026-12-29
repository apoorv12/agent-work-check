const $ = (id) => document.getElementById(id);
// Everything from the session goes in as text, never as HTML: session files contain untrusted output.
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
const HEAD = {
  checked: ["good", "Yes, it checked its work"],
  partly: ["warn", "Only partly"],
  unchecked: ["bad", "No, nothing was checked"],
  failed: ["bad", "No, a check is still failing"],
  nothing: ["soft", "No code changes to check"],
  invalid: ["bad", "This isn’t a Claude Code session"],
};
const STATE = { checked: ["good", "Checked"], partly: ["warn", "Partly"], unchecked: ["bad", "Not checked"], failed: ["bad", "Failing"], skipped: ["soft", "Not code"] };
const ORDER = ["failed", "unchecked", "partly", "checked", "skipped"];

function row(cls, label, main, note, extra) {
  const li = el("li", extra || "", el("b", cls, label), el("code", "", main));
  if (note) li.append(el("small", "", note));
  return li;
}

function show(text, name) {
  const r = AgentCheck.analyse(text), out = $("result");
  const [cls, title] = HEAD[r.verdict];
  out.replaceChildren(el("p", "source", name), el("h2", cls, title));
  if (r.verdict === "invalid") return out.append(el("p", "summary", "Choose a .jsonl file from ~/.claude/projects/."));

  const code = r.files.filter((f) => f.code), ok = code.filter((f) => f.tested).length;
  out.append(el("p", "summary", code.length
    ? `Tests passed after the last change to ${ok} of ${code.length} code ${code.length === 1 ? "file" : "files"}.${r.verdict === "failed" && ok ? " Another check failed after that." : ""}`
    : "The agent’s edit tools didn’t change any code files in this session."));

  if (r.files.length) {
    const files = [...r.files].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
    out.append(el("h3", "", "Files"), el("ul", "rows", ...files.map((f) => row(STATE[f.state][0], STATE[f.state][1], f.path, f.note))));
  }
  if (r.events.length) {
    let pass = -1;
    r.events.forEach((e, i) => { if (e.type === "check" && e.kind === "test" && e.status === "passed") pass = i; });
    const items = r.events.map((e, i) => {
      if (e.type === "edit") return row("soft", "Changed", e.path, "", i > pass && e.code ? "stale" : "");
      const c = { passed: "good", failed: "bad", unclear: "warn" }[e.status];
      return row(c, `${e.kind[0].toUpperCase() + e.kind.slice(1)} ${e.status}`, e.command.length > 160 ? e.command.slice(0, 160) + "…" : e.command, e.status === "passed" && !e.why.includes("hidden") ? "" : e.why);
    });
    out.append(el("h3", "", "What happened, in order"));
    if (r.events.some((e, i) => e.type === "edit" && e.code && i > pass)) out.append(el("p", "caption", pass < 0 ? "No test passed in this session, so every code change is highlighted." : "Highlighted changes came after the last passing test."));
    out.append(el("ol", "rows", ...items));
  }
  if (r.shell.length) out.append(el("h3", "", "Shell commands that may have changed files"),
    el("p", "caption", "These aren’t counted above."), el("ul", "rows", ...r.shell.slice(0, 20).map((c) => row("soft", "Review", c.slice(0, 200)))));
  if (r.shell.length > 20) out.append(el("p", "caption", `And ${r.shell.length - 20} more.`));
  if (r.bad) out.append(el("p", "caption", `${r.bad} damaged ${r.bad === 1 ? "line was" : "lines were"} skipped, so this result may be incomplete.`));
}

const buttons = [...document.querySelectorAll("[data-sample]")];
const press = (b) => buttons.forEach((x) => x.setAttribute("aria-pressed", x === b));
buttons.forEach((b) => b.addEventListener("click", () => { press(b); show(SAMPLES[b.dataset.sample], "Example session with made-up files"); }));
async function open(file) {
  if (!file) return;
  press(null);
  try { show(await file.text(), file.name); }
  catch { $("result").replaceChildren(el("h2", "bad", "This file couldn’t be read"), el("p", "summary", "Try choosing it again.")); }
}
$("file").addEventListener("change", (e) => { open(e.target.files[0]); e.target.value = ""; });
const drop = $("drop");
["dragover", "dragleave", "drop"].forEach((t) => addEventListener(t, (e) => {
  e.preventDefault();
  drop.classList.toggle("over", t === "dragover");
  if (t === "drop") open(e.dataTransfer.files[0]);
}));
buttons[0].click();
