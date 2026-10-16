// Dev-Werkzeug: führt JavaScript im laufenden VX-Fenster aus (Chrome DevTools Protocol).
// App starten mit: $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"; npm run tauri dev
// Dann: node scripts/cdp-eval.mjs "document.title"
const expr = process.argv[2];
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("localhost:1420"));
if (!page) throw new Error("VX-Seite nicht gefunden: " + JSON.stringify(targets.map((t) => t.url)));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
ws.send(
  JSON.stringify({
    id: 1,
    method: "Runtime.evaluate",
    params: { expression: expr, awaitPromise: true, returnByValue: true },
  }),
);
const msg = await new Promise((r) =>
  ws.addEventListener("message", (e) => r(JSON.parse(e.data)), { once: true }),
);
const ex = msg.result?.exceptionDetails;
if (ex) console.error("FEHLER im Fenster:", ex.exception?.description ?? ex.text);
else console.log(JSON.stringify(msg.result?.result?.value ?? msg.result ?? msg, null, 2));
ws.close();
