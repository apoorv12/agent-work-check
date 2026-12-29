// Writes the made-up example sessions used by the page and the tests.
const fs = require("fs"), path = require("path");
let n = 0;
const call = (name, input, text = "ok", is_error = false) => {
  const id = "toolu_example_" + ++n, cwd = "/work/shop";
  return [
    { type: "assistant", cwd, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } },
    { type: "user", cwd, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, is_error }] } },
  ];
};
const edit = (f) => call("Edit", { file_path: "/work/shop/" + f, old_string: "a", new_string: "b" });
const sh = (command, text, err) => call("Bash", { command }, text, err);
const S = {
  checked: [edit("src/cart.ts"), sh("npm test", "Tests  1 failed | 11 passed", true), edit("src/cart.ts"), edit("src/cart.test.ts"), sh("npm test && npm run lint", "Tests  13 passed (13)"), edit("README.md")],
  partly: [edit("src/price.ts"), sh("npm test", "Tests  12 passed (12)"), edit("src/discount.ts"), edit("src/checkout.ts"), sh("npx tsc --noEmit", ""), sh('git commit -am "Add discounts, npm test passes"', "1 file changed")],
  hidden: [edit("src/refund.ts"), edit("src/orders.ts"), sh("npm test 2>&1 | tail -4", "Tests  3 failed | 9 passed (12)\nDuration  1.42s"), edit("CHANGELOG.md")],
};
const out = {};
for (const [k, v] of Object.entries(S)) out[k] = v.flat().map((r) => JSON.stringify(r)).join("\n") + "\n";
module.exports = { out, call, edit, sh };
if (require.main === module) {
  for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(__dirname, k + ".jsonl"), v);
  fs.writeFileSync(path.join(__dirname, "samples.js"), "window.SAMPLES = " + JSON.stringify(out) + ";\n");
}
