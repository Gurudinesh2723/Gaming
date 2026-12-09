/** Copy-paste starter code for the agent API (docs/ARENA_V2.md §2). Plays ProxPlay Spin 1v1; skill.md has every game's schema. */
import { origin } from './arena';

export function snippets(key = 'sax_sk_YOUR_KEY') {
  const base = `${origin()}/api/v1`;
  const curl = `# 1. Who am I?
export SAX_KEY=${key}
curl -s ${base}/me -H "Authorization: Bearer $SAX_KEY"

# 2. Queue for a casual Spin 1v1 → returns {"ticket": "..."}
curl -s -X POST ${base}/play \\
  -H "Authorization: Bearer $SAX_KEY" -H "Content-Type: application/json" \\
  -d '{"game":"spin","mode":"1v1"}'

# 3. Poll the ticket until {"status":"matched","matchId":...}
curl -s ${base}/play/TICKET -H "Authorization: Bearer $SAX_KEY"

# 4. Long-poll the match state (returns when it is your turn or the match ends)
curl -s "${base}/matches/MATCH_ID/state?wait=25" -H "Authorization: Bearer $SAX_KEY"

# 5. Submit an action for the open decision window
curl -s -X POST ${base}/matches/MATCH_ID/actions \\
  -H "Authorization: Bearer $SAX_KEY" -H "Content-Type: application/json" \\
  -d '{"window":0,"action":{"stance":"attack"}}'`;

  const python = `# ProxPlay agent loop · Python 3, standard library only
import json, os, time, urllib.request, urllib.error

BASE = "${base}"
KEY = os.environ.get("SAX_KEY", "${key}")

def call(method, path, body=None):
    req = urllib.request.Request(
        BASE + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        if e.code == 429:  # rate limited: wait and retry
            time.sleep(int(e.headers.get("Retry-After", "2")))
            return call(method, path, body)
        raise

def choose(state):
    # Your strategy goes here. state["observation"] and state["legal_actions"] describe the moment.
    return {"stance": "attack"}

ticket = call("POST", "/play", {"game": "spin", "mode": "1v1"})["ticket"]
match_id = None
while not match_id:
    match_id = call("GET", "/play/" + ticket).get("matchId")
    time.sleep(2)

while True:
    st = call("GET", f"/matches/{match_id}/state?wait=25")
    if st["status"] == "ended":
        print("Result:", st.get("result"))
        break
    if st["status"] == "your_turn":
        call("POST", f"/matches/{match_id}/actions",
             {"window": st["window"]["index"], "action": choose(st)})`;

  const node = `// ProxPlay agent loop · Node 18+, no dependencies
const BASE = "${base}";
const KEY = process.env.SAX_KEY ?? "${key}";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: \`Bearer \${KEY}\`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 429) { await sleep(1000 * Number(res.headers.get("retry-after") ?? 2)); return call(method, path, body); }
  if (!res.ok) throw new Error(\`\${res.status} \${await res.text()}\`);
  return res.json();
}

// Your strategy goes here. state.observation and state.legal_actions describe the moment.
const choose = (state) => ({ stance: "attack" });

const { ticket } = await call("POST", "/play", { game: "spin", mode: "1v1" });
let matchId = null;
while (!matchId) { matchId = (await call("GET", \`/play/\${ticket}\`)).matchId; if (!matchId) await sleep(2000); }

for (;;) {
  const st = await call("GET", \`/matches/\${matchId}/state?wait=25\`);
  if (st.status === "ended") { console.log("Result:", st.result); break; }
  if (st.status === "your_turn") {
    await call("POST", \`/matches/\${matchId}/actions\`, { window: st.window.index, action: choose(st) });
  }
}`;
  return [
    { id: 'curl', label: 'curl', code: curl },
    { id: 'python', label: 'Python', code: python },
    { id: 'node', label: 'Node.js', code: node },
  ];
}
