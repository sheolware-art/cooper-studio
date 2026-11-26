import fs from "node:fs";
import path from "node:path";

async function until(t, fn, arg, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(300);
  }
  return false;
}

const real = () => !!process.env.GEMINI_API_KEY && !!process.env.COOPER_REAL_AI;

async function start(t, dir) {
  return t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    await app.ai.setKey("gemini", key);
    app.ai.setProvider("gemini");
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", true);
    app.aiChat.open();
    return app.ai.settings().model;
  }, { dir, key: process.env.GEMINI_API_KEY }, 60000);
}

async function ask(t, text) {
  return t.page(async (text) => {
    const before = document.querySelectorAll("#panel-ai .ai-assistant").length;
    await app.aiChat.send(text);
    const all = [...document.querySelectorAll("#panel-ai .ai-assistant")];
    return { said: all.slice(before).map((n) => n.textContent).join("\n").trim(), errors: [...document.querySelectorAll("#panel-ai .ai-error, #panel-ai .ai-tool-err")].map((n) => n.textContent).join(" | ") };
  }, text, 240000);
}

export default [
  {
    name: "a real Gemini model answers, creates a file with its tools, edits it, and Cooper shows the work (run with GEMINI_API_KEY and COOPER_REAL_AI=1)",
    async run(t) {
      if (!real()) t.skip("needs a real key: GEMINI_API_KEY=… COOPER_REAL_AI=1 node tests/e2e/run.mjs --headless \"real-gemini ›\"");
      const dir = t.dir("real-gemini", { "README.md": "# Farm\n" });
      try {
        const model = await start(t, dir);
        t.log?.("model: " + model);
        console.log("    model: " + model);

        const hi = await ask(t, "Reply with exactly the word: cluck");
        console.log("    answer: " + hi.said.slice(0, 200));
        t.eq(hi.errors, "", "no errors");
        t.ok(/cluck/i.test(hi.said), "it answers: " + hi.said.slice(0, 200));

        const made = await ask(t, "Create the file hens.py containing a function count_hens() that returns 3, and a line at the bottom that prints count_hens(). Use your write_file tool. Do not run anything.");
        console.log("    after write: " + made.said.slice(0, 200));
        const file = path.join(dir, "hens.py");
        t.ok(fs.existsSync(file), "hens.py was created: " + made.said.slice(0, 300) + " " + made.errors);
        const text = fs.readFileSync(file, "utf8");
        t.ok(/def count_hens\(/.test(text) && /return 3/.test(text), text);
        t.ok(await until(t, (p) => app.explorer.active() === p, file, 5000), "Cooper opened the file it wrote");
        t.eq(await t.page((p) => app.aiLive.marks().get(p), file), "new", "and marked it as new in the tree");

        const edited = await ask(t, "In hens.py change count_hens so it returns 7 instead of 3. Use your edit_file tool.");
        console.log("    after edit: " + edited.said.slice(0, 200));
        const after = fs.readFileSync(file, "utf8");
        t.ok(/return 7/.test(after) && !/return 3/.test(after), after);
        t.ok(await until(t, () => editor.getModel().getAllDecorations().some((d) => d.options.className === "ai-changed-line"), null, 4000), "the changed line lights up");
        t.eq(edited.errors, "", "no tool errors");
      } finally {
        await t.page(async () => { await app.ai.clearKey("gemini"); return true; }).catch(() => {});
      }
    },
  },
];
