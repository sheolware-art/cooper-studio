const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listing(port, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
      const m = html.match(/socket\/\d+\/\d+\/WebPage/);
      if (m) return m[0];
    } catch (_) {}
    await sleep(250);
  }
  throw new Error("the app's web inspector did not come up");
}

export async function connect(port, { timeoutMs = 30000 } = {}) {
  const path = await listing(port, timeoutMs);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/${path}`);
  let target = null;
  let outer = 0;
  let inner = 0;
  const waiting = new Map();
  const events = [];
  let closed = false;

  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Target.targetCreated" && m.params?.targetInfo?.type === "page") target = m.params.targetInfo.targetId;
    if (m.method === "Target.targetCreated" && !target) target = m.params.targetInfo.targetId;
    if (m.method === "Target.dispatchMessageFromTarget") {
      const x = JSON.parse(m.params.message);
      if (x.id && waiting.has(x.id)) {
        waiting.get(x.id)(x);
        waiting.delete(x.id);
      } else if (x.method) {
        events.push(x);
        if (events.length > 200) events.shift();
      }
    }
  };
  ws.onclose = () => {
    closed = true;
    for (const resolve of waiting.values()) resolve({ error: { message: "inspector connection closed" } });
    waiting.clear();
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("could not open the inspector socket"));
  });
  for (let i = 0; i < 100 && !target; i++) await sleep(50);
  if (!target) throw new Error("no page target in the inspector");

  function call(method, params = {}, ms = 30000) {
    if (closed) return Promise.reject(new Error("inspector connection closed"));
    const id = ++inner;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`${method} timed out after ${ms} ms (is the page frozen?)`));
      }, ms);
      waiting.set(id, (x) => {
        clearTimeout(timer);
        if (x.error) reject(new Error(x.error.message || JSON.stringify(x.error)));
        else resolve(x.result || {});
      });
      ws.send(JSON.stringify({ id: ++outer, method: "Target.sendMessageToTarget", params: { targetId: target, message: JSON.stringify({ id, method, params }) } }));
    });
  }

  async function evaluate(source, ms = 60000) {
    const expression = "(async () => { try { const v = await (" + source + "); return JSON.stringify({ ok: v === undefined ? null : v }); }" +
      " catch (e) { const m = String((e && e.message) || e); const s = String((e && e.stack) || String()); return JSON.stringify({ error: s && !s.includes(m) ? m + String.fromCharCode(10) + s : (s || m) }); } })()";
    const first = await call("Runtime.evaluate", { expression }, ms);
    if (first.wasThrown) throw new Error("page error: " + (first.result?.description || JSON.stringify(first.result)));
    const objectId = first.result?.objectId;
    const done = objectId
      ? await call("Runtime.awaitPromise", { promiseObjectId: objectId, returnByValue: true }, ms)
      : { result: first.result };
    const raw = done.result?.value;
    if (typeof raw !== "string") throw new Error("unexpected inspector reply: " + JSON.stringify(done).slice(0, 300));
    const parsed = JSON.parse(raw);
    if (parsed.error) throw new Error(parsed.error);
    return parsed.ok;
  }

  async function script(source, ms = 30000) {
    const res = await call("Runtime.evaluate", { expression: source, returnByValue: true }, ms);
    if (res.wasThrown) throw new Error("page error: " + (res.result?.description || JSON.stringify(res.result)));
    return res.result?.value;
  }

  return {
    call,
    evaluate,
    script,
    events,
    close: () => { try { ws.close(); } catch (_) {} },
    get closed() { return closed; },
  };
}
