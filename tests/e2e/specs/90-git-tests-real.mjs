import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const COMMITTER = ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test"];

function repo(t, label, files) {
  const dir = t.dir(label, files);
  t.sh("git", ["init", "-q", "-b", "main"], dir);
  t.sh("git", ["add", "-A"], dir);
  t.sh("git", [...COMMITTER, "commit", "-q", "-m", "first commit"], dir);
  t.sh("git", ["config", "user.name", "Hen"], dir);
  t.sh("git", ["config", "user.email", "hen@farm.test"], dir);
  return dir;
}

async function openGit(t, dir) {
  await t.page(pageHelpers);
  await t.page(async (dir) => {
    window.__rowOf = (name, kind) => [...document.querySelectorAll("#panel-git .scm-section")].filter((s) => !kind || (kind === "staged") === /^Staged/i.test(s.querySelector(".scm-section-title").textContent)).flatMap((s) => [...s.querySelectorAll(".scm-row")]).find((r) => r.textContent.includes(name));
    window.__tool = (row, title) => { row?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); return [...(row?.querySelectorAll("button") || [])].find((b) => (b.title || b.dataset.tip) === title); };
    window.__act = (title) => [...document.querySelectorAll("#panel-git .scm-act")].find((b) => (b.title || b.dataset.tip) === title);
    await __t.openFolder(dir);
    await __t.closeAll();
    const l = document.getElementById("left-panel");
    if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git");
    await app.scm.refresh();
    await __t.sleep(400);
    return true;
  }, dir);
}

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "git panel with a real mouse: clicking a change opens the diff, stage, unstage, discard with a question, commit with Ctrl+Enter and amend",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = repo(t, "gitreal", { "a.txt": "alpha\n", "b.txt": "beta\n", "c.txt": "gamma\n" });
      fs.writeFileSync(path.join(dir, "a.txt"), "alpha changed\n");
      fs.writeFileSync(path.join(dir, "b.txt"), "beta changed\n");
      fs.writeFileSync(path.join(dir, "new.txt"), "brand new\n");
      await openGit(t, dir);
      const log = () => t.sh("git", ["log", "--format=%s"], dir).toString().trim().split("\n");
      const git = (...a) => t.sh("git", a, dir).toString();

      t.ok(await until(t, () => !!__rowOf("a.txt")), "the change is listed");
      await d.left('__rowOf("a.txt")');
      t.ok(await until(t, () => document.getElementById("diff-view-container").style.display !== "none" && !!document.querySelector(".monaco-diff-editor")), "clicking a change opens the diff");
      await t.page(() => { ui.closeDiff(); return true; });
      await t.sleep(200);

      await d.hover('__rowOf("a.txt", "changes")');
      const shown = await t.page(() => { const n = __tool(__rowOf("a.txt", "changes"), "Stage"); return { op: getComputedStyle(n.parentElement).opacity, disp: getComputedStyle(n.parentElement).display, w: n.getBoundingClientRect().width }; });
      t.ok(shown.w > 0 && shown.disp !== "none" && Number(shown.op) > 0, "the row shows its buttons on hover: " + JSON.stringify(shown));
      await d.left('__tool(__rowOf("a.txt", "changes"), "Stage")');
      t.ok(await until(t, () => !!__rowOf("a.txt", "staged")), "Stage moves it to Staged");
      t.ok(/^M /m.test(git("status", "--porcelain")), "git agrees");
      await d.hover('__rowOf("a.txt", "staged")');
      await d.left('__tool(__rowOf("a.txt", "staged"), "Unstage")');
      t.ok(await until(t, () => !!__rowOf("a.txt", "changes") && !__rowOf("a.txt", "staged")), "Unstage moves it back");

      await d.hover('__rowOf("b.txt", "changes")');
      await d.left('__tool(__rowOf("b.txt", "changes"), "Discard changes")');
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("custom-confirm-modal").style.display), "flex", "Discard asks first");
      await d.key("Escape");
      await t.sleep(250);
      t.eq(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "beta changed\n", "cancelling discards nothing");
      await d.hover('__rowOf("b.txt", "changes")');
      await d.left('__tool(__rowOf("b.txt", "changes"), "Discard changes")');
      await t.sleep(300);
      await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, () => !__rowOf("b.txt")), "the row goes away");
      t.eq(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "beta\n", "Discard restores the file");

      await d.left('[...document.querySelectorAll("#panel-git .modal-btn.primary")].find((b) => b.textContent.trim() === "Commit")');
      await t.sleep(300);
      t.eq(log().length, 1, "Commit without a message commits nothing");
      await d.left('document.getElementById("scm-message")');
      t.eq(await t.page(() => document.activeElement?.id), "scm-message", "the message box takes the cursor");
      await t.page(async () => { const b = document.querySelector("#panel-git .modal-btn.primary"); b.dataset.same = "1"; await app.scm.refresh(); await __t.sleep(100); return true; });
      t.eq(await t.page(() => document.querySelector("#panel-git .modal-btn.primary").dataset.same), "1", "a refresh with no change leaves the buttons alone, so a click is never lost");
      await d.type("add the");
      fs.writeFileSync(path.join(dir, "made-while-typing.txt"), "x\n");
      t.ok(await until(t, () => !!__rowOf("made-while-typing.txt")), "a new file shows up while typing", 6000);
      t.eq(await t.page(() => document.activeElement?.id), "scm-message", "the cursor stays in the message box");
      await d.type(" coop");
      t.eq(await t.page(() => document.getElementById("scm-message").value), "add the coop", "typing carries on where it was");
      await d.key("ctrl+Return");
      await t.sleep(500);
      if (await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex")) {
        t.ok(/Stage all/.test(await t.page(() => document.getElementById("custom-confirm-ok").textContent)), "nothing staged offers to stage all");
        await d.left('document.getElementById("custom-confirm-ok")');
      }
      t.ok(await until(t, () => !document.querySelector("#panel-git .scm-row") ), "after the commit the list is empty");
      t.eq(log()[0], "add the coop", "the commit has the message");
      t.eq(await t.page(() => document.getElementById("scm-message").value), "", "the message box empties");
      t.eq(git("status", "--porcelain").trim(), "", "nothing is left over");

      fs.rmSync(path.join(dir, "made-while-typing.txt"));
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-q", "--amend", "--no-edit"], dir);
      fs.writeFileSync(path.join(dir, "a.txt"), "alpha third\n");
      t.ok(await until(t, () => !!__rowOf("a.txt")), "a change made outside shows up by itself", 6000);
      await d.hover('__rowOf("a.txt", "changes")');
      await d.left('__tool(__rowOf("a.txt", "changes"), "Stage")');
      t.ok(await until(t, () => !!__rowOf("a.txt", "staged")), "staged for the amend");
      await d.left('document.getElementById("scm-amend")');
      await t.sleep(200);
      t.eq(await t.page(() => document.getElementById("scm-amend").checked), true, "the amend box ticks");
      t.eq(await t.page(() => document.getElementById("scm-message").value), "add the coop", "amend brings the last message");
      await d.left('[...document.querySelectorAll("#panel-git .modal-btn.primary")].find((b) => /Commit|Amend/.test(b.textContent))');
      await t.sleep(500);
      if (await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex")) await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, () => !document.querySelector("#panel-git .scm-row")), "the amend goes through: " + await t.page(() => JSON.stringify({ toast: [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()), modal: document.getElementById("custom-confirm-modal").style.display, text: document.getElementById("custom-confirm-modal").textContent.trim().slice(0, 120), rows: [...document.querySelectorAll("#panel-git .scm-row")].map((r) => r.textContent.trim()), amend: document.getElementById("scm-amend")?.checked, msg: document.getElementById("scm-message")?.value })) + " " + git("status", "--porcelain") + " " + log().join("|"));
      t.eq(log().length, 2, "amend adds no commit");
    },
  },
  {
    name: "git panel with a real mouse: branch menu creates and switches, push, pull and fetch against a real remote, and a folder without git offers Initialize",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = repo(t, "gitremote", { "a.txt": "alpha\n" });
      const bare = t.dir("gitremote-bare", {});
      t.sh("git", ["init", "-q", "--bare", "-b", "main"], bare);
      t.sh("git", ["remote", "add", "origin", bare], dir);
      await openGit(t, dir);
      const git = (...a) => t.sh("git", a, dir).toString().trim();

      await d.left('document.querySelector("#panel-git .scm-branch")');
      await t.sleep(300);
      const items = await t.page(() => [...document.querySelectorAll(".context-menu .menu-item")].map((x) => x.textContent.trim()));
      t.ok(items.some((x) => /main/.test(x)) && items.some((x) => /new branch|create/i.test(x)), "the branch menu: " + JSON.stringify(items));
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((x) => /new branch|create/i.test(x.textContent))');
      await t.sleep(300);
      await d.type("feature-eggs");
      await d.key("Return");
      const end = Date.now() + 5000;
      while (Date.now() < end && git("branch", "--show-current") !== "feature-eggs") await t.sleep(150);
      t.eq(git("branch", "--show-current"), "feature-eggs", "a new branch is created and checked out");
      t.ok(await until(t, () => /feature-eggs/.test(document.querySelector("#panel-git .scm-branch").textContent)), "the panel shows it");
      await d.left('document.querySelector("#panel-git .scm-branch")');
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((x) => /^main/.test(x.textContent.trim()))');
      const back = Date.now() + 5000;
      while (Date.now() < back && git("branch", "--show-current") !== "main") await t.sleep(150);
      t.eq(git("branch", "--show-current"), "main", "the menu switches back");

      await d.left('__act("Push")');
      const pushed = Date.now() + 10000;
      const remoteHas = () => t.sh("git", ["--git-dir", bare, "rev-parse", "--verify", "-q", "refs/heads/main"], dir, { ok: true });
      let has = false;
      while (Date.now() < pushed && !has) { try { has = !!String(remoteHas()).trim(); } catch (_) {} if (!has) await t.sleep(250); }
      t.ok(has, "Push sends the branch to the remote");

      const other = t.dir("gitremote-other", {});
      t.sh("git", ["clone", "-q", bare, other], dir);
      fs.writeFileSync(path.join(other, "from-other.txt"), "x\n");
      t.sh("git", ["add", "-A"], other);
      t.sh("git", [...COMMITTER, "commit", "-q", "-m", "from elsewhere"], other);
      t.sh("git", ["push", "-q", "origin", "main"], other);
      t.ok(await until(t, () => !document.querySelector("#panel-git .scm-act.is-busy")), "Push finishes");
      await d.left('__act("Fetch")');
      const fetched = Date.now() + 8000;
      while (Date.now() < fetched && !/from elsewhere/.test(git("log", "--all", "--format=%s"))) await t.sleep(200);
      t.ok(/from elsewhere/.test(git("log", "--all", "--format=%s")), "Fetch downloads");
      t.ok(!fs.existsSync(path.join(dir, "from-other.txt")), "and does not touch the files");
      t.ok(await until(t, () => !document.querySelector("#panel-git .scm-act.is-busy")), "Fetch finishes");
      await d.left('__act("Pull")');
      const pulled = Date.now() + 8000;
      while (Date.now() < pulled && !fs.existsSync(path.join(dir, "from-other.txt"))) await t.sleep(200);
      t.ok(fs.existsSync(path.join(dir, "from-other.txt")), "Pull brings the commit in: " + await t.page(() => JSON.stringify({ toast: [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()), state: typeof app.scm.state === "function" ? { up: app.scm.state().upstream, busy: app.scm.state().busy } : { up: app.scm.state?.upstream, busy: app.scm.state?.busy } })));

      const plain = t.dir("gitplain", { "x.txt": "x\n" });
      await t.page(async (p) => { await __t.openFolder(p); await app.scm.refresh(); await __t.sleep(400); return true; }, plain);
      t.ok(await t.page(() => [...document.querySelectorAll("#panel-git button")].some((b) => /Initialize repository/.test(b.textContent))), "a folder without git offers Initialize");
      await d.left('[...document.querySelectorAll("#panel-git button")].find((b) => /Initialize repository/.test(b.textContent))');
      const inited = Date.now() + 6000;
      while (Date.now() < inited && !fs.existsSync(path.join(plain, ".git"))) await t.sleep(150);
      t.ok(fs.existsSync(path.join(plain, ".git")), "Initialize creates the repository");
      t.ok(await until(t, () => !!__rowOf("x.txt")), "and the file shows as a change");
    },
  },
  {
    name: "tests panel with a real mouse: the list, run one, run file, run all, pass and fail marks, clicking a test opens it, and the failure text",
    async run(t) {
      const d = driver(t);
      const fake = `#!/bin/sh
for a in "$@"; do case "$a" in --junitxml=*) out="\${a#--junitxml=}";; esac; done
echo "$*" >> "$(dirname "$0")/../../calls.log"
cat > "$out" <<'XML'
<?xml version="1.0"?><testsuites><testsuite name="pytest"><testcase classname="test_farm" name="test_good" file="test_farm.py" line="1" time="0.01"/><testcase classname="test_farm" name="test_bad" file="test_farm.py" line="4" time="0.01"><failure message="AssertionError: hen is quiet">assert False, 'hen is quiet'</failure></testcase></testsuite></testsuites>
XML
echo "1 failed, 1 passed"
exit 1
`;
      const dir = t.dir("testsreal", { "test_farm.py": "def test_good():\n    assert True\n\ndef test_bad():\n    assert False, 'hen is quiet'\n", "pytest.ini": "[pytest]\n", ".venv/bin/python": fake });
      fs.chmodSync(path.join(dir, ".venv/bin/python"), 0o755);
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        window.__tx = (name) => [...document.querySelectorAll("#panel-tests .tx-row")].find((r) => r.textContent.includes(name));
        window.__txBtn = (scope, title) => [...(scope || document).querySelectorAll("button")].find((b) => (b.title || b.dataset.tip) === title);
        await __t.openFolder(dir);
        await __t.closeAll();
        await __t.sleep(200);
        return true;
      }, dir);
      await d.left('document.getElementById("btn-tests")');
      t.ok(await until(t, () => !!__tx("test_good") && !!__tx("test_bad")), "the tests are listed");
      await d.left('__tx("test_bad")');
      t.ok(await until(t, () => /test_farm\.py$/.test(app.explorer.active() || "")), "clicking a test opens the file");
      t.eq(await t.page(() => editor.getPosition().lineNumber), 4, "at its line");
      const calls = () => { try { return fs.readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n"); } catch (_) { return []; } };
      await d.left('__txBtn(__tx("test_good"), "Run this test")');
      const one = Date.now() + 15000;
      while (Date.now() < one && !calls().length) await t.sleep(150);
      t.ok(/test_good/.test(calls()[0] || ""), "Run this test runs only that test: " + calls()[0]);
      await d.left('__txBtn(document.getElementById("panel-tests"), "Run all tests")');
      t.ok(await until(t, () => /fail|is-bad|is-failed/.test(__tx("test_bad")?.className || "") && /pass|is-ok|is-passed/.test(__tx("test_good")?.className || ""), undefined, 15000), "marks: " + await t.page(() => [__tx("test_good")?.className, __tx("test_bad")?.className].join(" | ")));
      t.ok(await t.page(() => /hen is quiet/.test(document.getElementById("panel-tests").textContent) || !!document.querySelector(".monaco-editor .cooper-test-fail, .test-fail-line")), "the failure text is shown");
      const count = calls().length;
      await d.left('__txBtn(document.getElementById("panel-tests"), "Run the tests in this file")');
      const file = Date.now() + 15000;
      while (Date.now() < file && calls().length === count) await t.sleep(150);
      t.ok(calls().length > count && /test_farm\.py/.test(calls().pop()), "Run file names the file");
      await t.sleep(400);
      fs.writeFileSync(path.join(dir, "test_new.py"), "def test_added():\n    assert True\n");
      await d.left('__txBtn(document.getElementById("panel-tests"), "Find tests again")');
      t.ok(await until(t, () => !!__tx("test_new.py") || !!__tx("test_added")), "Find tests again picks up a new file");
    },
  },
];
