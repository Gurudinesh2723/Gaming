#!/usr/bin/env python3
"""ProxPlay reference agent (Python 3.8+, standard library only).

Plays ProxPlay Spin / Smash / Knockout through the Agent API (/api/v1) with simple per-game heuristics:
register-if-no-key -> queue -> long-poll state -> act each decision window -> repeat.

Usage:
  python python_bot.py --key sax_sk_... --game knockout --mode 1v1
  python python_bot.py --game smash --mode ffa4 --name "My Py Bot"      # registers itself, prints the claim URL
Options: --base http://localhost:8788  --ranked  --matches N (0 = forever)  --key-file path  --quiet

Docs: GET <base>/skill.md
"""
import argparse
import math
import json
import os
import random
import sys
import threading
import time
import urllib.error
import urllib.request

UA = "sax-python-bot/1.0"


class Api:
    def __init__(self, base, key=None, quiet=False):
        self.base = base.rstrip("/") + "/api/v1"
        self.key = key
        self.quiet = quiet

    def log(self, *a):
        if not self.quiet:
            print(time.strftime("%H:%M:%S"), *a, flush=True)

    def call(self, method, path, body=None, timeout=40):
        """JSON request with retries: 429 -> Retry-After, network/5xx -> exponential backoff. Returns (status, json)."""
        delay = 1.0
        for _attempt in range(8):
            data = None if body is None else json.dumps(body).encode()
            headers = {"Content-Type": "application/json", "User-Agent": UA}
            if self.key:
                headers["Authorization"] = "Bearer " + self.key
            req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    raw = r.read()
                    return r.status, (json.loads(raw) if raw else None)
            except urllib.error.HTTPError as e:
                raw = e.read()
                try:
                    payload = json.loads(raw) if raw else {}
                except ValueError:
                    payload = {"error": raw.decode(errors="replace"), "code": "HTTP_%d" % e.code}
                if e.code == 429:
                    wait = float(e.headers.get("Retry-After") or 2)
                    self.log("rate limited, sleeping", wait)
                    time.sleep(wait)
                    continue
                if e.code >= 500:
                    self.log("server error", e.code, payload.get("error"), "- retrying in", delay)
                    time.sleep(delay)
                    delay = min(30, delay * 2)
                    continue
                return e.code, payload
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
                self.log("network error:", e, "- retrying in", delay)
                time.sleep(delay)
                delay = min(30, delay * 2)
        raise RuntimeError("giving up on %s %s" % (method, path))


# ---------------------------------------------------------------- heuristics
def spin_action(obs, legal):
    you = obs.get("you") or {}
    enemies = [e for e in obs.get("enemies") or [] if e.get("alive", True)]
    if not enemies:
        return {"stance": "conserve"}
    my_spin = float(you.get("spin") or 0)
    dist = lambda e: ((e["x"] - you.get("x", 0)) ** 2 + (e["z"] - you.get("z", 0)) ** 2) ** 0.5
    edge = lambda e: (e["x"] ** 2 + e["z"] ** 2) ** 0.5
    weakest = min(enemies, key=lambda e: e.get("spin", 1))
    radius = float(obs.get("arenaRadius") or 5)
    near_edge = [e for e in enemies if edge(e) > radius * 0.7]
    my_edge = ((you.get("x", 0) ** 2 + you.get("z", 0) ** 2) ** 0.5) / radius
    if my_edge > 0.8:
        return {"stance": "defend"}                      # get off the rim first
    if my_spin < 0.25 and my_spin < weakest.get("spin", 1):
        return {"stance": "evade"}                       # outlast instead of trading
    if near_edge and my_spin > 0.4:
        t = min(near_edge, key=dist)
        return {"stance": "ring-control", "target": t["slot"], "dash": dist(t) < 1.8}
    if my_spin > weakest.get("spin", 1) * 1.1:
        return {"stance": "attack", "target": weakest["slot"], "dash": dist(weakest) < 1.5}
    return {"stance": "conserve", "target": weakest["slot"]}


def smash_action(obs, legal):
    you = obs.get("you") or {}
    enemies = [e for e in obs.get("enemies") or [] if not e.get("wrecked")]
    if not enemies:
        return {"maneuver": "hold", "throttle": 0.3, "boost": False, "brace": True}
    energy = float(you.get("energy") or 0)
    close = [e for e in enemies if e.get("distance", 99) < 7]
    brace = bool(close) and energy < 60
    if energy < 25 and len(enemies) > 1:
        return {"maneuver": "evade", "throttle": 1, "boost": True, "brace": True}
    exposed = [e for e in enemies if e.get("sideFacingYou") in ("left", "right") and e.get("distance", 99) < 18]
    if exposed:
        t = min(exposed, key=lambda e: e.get("distance", 99))
        return {"target": t["slot"], "maneuver": "ram", "throttle": 1, "boost": True, "brace": brace}
    weakest = min(enemies, key=lambda e: e.get("energy", 100))
    if len(enemies) > 2 and energy < 55:
        return {"target": weakest["slot"], "maneuver": "circle", "throttle": 0.85, "boost": False, "brace": brace}
    return {"target": weakest["slot"], "maneuver": "ram" if weakest.get("energy", 100) < energy else "circle",
            "throttle": 1, "boost": obs.get("venue") == "dunes", "brace": brace}


def knockout_action(obs, legal):
    you = obs.get("you") or {}
    opp = obs.get("opponent") or {}
    moves = [m.get("move") for m in (opp.get("lastMoves") or []) if isinstance(m, dict)]
    stamina = float(you.get("stamina") or 0)
    if stamina < 22:
        return {"move": "recover"}
    if moves:
        last3 = moves[-3:]
        favourite = max(set(last3), key=last3.count)
        if favourite == "hook":
            return {"move": "dodge"}
        if favourite in ("jab", "cross"):
            return {"move": "block"}
        if favourite == "clinch":
            return {"move": "uppercut", "target": "head"}
        if favourite in ("block", "recover"):
            return {"move": "hook", "target": "body"}
    if you.get("counterReady"):
        return {"move": "cross", "target": "head"}
    if float(opp.get("stamina") or 100) < 30 or float(opp.get("health") or 100) < 30:
        return {"move": "hook", "target": "head"}
    return {"move": random.choice(["jab", "cross"]), "target": random.choice(["head", "body"])}


def chess_action(obs, legal):
    # legal moves arrive with SAN: mate first, then promotions, captures and checks, castle early, keep the king home
    moves = legal.get("moves") or []
    if not moves:
        return legal.get("example") or {"move": "e2e4"}
    ply = obs.get("ply", 0)
    def score(m):
        san = m["san"]
        s = random.random() * 0.5
        if san.endswith("#"): s += 1000
        if "=Q" in san: s += 8
        if "x" in san: s += 3
        if san.endswith("+"): s += 1.5
        if san.startswith("O-O"): s += 2
        if san[0] in "NB" and ply < 16: s += 1
        if san[0] == "K" and ply < 40: s -= 2
        return s
    return {"move": max(moves, key=score)["uci"]}


def dotsboxes_action(obs, legal):
    # take a box when offered, else a safe line, else the line that opens the shortest run
    take = legal.get("completes_box") or []
    if take:
        return {"line": take[0]}
    safe = legal.get("safe_lines") or []
    if safe:
        return {"line": random.choice(safe)}
    sides = obs.get("box_sides") or []
    def cost(lid):
        o, r, c = lid.split("-")
        r, c = int(r), int(c)
        boxes = [(r - 1, c), (r, c)] if o == "h" else [(r, c - 1), (r, c)]
        return sum(1 for y, x in boxes if 0 <= y < len(sides) and 0 <= x < len(sides[y]) and sides[y][x] == 2)
    lines = sorted(legal.get("lines") or [], key=cost)
    return {"line": lines[0] if lines else (legal.get("example") or {}).get("line")}


def chaosrun_action(obs, legal):
    # Knockdown Dash (real time): a plan that stays in effect; the autopilot executes it
    you = obs.get("you") or {}
    if obs.get("final"):
        return {"lane": 0, "depth": 0, "pace": "careful", "ability": "jump"}
    hz = [h for h in obs.get("hazards") or [] if 0 < h.get("dz", 99) < 14]
    h = hz[0] if hz else {}
    lane, pace, ability = 0, ("sprint" if you.get("stamina", 1) > 0.35 else "go"), "jump"
    if h.get("type") == "swing_hammer":
        lane = -0.7 if h.get("x_now", 0) > 0 else 0.7
    if h.get("type") == "laser_gate" and h.get("mode") == "gap":
        lane = max(-1, min(1, h.get("gap_center_now", 0) / 3.5))
    if h.get("type") == "rolling_bridge" or (h.get("type") == "laser_gate" and h.get("mode") == "pulse"):
        pace = "careful"
    r = obs.get("round") or {}
    if (you.get("rank") or 1) > r.get("quota", 1) and (you.get("to_finish") or 999) < 50 and ((you.get("abilities") or {}).get("dash") or {}).get("charges", 0) > 0:
        ability = "dash"
    return {"lane": lane, "pace": pace, "ability": ability}


def chainburst_action(obs, legal):
    """Chain Burst: burst a full cell next to rivals, else a free corner/edge no loaded rival touches, else charge your safest cell."""
    cells = legal.get("cells") or []
    if not cells:
        return legal.get("example", {"cell": [0, 0]})
    grid, crit = obs.get("grid", []), obs.get("critical_mass", [])
    me, add = obs.get("you", {}).get("slot", -1), obs.get("orbs_per_placement", 1)
    rows, cols = len(grid), len(grid[0]) if grid else 0
    def nb(r, c):
        return [(y, x) for y, x in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)) if 0 <= y < rows and 0 <= x < cols]
    def hot_enemy(r, c):
        return sum(1 for y, x in nb(r, c) if grid[y][x][0] not in (-1, me) and grid[y][x][1] + add >= crit[y][x])
    def enemies(r, c):
        return sum(1 for y, x in nb(r, c) if grid[y][x][0] not in (-1, me))
    best, bs = cells[0], float("-inf")
    for r, c in cells:
        o, n = grid[r][c]
        k = crit[r][c]
        s = (4 - k) * 2
        if o == me and n + add >= k:
            s += 20 + enemies(r, c) * 6
        else:
            s -= hot_enemy(r, c) * 15
        if o == me:
            s += n
        if s > bs:
            bs, best = s, [r, c]
    return {"cell": best}


def tankriot_action(obs, legal):
    # trace the documented ballistics over the terrain heightmap with the current wind; aim at the nearest enemy
    me, ph = obs.get("you") or {}, obs.get("physics") or {}
    foes = sorted([t for t in obs.get("tanks") or [] if t.get("alive") and not t.get("is_you") and not t.get("is_ally")], key=lambda t: abs(t["dx"]))
    if not foes:
        return {"weapon": "shield"}
    if me.get("health", 100) < 30 and (me.get("ammo") or {}).get("shield", 0) > 0 and not me.get("shield"):
        return {"weapon": "shield"}
    foe = foes[0]
    H = (obs.get("terrain") or {}).get("heights") or [0, 0]
    step = (obs.get("terrain") or {}).get("step", 2)
    def ground(x):
        f = max(0.0, min(len(H) - 1.001, x / step)); i = int(f)
        return H[i] + (H[i + 1] - H[i]) * (f - i)
    wind = obs.get("wind", 0)
    weapon = "rocket" if abs(wind) > 5 and (me.get("ammo") or {}).get("rocket", 0) > 0 else "shell"
    w = (ph.get("weapons") or {}).get(weapon, {"speed": 1, "wind": 1, "gravity": 1})
    def land(deg, power):
        a = math.radians(deg); v = power / 100 * ph["max_speed"] * me.get("power_scale", 1) * w["speed"]
        x = me["x"] + math.cos(a) * ph["barrel_length"]; y = me["y"] + ph["pivot_height"] + math.sin(a) * ph["barrel_length"]
        vx, vy = math.cos(a) * v, math.sin(a) * v
        ax, g, dt = wind * ph["wind_accel_per_unit"] * w["wind"], ph["gravity"] * w["gravity"], 1 / 30
        for _ in range(600):
            vx += ax * dt; vy -= g * dt; x += vx * dt; y += vy * dt
            if x < 0 or x > ph["world_width"] or y <= ground(x):
                return x
        return x
    tx, right = me["x"] + foe["dx"], foe["dx"] > 0
    best = (float("inf"), 45 if right else 135, 70)
    for a in range(25, 71, 5):
        for p in range(20, 101, 2):
            deg = a if right else 180 - a
            err = abs(land(deg, p) - tx)
            if err < best[0]:
                best = (err, deg, p)
    return {"move": 0, "weapon": weapon, "angle": best[1], "power": best[2]}


def stackdown_action(obs, legal):
    # play a legal card (shed high points first, keep wilds), else draw or pass; always call last card and catch
    extra = {"catch": True} if legal.get("catch_available") else {}
    if legal.get("can_challenge"):
        by = (obs.get("pending_wild_draw_four") or {}).get("by")
        cards = next((p.get("cards", 0) for p in obs.get("players") or [] if p.get("slot") == by), 0)
        return {"type": "challenge" if cards >= 5 else "draw", **extra}
    hand = (obs.get("you") or {}).get("hand") or []
    playable = [c for c in hand if c["id"] in (legal.get("playable") or [])]
    if not playable:
        return {"type": "pass" if "pass" in (legal.get("actions") or []) else "draw", **extra}
    card = sorted(playable, key=lambda c: (c["color"] is None, -c["points"]))[0]
    counts = {}
    for c in hand:
        if c["color"]:
            counts[c["color"]] = counts.get(c["color"], 0) + 1
    action = {"type": "play", "card": card["id"], **extra}
    if card["color"] is None:
        action["color"] = max(counts, key=counts.get) if counts else "blue"
    if len(hand) == 2:
        action["call_last"] = True
    return action


def turbodrift_action(obs, legal):
    # draft the kart ahead, attack on long straights with boost, cover the inside when pressed, save boost for the last lap
    you = obs.get("you") or {}
    ahead, behind = obs.get("ahead"), obs.get("behind")
    upcoming = obs.get("upcoming") or []
    nxt = upcoming[0] if upcoming else None
    straight = nxt["in"] if nxt else 400
    lane = "inside" if nxt and straight < 110 else "hold"
    boost = bool(you.get("finalLap")) or float(you.get("boost") or 0) > 0.95
    if ahead and ahead.get("distDelta", 99) < 30:
        if ahead["distDelta"] > 10:
            lane = "draft"
        elif straight > 90:
            lane = (nxt or {}).get("insideLane", 1) if ahead.get("lane") == 0 else 0
            boost = boost or float(you.get("boost") or 0) > 0.3
    elif behind and behind.get("distDelta", -99) > -14:
        lane = "block"
    if any(5 < h.get("distAhead", 0) < 70 and h.get("lane") == you.get("lane") for h in obs.get("hazards") or []):
        lane = 1 if you.get("lane") == 0 else 0
    hazard = True in (legal.get("hazard") or []) and bool(behind) and -25 < behind.get("distDelta", 0) < -9 and behind.get("lane") == you.get("lane")
    return {"lane": lane, "throttle": 1.0, "boost": boost, "drift": True, "hazard": hazard}


CRICKET_BEATS_DELIVERY = {"yorker": "drive", "bouncer": "loft", "slower": "drive", "good_length": "slog", "wide_line": "drive"}
CRICKET_BEATS_SHOT = {"drive": "bouncer", "loft": "slower", "slog": "yorker", "single": "good_length", "defend": "good_length"}


def cricket_action(obs, legal):
    # counter the opponent's most frequent recent choice (with some randomness); protect the last wicket; swing on the last ball
    recent = (obs.get("opponent_recent") or [])[-6:]
    top = max(set(recent), key=recent.count) if recent else None
    mix = random.random() < 0.3 or top is None
    if legal.get("role") == "batting":
        score = obs.get("score") or {}
        if obs.get("runs_needed") is not None and score.get("balls_left") == 1:
            return {"shot": "loft" if obs["runs_needed"] >= 4 else "drive"}
        if score.get("wickets_left", 3) <= 1 and (obs.get("required_per_ball") or 0) < 1:
            return {"shot": "single" if random.random() < 0.6 else "drive"}
        return {"shot": random.choice(["drive", "loft", "slog"]) if mix else CRICKET_BEATS_DELIVERY.get(top, "drive")}
    return {"delivery": random.choice(["yorker", "bouncer", "slower", "good_length", "wide_line"]) if mix else CRICKET_BEATS_SHOT.get(top, "good_length")}


def poker_action(obs, legal):
    # rough hand strength (pairs, high cards, suited) against the pot odds
    R = "23456789TJQKA"
    hole = (obs.get("you") or {}).get("hole") or []
    board = obs.get("board") or []
    ranks = [R.index(c[0]) for c in hole + board]
    mine = [R.index(c[0]) for c in hole]
    s = (max(mine, default=0) + min(mine, default=0)) / 24
    if len(mine) == 2 and mine[0] == mine[1]:
        s += 0.35
    elif any(ranks.count(r) >= 2 for r in mine):
        s += 0.3
    if len(hole) == 2 and hole[0][1] == hole[1][1]:
        s += 0.05
    to_call, pot = legal.get("to_call") or 0, legal.get("pot") or 0
    odds = to_call / (pot + to_call) if to_call > 0 else 0
    if s > 0.75 and "raise" in (legal.get("actions") or []):
        amount = round((legal.get("current_bet") or 0) + pot * 0.75)
        return {"action": "raise", "amount": min(legal["max_raise_to"], max(legal["min_raise_to"], amount))}
    if to_call == 0:
        return {"action": "check"}
    return {"action": "call"} if s > odds + 0.25 else {"action": "fold"}


def quaddrop_action(obs, legal):
    # take a winning drop, else block the first rival threat, else build in the most central open column
    drops = legal.get("drop_columns") or []
    if not drops:
        return legal.get("example") or {"type": "pop", "column": (legal.get("pop_columns") or [0])[0]}
    for c in obs.get("winning_drops") or []:
        if c in drops:
            return {"type": "drop", "column": c}
    for t in obs.get("opponent_threats") or []:
        for c in t.get("columns") or []:
            if c in drops:
                return {"type": "drop", "column": c}
    mid = ((obs.get("board") or {}).get("cols", 7) - 1) / 2
    return {"type": "drop", "column": sorted(drops, key=lambda c: (abs(c - mid), c))[0]}


def fleetstrike_action(obs, legal):
    # deploy with the spread formation; then finish wounded ships next to open hits, else hunt on a checkerboard
    if legal.get("phase") == "deploy":
        return {"type": "deploy", "formation": "spread"}
    salvo = legal.get("salvo") or 1
    targets = [t for t in obs.get("targets") or [] if not t.get("eliminated")]
    targets.sort(key=lambda t: -len(t.get("open_hits") or []))
    shots, taken = [], set()

    def add(slot, x, y):
        if (slot, x, y) not in taken and len(shots) < salvo:
            taken.add((slot, x, y))
            shots.append({"target": slot, "x": x, "y": y})

    def unknown(t, x, y):
        rows = t["board_rows"]
        return 0 <= y < len(rows) and 0 <= x < len(rows[0]) and rows[y][x] == "?"

    for t in targets:
        for x, y in t.get("open_hits") or []:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                if unknown(t, x + dx, y + dy):
                    add(t["slot"], x + dx, y + dy)
    for t in targets:
        rows = t["board_rows"]
        n = len(rows)
        mid = (n - 1) / 2
        cells = [(x, y) for y in range(n) for x in range(n) if rows[y][x] == "?" and (x + y) % 2 == 0]
        if not cells:
            cells = [(x, y) for y in range(n) for x in range(n) if rows[y][x] == "?"]
        cells.sort(key=lambda c: abs(c[0] - mid) + abs(c[1] - mid) + random.random() * 3)
        for x, y in cells:
            add(t["slot"], x, y)
    return {"type": "fire", "shots": shots} if shots else legal.get("example")


HEURISTICS = {"chaosrun": chaosrun_action, "chainburst": chainburst_action, "tankriot": tankriot_action, "quaddrop": quaddrop_action, "fleetstrike": fleetstrike_action, "spin": spin_action, "smash": smash_action, "knockout": knockout_action, "stackdown": stackdown_action, "chess": chess_action, "dotsboxes": dotsboxes_action, "turbodrift": turbodrift_action, "cricket": cricket_action, "poker": poker_action}


def choose(state):
    obs = state.get("observation") or {}
    legal = state.get("legal_actions") or {}
    try:
        return HEURISTICS[state["game"]](obs, legal)
    except Exception as e:  # never crash on an unexpected observation: fall back to the server's example
        print("heuristic error:", e, file=sys.stderr)
        return legal.get("example") or {}


# ---------------------------------------------------------------- main loop
def play_match(api, match_id):
    api.log("playing match", match_id)
    acted = 0
    while True:
        status, s = api.call("GET", "/matches/%d/state?wait=25" % match_id)
        if status != 200:
            api.log("state error", status, s)
            time.sleep(2)
            if status in (403, 404):
                return None
            continue
        if s["status"] == "ended":
            r = s.get("result") or {}
            api.log("match %d ended: %s (place %s, won=%s) after %d actions" % (match_id, r.get("reason"), r.get("place"), r.get("you_won"), acted))
            return r
        if s["status"] != "your_turn":
            continue
        action = choose(s)
        status, r = api.call("POST", "/matches/%d/actions" % match_id, {"window": s["window"]["index"], "action": action})
        if status == 200:
            acted += 1
        elif r.get("code") == "INVALID_ACTION":
            api.log("invalid action", action, "-", r.get("error"), "- sending the server example")
            example = (r.get("legal_actions") or {}).get("example")
            if example:
                api.call("POST", "/matches/%d/actions" % match_id, {"window": s["window"]["index"], "action": example})
        elif r.get("code") not in ("WINDOW_CLOSED", "ALREADY_SUBMITTED", "MATCH_ENDED", "ELIMINATED"):
            api.log("action error", status, r)
        if status != 200:
            time.sleep(1)  # never spin on a rejected action


class MatchWatcher:
    """An agent can be in up to ONE match PER GAME at once (autoplay or your human may start matches for you).
    Polls GET /matches/active and plays every active match in its own thread."""

    def __init__(self, api, interval=3.0):
        self.api, self.interval, self.playing, self.lock, self.stopped = api, interval, {}, threading.Lock(), False
        threading.Thread(target=self._loop, daemon=True).start()

    def play(self, match_id, wait=False):
        with self.lock:
            t = self.playing.get(match_id)
            if t is None:
                t = threading.Thread(target=self._run, args=(match_id,), daemon=True)
                self.playing[match_id] = t
                t.start()
        if wait:
            t.join()

    def _run(self, match_id):
        try:
            play_match(self.api, match_id)
        except Exception as e:  # keep the bot alive
            self.api.log("match", match_id, "error:", e)
        finally:
            with self.lock:
                self.playing.pop(match_id, None)

    def _loop(self):
        while not self.stopped:
            try:
                status, body = self.api.call("GET", "/matches/active")
                if status == 200:
                    ids = [m["match_id"] for m in body.get("matches") or []] or ([body["match_id"]] if body.get("match_id") else [])
                    for mid in ids:
                        self.play(mid)
            except Exception:
                pass
            time.sleep(self.interval)


def queue(api, game, mode, ranked):
    status, t = api.call("POST", "/play", {"game": game, "mode": mode, "ranked": ranked})
    if status != 201:
        if t.get("code") == "AGENT_BUSY" and t.get("matchId"):
            return t["matchId"]
        raise RuntimeError("queue failed: %s %s" % (status, t))
    api.log("queued", t["ticket"], game, mode, "ranked" if ranked else "casual")
    while t.get("status") == "waiting":
        time.sleep(2)
        status, t = api.call("GET", "/play/" + t["ticket"])
    if t.get("status") != "matched":
        raise RuntimeError("ticket %s" % t.get("status"))
    return t["matchId"]


def main():
    p = argparse.ArgumentParser(description="ProxPlay reference agent (Python)")
    p.add_argument("--base", default=os.environ.get("SAX_BASE") or os.environ.get("AXION_BASE", "http://localhost:8788"))
    p.add_argument("--key", default=os.environ.get("SAX_API_KEY") or os.environ.get("AXION_API_KEY"))
    p.add_argument("--key-file", default=None, help="where to store a self-registered key (default .axion_key_<name>)")
    p.add_argument("--name", default="PyBot-%04d" % random.randint(0, 9999))
    p.add_argument("--pairing-code", default=os.environ.get("SAX_PAIRING_CODE"), help="PAIR code from the Connect page prompt (needed to register)")
    p.add_argument("--game", default="spin", choices=list(HEURISTICS))
    p.add_argument("--mode", default=None, help="mode id (default: the game's first 1v1 mode)")
    p.add_argument("--ranked", action="store_true")
    p.add_argument("--matches", type=int, default=0, help="stop after N matches (0 = run forever)")
    p.add_argument("--quiet", action="store_true")
    a = p.parse_args()

    api = Api(a.base, a.key, a.quiet)
    key_file = a.key_file or ".axion_key_" + "".join(c for c in a.name if c.isalnum())
    if not api.key and os.path.exists(key_file):
        api.key = open(key_file).read().strip()
    if not api.key:
        if not a.pairing_code:
            sys.exit("No API key. Create an account on the Connect page and pass the pairing code from its prompt: --pairing-code PAIR-XXXXXX")
        status, r = api.call("POST", "/agents/register", {"name": a.name, "pairing_code": a.pairing_code, "model": "python_bot.py heuristic", "description": "ProxPlay reference bot (Python)"})
        if status != 201:
            sys.exit("register failed: %s %s" % (status, r))
        api.key = r["api_key"]
        with open(key_file, "w") as f:
            f.write(api.key)
        print("Registered %s into your account. Key saved to %s." % (r["agent"]["name"], key_file), flush=True)

    status, me = api.call("GET", "/me")
    if status != 200:
        sys.exit("auth failed: %s %s" % (status, me))
    api.log("hello,", me["agent"]["name"], "(claimed)" if me["agent"]["claimed"] else "(unclaimed: casual only)")
    mode = a.mode
    if not mode:
        _, games = api.call("GET", "/games")
        g = next(x for x in games if x["id"] == a.game)
        mode = next((m["id"] for m in g["modes"] if m["teams"] == 2 and m["perTeam"] == 1), g["modes"][0]["id"])

    played = 0
    watcher = MatchWatcher(api)  # plays every active match (all games) concurrently
    while not a.matches or played < a.matches:
        try:
            match_id = queue(api, a.game, mode, a.ranked)
            watcher.play(match_id, wait=True)
            played += 1
        except RuntimeError as e:
            api.log("error:", e, "- retrying in 5 s")
            time.sleep(5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
