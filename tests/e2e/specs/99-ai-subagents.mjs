import { reply } from "../fakeai.mjs";

const isHelper = (json) => JSON.stringify(json.system || "").includes("You are a helper that the main assistant started");
const firstUser = (json) => {
  const c = json.messages[0].content;
  return typeof c === "string" ? c : c.map((b) => b.text || "").join("\n");
};

export default [
  {
    name: "the assistant sends helpers that research in parallel with read-only tools, shows them in Tasks, and gets their reports back together",
    async run(t) {
      const dir = t.dir("subagents", {
        "api/users.js": "export function login(user) { return checkPassword(user); }\n",
        "web/cart.js": "export function addToCart(item) { cart.push(item); }\n",
      });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      const helperTools = [];
      let main = 0;
      t.ai.state.claude.push(...Array.from({ length: 12 }, () => (json) => {
        if (isHelper(json)) {
          helperTools.push(json.tools.map((x) => x.name));
          const job = firstUser(json);
          const file = /login/.test(job) ? "api/users.js" : "web/cart.js";
          if (json.messages.length === 1) return { blocks: [reply.tool("read_file", { path: file })], delay: 20 };
          return { blocks: [reply.text(/login/.test(job) ? "Login is in api/users.js:1 and calls checkPassword." : "The cart is in web/cart.js:1 (addToCart).")] };
        }
        main++;
        if (main === 1) return { blocks: [reply.tool("run_subagents", { tasks: [{ title: "Find login", prompt: "Find where login is handled and report the file and line." }, { title: "Find cart", prompt: "Find where items are added to the cart." }] })] };
        return { blocks: [reply.text("Both found.")] };
      }));
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("where are login and the cart handled?");
          out.asked = !!document.querySelector("#panel-ai .ai-approve");
          out.card = [...document.querySelectorAll("#panel-ai .ai-tool")].map((c) => c.querySelector(".ai-tool-name").textContent + " · " + c.querySelector(".ai-tool-state").textContent);
          out.tasks = app.aiTasks.list().filter((x) => x.kind === "helper").map((x) => x.title + " · " + x.status).sort();
          out.saved = (await __TAURI__.core.invoke("ai_chat_list", { root: app.explorer.root() })).map((c) => c.title);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.asked, false, "helpers only read, so even Ask first mode does not ask");
      t.eq(r.card, ["Helpers · 2 results"]);
      t.eq(r.tasks, ["Helper: Find cart · done", "Helper: Find login · done"]);
      t.ok(!r.saved.some((x) => /Helper/.test(x)), "helpers are not saved as chats");
      const reqs = t.ai.claudeRequests().map((x) => x.body).filter((b) => !isHelper(b));
      const result = reqs.at(-1).messages.at(-1).content.find((b) => b.type === "tool_result").content;
      t.ok(/## Helper 1: Find login\nLogin is in api\/users\.js:1 and calls checkPassword\./.test(result) && /## Helper 2: Find cart\nThe cart is in web\/cart\.js:1 \(addToCart\)\./.test(result), result);
      t.ok(helperTools.length >= 2 && helperTools.every((list) => list.includes("read_file") && !list.includes("write_file") && !list.includes("run_command") && !list.includes("run_subagents")), JSON.stringify(helperTools[0]));
    },
  },
];
