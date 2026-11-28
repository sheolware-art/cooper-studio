import http from "node:http";

function server() {
  const seen = [];
  const s = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || "", type: req.headers["content-type"] || "", body });
      if (req.url === "/old") { res.writeHead(302, { location: "/hello" }); return res.end(); }
      if (req.url.startsWith("/hello")) { res.writeHead(200, { "content-type": "application/json", "x-hen": "rosie" }); return res.end(JSON.stringify({ hello: "world", n: 1 })); }
      if (req.url === "/items" && req.method === "POST") { res.writeHead(201, { "content-type": "application/json" }); return res.end(body); }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("nothing here");
    });
  });
  return new Promise((resolve) => s.listen(0, "127.0.0.1", () => resolve({ s, seen, url: "http://127.0.0.1:" + s.address().port })));
}

export default [
  {
    name: "errors show at the end of their line like Error Lens: only errors by default, warnings and notes when you choose them, nothing when off, and they follow the markers",
    async run(t) {
      const dir = t.dir("errorlens", { "a.js": "const a = 1;\nconst b = 2;\nconst c = 3;\n" });
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await app.openFile(dir + "/a.js");
          const model = editor.getModel();
          const S = monaco.MarkerSeverity;
          monaco.editor.setModelMarkers(model, "test", [
            { severity: S.Error, message: "b is not used\nsecond line", startLineNumber: 2, startColumn: 7, endLineNumber: 2, endColumn: 8 },
            { severity: S.Warning, message: "c could be inlined", startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 8 },
            { severity: S.Info, message: "a is fine", startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 },
          ]);
          const wait = async (n) => { await __t.until(() => app.errorLens.shown().length === n, 3000); return app.errorLens.shown(); };
          app.updateConfig("editorInlineErrors", "errors");
          out.errors = await wait(1);
          app.updateConfig("editorInlineErrors", "warnings");
          out.warnings = await wait(2);
          app.updateConfig("editorInlineErrors", "all");
          out.all = await wait(3);
          await __t.until(() => document.querySelectorAll(".monaco-editor .error-lens-text").length === 3, 3000);
          out.dom = [...document.querySelectorAll(".monaco-editor .error-lens-text")].map((x) => x.textContent.replace(/\s+/g, " ").trim()).sort();
          app.updateConfig("editorInlineErrors", "off");
          out.off = await wait(0);
          app.updateConfig("editorInlineErrors", "errors");
          monaco.editor.setModelMarkers(model, "test", []);
          out.cleared = await wait(0);
          out.select = [...document.querySelectorAll("#cfg-inlineerrors option")].map((o) => o.value);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 30000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.errors, [{ line: 2, text: "b is not used", kind: "error" }]);
      t.eq(r.warnings.map((x) => x.line + ":" + x.kind), ["2:error", "3:warning"]);
      t.eq(r.all.map((x) => x.line + ":" + x.kind), ["1:info", "2:error", "3:warning"]);
      t.eq(r.dom, ["a is fine", "b is not used", "c could be inlined"]);
      t.eq(r.off, []);
      t.eq(r.cleared, []);
      t.eq(r.select, ["off", "errors", "warnings", "all"]);
    },
  },
  {
    name: "the TODO tab lists TODO, FIXME, HACK, XXX and BUG notes of the project by file, filters them, opens a note at its line, and updates a file when it is saved",
    async run(t) {
      const dir = t.dir("todo-notes", {
        "src/app.js": "// TODO: split this file\nconst TODO_LIST = [];\nfunction f() {\n  return 1; // FIXME(rosie): wrong value\n}\n",
        "tools/run.py": "# HACK work around the old API\nprint('hi')\n",
        "docs/page.html": "<!-- XXX remove before launch -->\n<p>Hello</p>\n",
        "README.md": "nothing to do\n",
      });
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          app.todo.show();
          await __t.until(() => app.todo.items().length >= 4, 10000);
          out.items = app.todo.items().map((x) => x.rel + ":" + x.line + " " + x.tag + " " + x.text);
          out.count = document.getElementById("todo-count").textContent;
          out.view = document.getElementById("bottom-panel").dataset.view;
          out.files = [...document.querySelectorAll("#todo-content .todo-file .todo-file-name")].map((x) => x.textContent);
          const filter = document.getElementById("todo-filter");
          filter.value = "wrong";
          filter.dispatchEvent(new Event("input"));
          out.filtered = [...document.querySelectorAll("#todo-content .todo-row .todo-text")].map((x) => x.textContent);
          filter.value = "";
          filter.dispatchEvent(new Event("input"));
          const row = [...document.querySelectorAll("#todo-content .todo-row")].find((x) => /wrong value/.test(x.textContent));
          row.click();
          await __t.until(() => editor.getModel()?.uri.path.endsWith("/src/app.js") && editor.getPosition().lineNumber === 4, 5000);
          out.opened = editor.getModel().uri.path.split("/").slice(-2).join("/") + ":" + editor.getPosition().lineNumber;
          editor.getModel().setValue("// TODO: one note left\n");
          await app.saveFile();
          await __t.until(() => app.todo.items().filter((x) => x.rel === "src/app.js").length === 1, 5000);
          out.afterSave = app.todo.items().filter((x) => x.rel === "src/app.js").map((x) => x.line + " " + x.text);
          out.find = app.todo._find("x = 1 # TODO(ann): tidy up\n/* BUG: crashes */\nnotodo here");
          ui.bottomView("terminal");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 30000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.items, ["docs/page.html:1 XXX remove before launch", "src/app.js:1 TODO split this file", "src/app.js:4 FIXME wrong value", "tools/run.py:1 HACK work around the old API"]);
      t.ok(!r.items.some((x) => /TODO_LIST/.test(x)), "TODO_LIST is a name, not a note");
      t.eq(r.view, "todo");
      t.eq(r.count, String(r.items.length));
      t.eq(r.files, ["docs/page.html", "src/app.js", "tools/run.py"]);
      t.eq(r.filtered, ["wrong value"]);
      t.eq(r.opened, "src/app.js:4");
      t.eq(r.afterSave, ["1 one note left"]);
      t.eq(r.find, ["TODO:tidy up", "BUG:crashes"]);
    },
  },
  {
    name: "a .http file works like REST Client: requests between ### get a Send request lens, variables fill in, the answer with status, time, headers and pretty JSON shows under the request, redirects are followed, and only http and https can be sent",
    async run(t) {
      const srv = await server();
      try {
        const dir = t.dir("rest", {
          "api.http": "@host = " + srv.url + "\n@token = secret-42\n\n# @name hello\nGET {{host}}/hello?x=1\nAccept: application/json\n\n###\n\nPOST {{host}}/items\nContent-Type: application/json\nAuthorization: Bearer {{token}}\n\n{\"name\": \"Rosie\", \"eggs\": 3}\n\n###\nGET {{host}}/old\n\n###\nGET {{missing}}/x\n\n###\nGET file:///etc/passwd\n",
        });
        const r = await t.page(async (dir) => {
          const out = {};
          try {
            await __t.openFolder(dir);
            await __t.closeAll();
            await app.openFile(dir + "/api.http");
            const model = editor.getModel();
            out.lang = model.getLanguageId();
            const parsed = app.rest.parse(model.getValue());
            out.requests = parsed.requests.map((q) => q.method + " " + q.url + " @" + q.line + "-" + q.end + (q.name ? " " + q.name : ""));
            out.post = { headers: parsed.requests[1].headers, body: parsed.requests[1].body };
            const one = await app.rest.send(model, 0);
            out.one = { status: one.status, headers: one.headers.find(([k]) => k.toLowerCase() === "x-hen")?.[1] };
            await __t.until(() => document.querySelector(".rest-response .rest-body"), 5000);
            out.zone = document.querySelector(".rest-response .rest-status").textContent + " | " + document.querySelector(".rest-response .rest-body").textContent;
            [...document.querySelectorAll(".rest-response .rest-btn")].find((b) => /^Headers/.test(b.textContent)).click();
            await __t.until(() => document.querySelector(".rest-response .rest-headers"), 3000);
            out.headersShown = /x-hen: rosie/.test(document.querySelector(".rest-response .rest-headers").textContent);
            const two = await app.rest.send(model, 1);
            out.two = { status: two.status, body: two.body };
            const three = await app.rest.send(model, 2);
            out.three = { status: three.status, url: three.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, "") };
            out.missing = await app.rest.send(model, 3).then(() => "sent", (e) => String(e?.message || e));
            out.file = await app.rest.send(model, 4);
            out.zones = app.rest.responses().length;
            editor.setPosition({ lineNumber: 12, column: 1 });
            out.cursor = app.rest.atCursor()?.index;
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, dir, 40000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.lang, "http");
        t.eq(r.requests.map((x) => x.replace(/@\d+-\d+/, "@")), ["GET {{host}}/hello?x=1 @ hello", "POST {{host}}/items @", "GET {{host}}/old @", "GET {{missing}}/x @", "GET file:///etc/passwd @"]);
        t.eq(r.post, { headers: [["Content-Type", "application/json"], ["Authorization", "Bearer {{token}}"]], body: "{\"name\": \"Rosie\", \"eggs\": 3}" });
        t.eq(r.one, { status: 200, headers: "rosie" });
        t.eq(r.zone, "200 OK | {\n  \"hello\": \"world\",\n  \"n\": 1\n}");
        t.eq(r.headersShown, true);
        t.eq(r.two, { status: 201, body: "{\"name\": \"Rosie\", \"eggs\": 3}" });
        t.eq(r.three, { status: 200, url: "/hello" });
        t.ok(/No value for \{\{missing\}\}/.test(r.missing), r.missing);
        t.eq(r.file, { error: "Only http:// and https:// addresses can be sent" });
        t.eq(r.cursor, 1);
        const post = srv.seen.find((x) => x.method === "POST");
        t.eq([post.auth, post.type, post.body], ["Bearer secret-42", "application/json", "{\"name\": \"Rosie\", \"eggs\": 3}"]);
        t.ok(srv.seen.some((x) => x.url === "/hello?x=1"), JSON.stringify(srv.seen));
      } finally {
        srv.s.close();
      }
    },
  },
];
