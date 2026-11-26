import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const NB = {
  cells: [
    { cell_type: "markdown", metadata: {}, source: ["# Farm\n", "Counting **eggs**."] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["eggs = 3\n", "print('eggs:', eggs)\n", "eggs * 2"] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["import sys\n", "print('careful', file=sys.stderr)\n", "class Hen:\n", "    def _repr_html_(self):\n", "        return '<b class=\"hen\">Cluck</b>'\n", "    def _repr_svg_(self):\n", "        return '<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"><rect width=\"10\" height=\"10\"/></svg>'\n", "Hen()"] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["eggs / 0"] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["print('never')"] },
  ],
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" }, custom: { keep: true } },
  nbformat: 4, nbformat_minor: 5,
};

export default [
  {
    name: "a .ipynb file opens as a notebook: cells run in a real Python kernel that keeps variables, rich output, errors and stderr show, Run all stops at an error, and saving writes standard nbformat",
    needs: ["python3"],
    async run(t) {
      const dir = t.dir("nb", { "farm.ipynb": JSON.stringify(NB, null, 1) });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const cells = () => [...document.querySelectorAll(".nb-cell")];
        try {
          await __t.openFolder(dir);
          await app.openFile(dir + "/farm.ipynb");
          await __t.until(() => cells().length === 5, 15000);
          out.md = cells()[0].querySelector(".nb-md :is(h1,h2,h3,h4,.ai-h)")?.textContent + "|" + cells()[0].querySelector(".nb-md strong")?.textContent;
          out.mdHtml = cells()[0].querySelector(".nb-md").innerHTML.slice(0, 200);
          out.editors = document.querySelectorAll(".nb-editor .monaco-editor").length;
          [...document.querySelectorAll(".nb-top button")].find((b) => b.textContent === "Run all").click();
          await __t.until(() => /\[3\]/.test(cells()[3].querySelector(".nb-count")?.textContent || ""), 30000);
          await __t.sleep(300);
          out.c1 = [...cells()[1].querySelectorAll(".nb-outputs > *")].map((x) => x.tagName + ":" + x.textContent.trim());
          out.c2 = [...cells()[2].querySelectorAll(".nb-outputs > *")].map((x) => x.tagName + ":" + (x.className || ""));
          const frame = cells()[2].querySelector("iframe.nb-html");
          await __t.until(() => frame?.contentDocument?.querySelector(".hen"), 5000).catch(() => {});
          out.html = frame?.contentDocument?.querySelector(".hen")?.textContent;
          out.sandbox = frame?.getAttribute("sandbox");
          out.err = cells()[3].querySelector(".nb-error")?.textContent || "";
          out.last = cells()[4].querySelector(".nb-count").textContent + "|" + cells()[4].querySelectorAll(".nb-outputs > *").length;
          out.kernel = document.querySelector(".nb-kernel").textContent;
          out.dirtyTab = !!document.querySelector('.tab.dirty, .tab.is-dirty, .tab[data-dirty="true"]') || app.notebook.isDirty(dir + "/farm.ipynb");
          const ed = monaco.editor.getEditors().find((e) => e.getValue().startsWith("print('never')"));
          ed.setValue("import time\nfor i in range(200):\n    time.sleep(0.05)\nprint('done')");
          cells()[4].querySelector(".nb-gutter button").click();
          await __t.sleep(800);
          out.running = cells()[4].classList.contains("is-running");
          [...document.querySelectorAll(".nb-top button")].find((b) => b.title === "Interrupt the running cell").click();
          await __t.until(() => /KeyboardInterrupt/.test(cells()[4].querySelector(".nb-error")?.textContent || ""), 10000);
          out.interrupted = /KeyboardInterrupt/.test(cells()[4].querySelector(".nb-error")?.textContent || "");
          await __t.until(() => !cells()[4].classList.contains("is-running"), 10000);
          out.same = monaco.editor.getEditors().find((e) => e.getContainerDomNode().closest(".nb-cell") === cells()[4]) === ed;
          ed.setValue("eggs + 1");
          cells()[4].querySelector(".nb-gutter button").click();
          await __t.until(() => /^PRE:4$/.test([...cells()[4].querySelectorAll(".nb-outputs > *")].map((x) => x.tagName + ":" + x.textContent.trim()).join(",")), 10000);
          out.kept = [...cells()[4].querySelectorAll(".nb-outputs > *")].map((x) => x.textContent.trim()).join(",");

          editor.focus();
          await app.saveFile();
          out.dirtyAfter = app.notebook.isDirty(dir + "/farm.ipynb");
        } catch (e) { out.error = String(e?.message || e); }
        finally { await __t.closeAll(); }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.md, "Farm|eggs", r.mdHtml);
      t.eq(r.editors, 4);
      t.eq(r.c1, ["PRE:eggs: 3", "PRE:6"]);
      t.eq(r.c2, ["PRE:nb-stream is-err", "IFRAME:nb-html"]);
      t.eq(r.html, "Cluck");
      t.eq(r.sandbox, "allow-same-origin");
      t.ok(/ZeroDivisionError: division by zero/.test(r.err) && /<cell 3>/.test(r.err) && /eggs \/ 0/.test(r.err), r.err);
      t.eq(r.last, "[ ]|0");
      t.ok(/^Python 3\.\d+\.\d+ · idle$/.test(r.kernel), r.kernel);
      t.eq(r.dirtyTab, true);
      t.eq(r.running, true);
      t.eq(r.interrupted, true);
      t.eq(r.same, true);
      t.eq(r.kept, "4");
      t.eq(r.dirtyAfter, false);
      const saved = JSON.parse(fs.readFileSync(path.join(dir, "farm.ipynb"), "utf8"));
      t.eq(saved.nbformat, 4);
      t.eq(saved.metadata.custom, { keep: true });
      t.eq(saved.cells.map((c) => c.cell_type), ["markdown", "code", "code", "code", "code"]);
      t.eq(saved.cells[1].source, ["eggs = 3\n", "print('eggs:', eggs)\n", "eggs * 2"]);
      t.eq(saved.cells[1].execution_count, 1);
      t.eq(saved.cells[1].outputs.map((o) => o.output_type), ["stream", "execute_result"]);
      t.eq(saved.cells[1].outputs[1].data["text/plain"], "6");
      t.eq(saved.cells[3].outputs[0].ename, "ZeroDivisionError");
      t.eq(saved.cells[4].source, ["eggs + 1"]);
      t.ok(saved.cells.every((c) => typeof c.id === "string" && c.id.length), "cell ids");
    },
  },
  {
    name: "the assistant creates a notebook, adds cells, runs them and reads the results",
    needs: ["python3"],
    async run(t) {
      const dir = t.dir("nb-ai", { "README.md": "x\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("full");
        app.aiChat.newChat(true);
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_notebook", { path: "hens.ipynb", action: "insert", index: 0, cell_type: "markdown", source: "# Hens" })] },
        { blocks: [reply.tool("edit_notebook", { path: "hens.ipynb", action: "insert", index: 1, cell_type: "code", source: "hens = ['Ada', 'Bea']\nlen(hens)" })] },
        { blocks: [reply.tool("run_notebook", { path: "hens.ipynb", cells: "all" })] },
        { blocks: [reply.tool("read_notebook", { path: "hens.ipynb" })] },
        { blocks: [reply.text("There are 2 hens.")] },
      );
      await t.page(async () => { await app.aiChat.send("make a hen notebook"); return true; }, null, 60000);
      const res = t.ai.claudeRequests().slice(1).map((q) => q.body.messages[q.body.messages.length - 1].content[0]);
      t.ok(/it now has 1 cells/.test(res[0].content) && /it now has 2 cells/.test(res[1].content), res[0].content + res[1].content);
      const run = res[2].content;
      t.ok(/Kernel: Python 3\./.test(run) && /"output": "2"/.test(run) && /"count": 1/.test(run), run);
      const read = JSON.parse(res[3].content);
      t.eq(read.map((c) => [c.type, c.source, c.output]), [["markdown", "# Hens", ""], ["code", "hens = ['Ada', 'Bea']\nlen(hens)", "2"]]);
      const saved = JSON.parse(fs.readFileSync(path.join(dir, "hens.ipynb"), "utf8"));
      t.eq(saved.cells[1].outputs[0].data["text/plain"], "2");
      await t.page(async () => { await __t.closeAll(); return true; }, null, 10000);
    },
  },
];
