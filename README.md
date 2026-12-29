# Did your agent check its work?

Drop in a Claude Code session file and see which code files changed after the last passing test.

**Try it:** https://apoorv12.github.io/agent-work-check/

- **Private:** the file is read in your browser. The page's Content-Security-Policy sets `connect-src 'none'`.
- **Careful about hidden failures:** `npm test | tail` exits 0 even when tests fail, so the tool reads the output for commands like that. If the output isn't clear, it reports "unclear" instead of a pass.
- **No dependencies and no build step.** The logic is in `check.js`, and the page is in `page.js`.

Run the tests with `node --test`. Rebuild the made-up examples with `node samples/make.js`.

## Limits

- A passing test run after a change doesn't prove that the tests cover that change.
- Subagent work in separate session files isn't read.
- Shell commands that may have changed files are listed for review, not counted.
