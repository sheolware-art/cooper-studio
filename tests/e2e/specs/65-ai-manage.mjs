import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";
import { FAKE_MCP } from "./63-mcp.mjs";

async function fresh(t, dir, mode) {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

const chat = async ({ text }) => {
  const asked = [];
  const done = app.aiChat.send(text);
  let finished = false;
  done.finally(() => { finished = true; });
  while (!finished) {
    if (app.aiChat.state().pending) {
      const box = document.querySelector("#panel-ai .ai-approve");
      asked.push(box?.parentElement?.textContent || "");
      box.querySelector(".modal-btn.primary").click();
    }
    await __t.sleep(100);
  }
  await done;
  return asked;
};

const results = (t) => t.ai.claudeRequests().slice(1).map((q) => q.body.messages[q.body.messages.length - 1].content[0]);

export default [
  {
    name: "the assistant finds, installs, refuses to reinstall and removes an add-on, and explains what an add-on still needs",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("ai-addon-stage", { starpls: "#!/bin/sh\necho starpls 1.0\n" });
      fs.chmodSync(path.join(stage, "starpls"), 0o755);
      const out = path.join(t.downloads, "starpls-test.tar.gz");
      fs.rmSync(out, { force: true });
      t.sh("tar", ["-czf", out, "-C", stage, "starpls"]);
      const dir = t.dir("ai-addon", { "BUILD.bazel": "" });
      await fresh(t, dir, "ask");
      const needsErl = !t.has("erl");
      t.ai.state.claude.push(
        { blocks: [reply.tool("list_addons", { filter: "starlark" })] },
        { blocks: [reply.tool("install_addon", { id: "starpls" })] },
        { blocks: [reply.tool("install_addon", { id: "starpls" })] },
        { blocks: [reply.tool("install_addon", { id: needsErl ? "elp" : "no-such-addon" })] },
        { blocks: [reply.tool("remove_addon", { id: "starpls" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async ({ chatSrc }) => {
        const chat = eval("(" + chatSrc + ")");
        await window.__TAURI__.core.invoke("tool_remove", { id: "starpls" }).catch(() => {});
        const out = {};
        try {
          out.asked = await chat({ text: "set up Bazel support" });
          out.after = (await app.addons.catalog()).find((a) => a.id === "starpls").installed;
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, { chatSrc: chat.toString() }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const res = results(t);
      t.ok(/^starpls — Starlark and Bazel \(starpls, lsp\): not installed$/.test(res[0].content), res[0].content);
      t.ok(!res[1].is_error && /starpls .* is installed and switched on/.test(res[1].content), res[1].content);
      t.ok(res[2].is_error && /already installed/.test(res[2].content), res[2].content);
      t.ok(res[3].is_error && (needsErl ? /needs erl first/.test(res[3].content) : /no add-on with id/.test(res[3].content)), res[3].content);
      t.ok(!res[4].is_error && /Removed the starpls add-on/.test(res[4].content), res[4].content);
      t.eq(r.asked.length, 2);
      t.ok(/Install add-on/.test(r.asked[0]) && /Remove add-on/.test(r.asked[1]), JSON.stringify(r.asked));
      t.eq(r.after, false);
    },
  },
  {
    name: "the assistant connects an MCP server (always asking first), uses its tool right away, sees variable names but not secrets, rewrites mcp.json and Cooper reconnects, then removes it",
    async run(t) {
      const bin = t.dir("ai-mcp-bin", { "fake-mcp.js": FAKE_MCP });
      const dir = t.dir("ai-mcp", { "README.md": "x\n" });
      await fresh(t, dir, "full");
      const configPath = await t.page(async () => window.__TAURI__.core.invoke("mcp_config_path"), null, 10000);
      const server = { command: process.execPath, args: [path.join(bin, "fake-mcp.js")] };
      t.ai.state.claude.push(
        { blocks: [reply.tool("add_mcp_server", { name: "hens", ...server, env: { HEN_TOKEN: "s3cret-value" } })] },
        { blocks: [reply.tool("mcp__hens__count_eggs", {})] },
        { blocks: [reply.tool("list_mcp_servers", {})] },
        { blocks: [reply.tool("write_file", { path: configPath, content: JSON.stringify({ mcpServers: { hens: server, coop: server } }, null, 2) })] },
        { blocks: [reply.tool("remove_mcp_server", { name: "coop" })] },
        { blocks: [reply.tool("remove_mcp_server", { name: "hens" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async ({ chatSrc }) => {
        const chat = eval("(" + chatSrc + ")");
        const out = {};
        try {
          out.asked = await chat({ text: "connect my hens server" });
          out.servers = app.mcp.servers().length;
          out.config = JSON.parse(await app.fsx.readText(await window.__TAURI__.core.invoke("mcp_config_path")));
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, { chatSrc: chat.toString() }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const res = results(t);
      t.ok(!res[0].is_error && /hens is connected · its 3 tools/.test(res[0].content) && /count_eggs, lay_egg, broken/.test(res[0].content), res[0].content);
      t.ok(t.ai.claudeRequests()[1].body.tools.some((x) => x.name === "mcp__hens__count_eggs"), "new tools reach the next request");
      t.ok(/There are 3 eggs/.test(res[1].content), res[1].content);
      const listed = JSON.parse(res[2].content);
      t.eq(listed[0].env, ["HEN_TOKEN"]);
      t.ok(!res[2].content.includes("s3cret"), res[2].content);
      t.ok(/Cooper reconnected the MCP servers:\nhens: connected, 3 tools\ncoop: connected, 3 tools/.test(res[3].content), res[3].content);
      t.ok(/Removed the coop MCP server/.test(res[4].content) && /Removed the hens MCP server/.test(res[5].content), res[4].content + res[5].content);
      t.eq(r.asked.length, 2);
      t.ok(/Add MCP server/.test(r.asked[0]) && /with HEN_TOKEN/.test(r.asked[0]) && !r.asked[0].includes("s3cret"), r.asked[0]);
      t.ok(/mcp\.json/.test(r.asked[1]), r.asked[1]);
      t.eq(r.servers, 0);
      t.eq(r.config, { mcpServers: {} });
    },
  },
];
