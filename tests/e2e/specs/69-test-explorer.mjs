import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const PY = {
  "tests/test_farm.py": "import pytest\n\ndef test_eggs():\n    assert 3 == 3\n\nclass TestHen:\n    def test_cluck(self):\n        assert False, 'hen is quiet'\n\n    def helper(self):\n        pass\n",
};

const FAKE_PYTHON = `#!/bin/sh
for a in "$@"; do case "$a" in --junitxml=*) out="\${a#--junitxml=}";; esac; done
echo "args: $*" >> "$(dirname "$0")/../../calls.log"
cat > "$out" <<'XML'
<?xml version="1.0"?><testsuites><testsuite name="pytest"><testcase classname="tests.test_farm" name="test_eggs" file="tests/test_farm.py" line="2" time="0.01"/><testcase classname="tests.test_farm.TestHen" name="test_cluck" file="tests/test_farm.py" line="6" time="0.01"><failure message="AssertionError: hen is quiet">def test_cluck(self):
&gt;       assert False, 'hen is quiet'</failure></testcase></testsuite></testsuites>
XML
echo "1 failed, 1 passed"
exit 1
`;

const FAKE_NPX = (root) => `#!/bin/sh
for a in "$@"; do case "$prev" in --outputFile) out="$a";; esac; case "$a" in --outputFile=*) out="\${a#--outputFile=}";; esac; prev="$a"; done
echo "npx $*" >> ${JSON.stringify(path.join(root, "npx.log"))}
cat > "$out" <<JSON
{"numFailedTests":0,"testResults":[{"name":"${root}/web/coop.test.js","assertionResults":[{"fullName":"coop opens the door","title":"opens the door","ancestorTitles":["coop"],"status":"passed","failureMessages":[]},{"fullName":"coop counts hens","title":"counts hens","ancestorTitles":["coop"],"status":"skipped","failureMessages":[]}]}]}
JSON
`;

const FAKE_GO = `#!/bin/sh
echo '{"Action":"run","Package":"barn","Test":"TestDoor"}'
echo '{"Action":"output","Package":"barn","Test":"TestDoor","Output":"--- FAIL: TestDoor\\\\n    barn_test.go:4: door is stuck\\\\n"}'
echo '{"Action":"fail","Package":"barn","Test":"TestDoor","Elapsed":0.01}'
echo '{"Action":"pass","Package":"barn","Test":"TestRoof","Elapsed":0.01}'
exit 1
`;

async function withEnv(t, { bin, env }, fn) {
  const saved = { ...process.env };
  const rc = path.join(path.dirname(t.downloads), "home", ".bashrc");
  const rcText = fs.readFileSync(rc, "utf8");
  if (bin) {
    process.env.PATH = bin + path.delimiter + process.env.PATH;
    fs.writeFileSync(rc, rcText + "export PATH=" + JSON.stringify(bin) + ":$PATH\n");
  }
  Object.assign(process.env, env || {});
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    fs.writeFileSync(rc, rcText);
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "the test parsers find pytest functions and classes, nested Jest/Vitest describes, Go tests and Rust #[test] functions",
    async run(t) {
      const r = await t.page(async () => {
        const P = app.tests._parsers;
        return {
          py: P.parsePy("def test_a():\n  pass\nclass TestB:\n    def test_c(self): pass\n    def other(self): pass\nclass Plain:\n    def test_no(self): pass\nasync def test_d():\n  pass\n").map((x) => x.key + "@" + x.line),
          js: P.parseJs("describe('outer', () => {\n  it('one', () => {})\n  describe(\"inner\", () => {\n    test.skip(`two`, () => {})\n  })\n})\ntest('top', () => {})\n").map((x) => x.key + "@" + x.line),
          go: P.parseGo("func TestA(t *testing.T) {}\nfunc helper(t *testing.T) {}\nfunc TestB(tt *testing.T) {}\n").map((x) => x.key),
          rs: P.parseRust("#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds() {}\n    #[tokio::test]\n    async fn waits() {}\n    fn helper() {}\n}\n").map((x) => x.key + "@" + x.line),
        };
      }, null, 10000);
      t.eq(r.py, ["test_a@1", "TestB::test_c@4", "test_d@8"]);
      t.eq(r.js, ["outer one@2", "outer inner two@4", "top@7"]);
      t.eq(r.go, ["TestA", "TestB"]);
      t.eq(r.rs, ["adds@4", "waits@6"]);
    },
  },
  {
    name: "the Tests panel runs a real Rust crate's tests with cargo, marks passes and failures, shows the failure message and offers Run test above each test",
    needs: ["cargo"],
    async run(t) {
      const dir = t.dir("tx-rust", {
        "Cargo.toml": "[package]\nname = \"barn\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\n",
        "src/lib.rs": "pub fn eggs() -> u32 { 3 }\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n    #[test]\n    fn counts_eggs() {\n        assert_eq!(eggs(), 3);\n    }\n    #[test]\n    fn wrong_count() {\n        assert_eq!(eggs(), 4, \"the hen laid 3\");\n    }\n    #[test]\n    #[ignore]\n    fn later() {}\n}\n",
      });
      const r = await withEnv(t, { env: { RUSTUP_HOME: process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup"), CARGO_HOME: process.env.CARGO_HOME || path.join(os.homedir(), ".cargo") } }, () => t.page(async ({ dir }) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          if (!document.getElementById("left-panel").classList.contains("open") || document.getElementById("left-panel").dataset.view !== "tests") ui.togglePanel("tests");
          await __t.until(() => document.querySelectorAll("#panel-tests .tx-test").length === 3, 15000);
          out.found = [...document.querySelectorAll("#panel-tests .tx-test .tx-name")].map((x) => x.textContent);
          out.title = document.getElementById("left-panel-title").textContent;
          const res = await app.tests.run("all", { quiet: true });
          out.errors = res?.errors;
          out.status = app.tests.list()[0].tests.map((x) => x.name + ":" + x.status);
          out.message = document.querySelector("#panel-tests .tx-message")?.textContent || "";
          out.summary = document.querySelector("#panel-tests .tx-summary")?.textContent;
          await app.openFile(dir + "/src/lib.rs");
          await __t.until(() => [...document.querySelectorAll(".codelens-decoration")].some((x) => /Run test/.test(x.textContent)), 10000).catch(() => {});
          out.lenses = [...document.querySelectorAll(".codelens-decoration")].map((x) => x.textContent.trim()).filter((x) => /Run test/.test(x));
        } catch (e) { out.error = String(e?.message || e); }
        finally { await __t.closeAll(); }
        return out;
      }, { dir }, 400000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.errors, [], JSON.stringify(r.errors));
      t.eq(r.title, "Tests");
      t.eq(r.found, ["counts_eggs", "wrong_count", "later"]);
      t.eq(r.status, ["counts_eggs:passed", "wrong_count:failed", "later:skipped"]);
      t.ok(/the hen laid 3/.test(r.message), r.message);
      t.eq(r.summary, "1 passed · 1 failed · 1 skipped");
      t.ok(r.lenses.some((x) => /✓ passed/.test(x)) && r.lenses.some((x) => /✗ failed/.test(x)), JSON.stringify(r.lenses));
    },
  },
  {
    name: "pytest (from the project's .venv), Jest/Vitest and Go results are read from their reports, and the assistant lists and runs tests",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("tx-bin", {});
      const dir = t.dir("tx-mixed", {
        ...PY,
        ".venv/bin/python": FAKE_PYTHON,
        "web/package.json": JSON.stringify({ devDependencies: { vitest: "^3.0.0" } }),
        "web/coop.test.js": "describe('coop', () => {\n  it('opens the door', () => {})\n  it.skip('counts hens', () => {})\n})\n",
        "go.mod": "module barn\n",
        "barn_test.go": "package barn\n\nfunc TestDoor(t *testing.T) {}\nfunc TestRoof(t *testing.T) {}\n",
      });
      fs.chmodSync(path.join(dir, ".venv/bin/python"), 0o755);
      t.write(path.join(bin, "npx"), FAKE_NPX(dir));
      t.write(path.join(bin, "go"), FAKE_GO);
      for (const f of ["npx", "go"]) fs.chmodSync(path.join(bin, f), 0o755);
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("list_tests", { refresh: true })] },
        { blocks: [reply.tool("run_tests", { target: "tests/test_farm.py" })] },
        { blocks: [reply.text("One test fails.")] },
      );
      const r = await withEnv(t, { bin }, () => t.page(async ({ dir, key }) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await app.tests.scan();
          out.files = app.tests.list().map((f) => f.file + ":" + f.kind + ":" + f.tests.length);
          const res = await app.tests.run("all", { quiet: true });
          out.status = Object.fromEntries(res.tests.map((x) => [x.id, x.status]));
          out.errors = res.errors;
          out.pyMessage = res.tests.find((x) => x.id.endsWith("TestHen::test_cluck")).message;
          out.go = res.tests.find((x) => x.id.endsWith("TestDoor")).message;
          if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
          app.ai.setProvider("claude");
          app.aiChat.setMode("full");
          app.aiChat.newChat(true);
          await app.aiChat.send("run the farm tests");
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, { dir, key: t.ai.key }, 90000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.errors, [], JSON.stringify(r.errors));
      t.eq(r.files.sort(), ["barn_test.go:go:2", "tests/test_farm.py:pytest:2", "web/coop.test.js:js:2"].sort());
      t.eq(r.status, {
        "tests/test_farm.py::test_eggs": "passed", "tests/test_farm.py::TestHen::test_cluck": "failed",
        "web/coop.test.js::coop opens the door": "passed", "web/coop.test.js::coop counts hens": "skipped",
        "barn_test.go::TestDoor": "failed", "barn_test.go::TestRoof": "passed",
      });
      t.ok(/hen is quiet/.test(r.pyMessage), r.pyMessage);
      t.ok(/door is stuck/.test(r.go), r.go);
      const calls = fs.readFileSync(path.join(dir, "calls.log"), "utf8");
      t.ok(/-m pytest .*--junitxml=/.test(calls), calls);
      t.ok(/vitest run --reporter=json/.test(fs.readFileSync(path.join(dir, "npx.log"), "utf8")), "vitest called");
      const res = t.ai.claudeRequests().slice(1).map((q) => q.body.messages[q.body.messages.length - 1].content[0]);
      t.ok(/tests\/test_farm\.py \(pytest\)\n  tests\/test_farm\.py::test_eggs  line 3/.test(res[0].content), res[0].content);
      t.ok(/1 passed · 1 failed/.test(res[1].content) && /hen is quiet/.test(res[1].content), res[1].content);
      t.ok(/tests\/test_farm\.py::TestHen::test_cluck$/m.test(calls.split("\n").filter(Boolean).pop()) || /test_farm\.py::test_eggs tests\/test_farm\.py::TestHen::test_cluck/.test(calls), calls);
    },
  },
];
