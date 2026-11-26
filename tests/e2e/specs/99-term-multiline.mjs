import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "multi-line commands: a pasted loop or heredoc runs as one command, Shift+Enter adds a line, and the command line keeps the keyboard after programs end or a click on the output",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("term-multi", { "a.txt": "x\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; }, dir);
      await t.sleep(2500);

      const state = () => t.page(() => {
        const s = app.terminalSessions().find((x) => x.view.style.display !== "none");
        const cards = [...s.pane.querySelectorAll(".term-card")];
        const c = cards[cards.length - 1];
        return { running: !!s.running, cards: cards.length, card: c?.className || "", head: c?.querySelector(".term-card-cmd")?.textContent || "", body: c?.querySelector(".term-card-body")?.innerText || "", focus: document.activeElement?.id || document.activeElement?.className || "" };
      });
      const idle = async (ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const s = await state(); if (!s.running) return s; await t.sleep(200); } return null; };
      const paste = async (text) => {
        await d.left('document.getElementById("term-input")');
        return t.page((text) => {
          const input = document.getElementById("term-input");
          const dt = new DataTransfer();
          dt.setData("text/plain", text);
          input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
          const box = document.getElementById("term-multi");
          return { open: !!box && box.style.display !== "none", value: box?.value || "", focus: document.activeElement?.id };
        }, text);
      };

      const before = (await state()).cards;
      const p1 = await paste("for i in 1 2 3\ndo\n  echo loop-$i\ndone\n");
      t.ok(p1.open && p1.focus === "term-multi" && p1.value === "for i in 1 2 3\ndo\n  echo loop-$i\ndone", "a multi-line paste opens the multi-line box: " + JSON.stringify(p1));
      t.ok(!(await state()).running, "pasting alone does not run anything yet");
      await d.key("Return");
      const s1 = await idle();
      t.ok(s1 && /is-ok/.test(s1.card) && /loop-1\s+loop-2\s+loop-3/.test(s1.body) && s1.cards === before + 1, "Enter runs the whole loop as one command: " + JSON.stringify(s1));
      t.ok(/for i in 1 2 3\s+·\s+4 lines/.test(s1.head), "the card shows the first line and the line count: " + s1.head);
      t.ok(await t.page(() => document.getElementById("term-multi").style.display === "none" && document.activeElement?.id === "term-input"), "the box closes and the one-line field gets the keyboard back");

      await paste("cat <<EOF\nheredoc-line-1\nheredoc-line-2\nEOF");
      await d.key("Return");
      const s2 = await idle();
      t.ok(s2 && /is-ok/.test(s2.card) && /heredoc-line-1\s+heredoc-line-2/.test(s2.body), "a pasted heredoc runs: " + JSON.stringify(s2));

      await d.left('document.getElementById("term-input")');
      await d.type("echo first-part");
      await d.key("shift+Return");
      t.ok(await t.page(() => { const b = document.getElementById("term-multi"); return b.style.display !== "none" && document.activeElement === b && b.value === "echo first-part\n"; }), "Shift+Enter opens the box with a new line");
      await d.type("echo second-part");
      await d.key("shift+Return");
      await d.type("echo third-part");
      t.ok(await t.page(() => document.getElementById("term-multi").offsetHeight > document.getElementById("term-input").offsetHeight * 1.8 || document.getElementById("term-multi").offsetHeight > 40), "the box grows with its lines");
      await d.key("Return");
      const s3 = await idle();
      t.ok(s3 && /first-part\s+second-part\s+third-part/.test(s3.body), "all typed lines run: " + JSON.stringify(s3));

      await d.left('document.getElementById("term-input")');
      await d.type("echo keep-me");
      await d.key("shift+Return");
      await d.key("BackSpace");
      await d.key("Escape");
      t.eq(await t.page(() => ({ v: document.getElementById("term-input").value, f: document.activeElement?.id })), { v: "echo keep-me", f: "term-input" }, "Esc on a single line goes back to the one-line field with the text");
      await d.key("ctrl+c");

      await d.key("Up");
      t.ok(await t.page(() => { const b = document.getElementById("term-multi"); return b.style.display !== "none" && /echo third-part$/.test(b.value); }), "Up brings back a multi-line command into the box");
      await d.key("ctrl+c");
      t.ok(await t.page(() => document.getElementById("term-multi").style.display === "none" && document.activeElement?.id === "term-input"), "Ctrl+C closes the box");

      await d.left('document.getElementById("term-input")');
      await d.type("seq 1 60 | less");
      await d.key("Return");
      await t.sleep(1800);
      t.ok(await t.page(() => !!document.activeElement?.closest?.(".term-live-pane")), "less gets the keyboard");
      await d.key("q");
      await idle(5000);
      await t.sleep(400);
      await d.type("echo after-less");
      t.eq(await t.page(() => document.getElementById("term-input").value), "echo after-less", "after less quits, typing goes to the command line");
      await d.key("Return");
      await idle();

      await d.left('document.getElementById("term-input")');
      await d.type("python3 -q");
      await d.key("Return");
      await t.sleep(2000);
      await d.type("print(6*7)");
      await d.key("Return");
      await t.sleep(600);
      await d.type("exit()");
      await d.key("Return");
      await idle(6000);
      await t.sleep(400);
      await d.type("echo after-python");
      t.eq(await t.page(() => document.getElementById("term-input").value), "echo after-python", "after python exits, typing goes to the command line");
      await d.key("ctrl+c");

      await t.page(() => { document.activeElement?.blur?.(); return document.activeElement?.tagName; });
      await d.left('[...[...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent).querySelectorAll(".term-card-body .log-line")].pop()');
      await t.sleep(200);
      t.eq(await t.page(() => document.activeElement?.id), "term-input", "a click on the output gives the command line the keyboard");
      await d.type("echo clicked");
      t.eq(await t.page(() => document.getElementById("term-input").value), "echo clicked", "and typing lands there");
      await d.key("ctrl+c");
    },
  },
];
