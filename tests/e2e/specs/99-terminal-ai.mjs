import { reply } from "../fakeai.mjs";

const prep = `
  const runIn = async (line, opts = {}) => {
    const s = await app.runCommand(line, { remember: false, ...opts });
    await __t.until(() => s && !s.running, 20000);
    await __t.until(() => ![...s.pane.querySelectorAll(".term-card")].some((c) => c.classList.contains("is-running")), 5000);
    return s;
  };
  const key = (target, init) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
`;

async function reset(t, dir) {
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    app.splitTerminal(false);
    if (!document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel("terminal");
    ui.bottomView?.("terminal");
    return true;
  }, dir, 20000);
}

export default [
  {
    name: "Ctrl+K in the terminal starts a request for the AI, the request carries what the terminal just showed, and a risky command gets a warning before you run it",
    async run(t) {
      const dir = t.dir("tai-more", {});
      await reset(t, dir);
      await t.page(async (key) => { if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key); app.ai.setProvider("claude"); return true; }, t.ai.key);
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("rm -rf build")] });
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        const s = await runIn("ls no-such-file-xyz", { cwd: dir });
        const cards = s.pane.querySelectorAll(".term-card").length;
        const input = document.getElementById("term-input");
        input.focus();
        input.value = "";
        key(input, { key: "k", code: "KeyK", ctrlKey: true });
        const afterK = input.value;
        input.value = "clean up after that error";
        key(input, { key: "k", code: "KeyK", ctrlKey: true });
        const prefixed = input.value;
        key(input, { key: "Enter", code: "Enter" });
        await __t.until(() => input.value === "rm -rf build", 10000);
        const hint = document.querySelector(".term-ai-hint");
        const out = { afterK, prefixed, value: input.value, hint: hint?.textContent, risky: hint?.classList.contains("is-risky"), ran: s.pane.querySelectorAll(".term-card").length !== cards };
        key(input, { key: "Escape", code: "Escape" });
        out.after = input.value;
        return out;
      })()`), dir, 30000);
      t.eq(r, {
        afterK: "# ",
        prefixed: "# clean up after that error",
        value: "rm -rf build",
        hint: "AI suggestion · check it first: it deletes files · Enter runs it · Esc clears",
        risky: true,
        ran: false,
        after: "",
      });
      const body = t.ai.claudeRequests()[0].body;
      const sent = JSON.stringify(body.messages);
      t.ok(sent.includes("Request: clean up after that error"), sent);
      t.ok(sent.includes("What the terminal showed lately") && sent.includes("no-such-file-xyz"), sent.slice(0, 1500));
    },
  },
];
