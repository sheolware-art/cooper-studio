import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { driver, pageHelpers } from "../realmouse.mjs";

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };

const cards = () => [...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent);
const lastCard = () => {
  const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop();
  return c ? { cls: c.className, command: c.dataset.command || "", code: c.dataset.code || "", body: c.querySelector(".term-card-body")?.innerText || "", head: c.querySelector(".term-card-head")?.innerText || "", fixes: [...c.querySelectorAll(".term-fix")].map((b) => b.textContent.trim()) } : null;
};
const idle = () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); };
const value = () => document.getElementById("term-input").value;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

function tour(shell) {
  return {
    name: "a full tour of the terminal in " + shell + ": the shell starts integrated, commands, exit codes, folders, variables, Unicode, Ctrl+C, Ctrl+Z and fg, Tab completion of folders, commands and git branches, history with Up and Ctrl+R, the grey suggestion, card buttons, a full-screen program, big output and the quick fix for a mistyped command",
    needs: [shell, "git"],
    async run(t) {
      const dir = t.dir("tour-" + shell, { "sub/inner.txt": "x\n", "notes.txt": "x\n", "long.txt": Array.from({ length: 300 }, (_, i) => "row " + i).join("\n") + "\n" });
      for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Rosie"], ["config", "user.email", "rosie@example.com"], ["add", "."], ["commit", "-q", "-m", "first"], ["branch", "feature-alpha"]]) execFileSync("git", args, { cwd: dir, env: GIT_ENV });
      const problems = [];
      const check = (ok, what, detail) => { if (!ok) problems.push(what + (detail === undefined ? "" : " · " + (typeof detail === "string" ? detail : JSON.stringify(detail)))); };
      const d = driver(t);
      await t.page(pageHelpers);
      await t.page(async ({ dir, shell }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/notes.txt");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        app.updateConfig("shell", shell);
        window.__tourErrors = [];
        if (!window.__tourHooked) {
          window.__tourHooked = true;
          window.addEventListener("error", (e) => window.__tourErrors?.push(String(e.message)));
          window.addEventListener("unhandledrejection", (e) => window.__tourErrors?.push(String(e.reason?.message || e.reason)));
        }
        await __t.sleep(300);
        return true;
      }, { dir, shell });
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+grave");
      await t.sleep(600);
      await t.page(async () => { app.terminalKeys("new"); await __t.sleep(400); const i = document.getElementById("term-input"); i.value = ""; ui.clearOutput(); await __t.sleep(200); return true; });
      await d.left('document.getElementById("term-input")');

      const run = async (line, ms = 15000) => {
        await d.type(line);
        await d.key("Return");
        await t.sleep(250);
        await until(t, idle, null, ms);
        await t.sleep(250);
        return t.page(lastCard);
      };
      const clear = () => t.page(() => { const i = document.getElementById("term-input"); i.value = ""; i.dispatchEvent(new Event("input")); return true; });

      await d.type("cooper version");
      await d.key("Return");
      const info = await until(t, (sh) => { const txt = document.querySelector("#term-section")?.innerText || ""; return new RegExp("shell: " + sh + " \\((integrated|plain)\\)").test(txt) && txt; }, shell, 8000);
      const ver = await run("echo cooper-tour");
      const detail = await t.page(() => (document.querySelector("#term-section")?.innerText.match(/shell: .*/) || [""])[0]);
      check(/\(integrated\)/.test(detail), "the shell runs with Cooper's integration", detail || String(info));
      check(/is-ok/.test(ver.cls) && /cooper-tour/.test(ver.body), "a command runs and passes", ver);

      const bad = await run("false");
      check(/is-fail/.test(bad.cls) && bad.code === "1", "a failing command shows exit 1", bad);

      await run("cd sub");
      const pwd = await run("pwd");
      check(pwd.body.trim().endsWith("/sub"), "cd changes the folder", pwd.body);
      const prompt = await t.page(() => document.querySelector(".terminal-input-area")?.innerText || "");
      check(/sub/.test(prompt), "the prompt shows the new folder", prompt);
      await run("cd ..");

      await run(shell === "fish" ? "set -gx TOUR kept-" + shell : "export TOUR=kept-" + shell);
      const env = await run("echo got:$TOUR");
      check(env.body.trim() === "got:kept-" + shell, "a variable stays for the next command", env.body);

      await t.page(() => { const i = document.getElementById("term-input"); i.value = 'echo "ğüşİ 你好 🚀"'; i.dispatchEvent(new Event("input")); return true; });
      const uni = await run("");
      check(uni.body.trim() === "ğüşİ 你好 🚀", "Unicode comes out as typed", uni.body);

      await d.type("sleep 30");
      await d.key("Return");
      await t.sleep(1200);
      await d.key("ctrl+c");
      const stopped = await until(t, idle, null, 5000) && (await t.page(lastCard));
      check(stopped && /is-stopped|is-fail/.test(stopped.cls) && stopped.command === "sleep 30", "Ctrl+C stops a running command", stopped);

      await d.type("sleep 40");
      await d.key("Return");
      await t.sleep(1200);
      await d.key("ctrl+z");
      const paused = await until(t, idle, null, 5000) && (await t.page(lastCard));
      check(paused && paused.command === "sleep 40", "Ctrl+Z hands the prompt back", paused);
      check(paused && /is-paused/.test(paused.cls) && /paused · fg brings it back/.test(paused.head) && !/Fix with AI/.test(paused.head) && !paused.fixes.length, "a command paused with Ctrl+Z is shown as paused, not as finished or failed", paused);
      const jobs = await run("jobs");
      check(/sleep 40/.test(jobs.body), "jobs lists the paused command", jobs.body);
      await d.type("fg");
      await d.key("Return");
      await t.sleep(1200);
      const resumed = await t.page(() => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return c?.classList.contains("is-running") && c.dataset.command === "fg"; });
      check(resumed, "fg brings the paused command back");
      await d.key("ctrl+c");
      await until(t, idle, null, 5000);
      const after = await run("jobs");
      check(!/sleep 40/.test(after.body), "after Ctrl+C no job is left", after.body);

      await clear();
      await d.type("cd su");
      await d.key("Tab");
      await t.sleep(900);
      const folder = await t.page(value);
      check(/^cd sub\/?\s*$/.test(folder), "Tab completes a folder", folder);
      await d.key("Escape");
      await clear();
      await d.type("ech");
      await d.key("Tab");
      await t.sleep(900);
      const cmd = await t.page(() => ({ value: document.getElementById("term-input").value, menu: [...document.querySelectorAll(".term-complete-row .term-complete-text")].map((x) => x.textContent).slice(0, 8) }));
      check(/^echo\b/.test(cmd.value) || cmd.menu.includes("echo"), "Tab completes a command", cmd);
      await d.key("Escape");
      await clear();
      const bashGit = shell !== "bash" || fs.existsSync("/usr/share/bash-completion/completions/git");
      if (bashGit) {
        await d.type("git checkout feature-al");
        await d.key("Tab");
        await t.sleep(1500);
        const branch = await t.page(() => ({ value: document.getElementById("term-input").value, menu: [...document.querySelectorAll(".term-complete-row .term-complete-text")].map((x) => x.textContent).slice(0, 8) }));
        check(/feature-alpha/.test(branch.value) || branch.menu.some((m) => /feature-alpha/.test(m)), "Tab completes a git branch", branch);
        await d.key("Escape");
        await clear();
      }

      await d.key("Up");
      await t.sleep(200);
      const up = await t.page(value);
      check(up === "jobs", "Up brings the last command back", up);
      await clear();
      await d.key("ctrl+r");
      await t.sleep(500);
      await d.type("cooper-t");
      await t.sleep(400);
      const found = await t.page(() => [...document.querySelectorAll(".term-search-list > *")].map((x) => x.textContent).slice(0, 3));
      await d.key("Return");
      await t.sleep(300);
      const taken = await t.page(value);
      check(taken === "echo cooper-tour", "Ctrl+R finds an earlier command", { found, taken });
      await clear();
      await d.type("echo coop");
      await t.sleep(500);
      const ghost = await t.page(() => document.querySelector(".term-ghost .term-ghost-rest")?.textContent || "");
      await d.key("End");
      await t.sleep(200);
      const accepted = await t.page(value);
      check(ghost === "er-tour" && accepted === "echo cooper-tour", "the grey suggestion shows and End takes it", { ghost, accepted });
      await clear();

      const card = '[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent && c.dataset.command === "echo cooper-tour")[0]';
      await t.page(new Function(card + ".scrollIntoView({ block: 'center' }); return true;"));
      await t.sleep(300);
      await d.left(card + '.querySelector("[data-act=toggle]")');
      const collapsed = await t.page(new Function("return " + card + ".classList.contains('collapsed')"));
      await d.left(card + '.querySelector("[data-act=toggle]")');
      const opened = await t.page(new Function("return !" + card + ".classList.contains('collapsed')"));
      check(collapsed && opened, "the collapse button folds and opens a card", { collapsed, opened });
      await d.left(card + '.querySelector("[data-act=copy]")');
      const copied = await until(t, () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).find((x) => /copied|could not copy/i.test(x)), null, 3000);
      check(/Output copied/.test(copied || ""), "the copy button copies the output", copied);
      const before = await t.page(() => [...document.querySelectorAll("#term-section .term-card")].length);
      await d.left(card + '.querySelector("[data-act=rerun]")');
      await until(t, (n) => [...document.querySelectorAll("#term-section .term-card")].length > n, before, 5000);
      await until(t, idle);
      const again = await t.page(lastCard);
      check(again.command === "echo cooper-tour" && /is-ok/.test(again.cls), "Run again runs the command once more", again);
      await d.left('document.getElementById("term-input")');

      await d.type("less long.txt");
      await d.key("Return");
      const live = await until(t, () => [...document.querySelectorAll(".term-live-pane")].some((n) => n.offsetParent && n.getBoundingClientRect().height > 100), null, 5000);
      await d.key("q");
      const lessDone = await until(t, idle, null, 5000) && (await t.page(lastCard));
      check(live && lessDone && /is-ok/.test(lessDone.cls), "less opens full screen and q closes it", { live, lessDone });

      const t0 = Date.now();
      const big = await run("seq 1 20000", 30000);
      const took = Date.now() - t0;
      check(/is-ok/.test(big.cls) && big.body.trim().endsWith("20000") && took < 12000, "20000 lines arrive quickly", { took, tail: big.body.slice(-30) });

      const typo = await run("gti --no-pager log --oneline");
      check(typo.code === "127" && typo.fixes.includes("Did you mean git --no-pager log --oneline"), "a mistyped command gets a did-you-mean fix", typo);

      const errors = await t.page(() => (window.__tourErrors || []).slice());
      check(!errors.length, "no script errors", errors);
      await t.page(() => { app.updateConfig("shell", "auto"); return true; });
      t.eq(problems, [], shell + ": " + problems.length + " problem(s)");
    },
  };
}

export default [tour("bash"), tour("zsh"), tour("fish")];
