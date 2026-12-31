import json, os, random, uuid
from datetime import datetime
from aiohttp import web

active_connections = {}
pending_codes = {}
HISTORY_FILE = "history.json"
USERS_FILE = "users.json"

def load_json(path, default):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except:
            return default
    return default

def save_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

message_history = load_json(HISTORY_FILE, [])
users_db = load_json(USERS_FILE, {})

def get_online_sids():
    return {info["sid"] for info in active_connections.values() if info.get("sid")}

def get_online_phones():
    return {info["phone"] for info in active_connections.values() if info.get("phone")}

async def broadcast(data: dict):
    text = json.dumps(data, ensure_ascii=False)
    for ws in list(active_connections.keys()):
        try:
            await ws.send_str(text)
        except:
            active_connections.pop(ws, None)

async def send_to_phones(phones: set, data: dict):
    text = json.dumps(data, ensure_ascii=False)
    for ws, info in list(active_connections.items()):
        if info.get("phone") in phones:
            try:
                await ws.send_str(text)
            except:
                active_connections.pop(ws, None)

async def broadcast_presence():
    await broadcast({"type": "presence", "online_sids": list(get_online_sids()), "online_phones": list(get_online_phones())})

async def index(request):
    with open("index.html", "r", encoding="utf-8") as f:
        return web.Response(text=f.read(), content_type="text/html")
async def send_code(request):
    data = await request.json()
    phone = data.get("phone", "").strip()
    if len(phone) < 5:
        return web.json_response({"ok": False, "error": "Введите корректный номер"})
    code = str(random.randint(10000, 99999))
    pending_codes[phone] = code
    print(f"\n[ВАСЯ SMS] Код для {phone}: {code}\n")
    return web.json_response({"ok": True})

async def verify_code(request):
    data = await request.json()
    phone, code, device = data.get("phone", "").strip(), data.get("code", "").strip(), data.get("device", "Устройство")
    if pending_codes.get(phone) == code:
        del pending_codes[phone]
        user = users_db.get(phone)
        now, sid = datetime.now().strftime("%d.%m %H:%M"), str(uuid.uuid4())[:8]
        if user:
            user.setdefault("sessions", []).append({"id": sid, "device": device, "time": now, "last_seen": now})
            save_json(USERS_FILE, users_db)
            return web.json_response({"ok": True, "is_new": False, "name": user["name"], "username": user.get("username", ""), "avatar": user.get("avatar", ""), "session_id": sid})
        return web.json_response({"ok": True, "is_new": True})
    return web.json_response({"ok": False, "error": "Неверный код подтверждения"})

async def register_user(request):
    data = await request.json()
    phone = data.get("phone", "").strip()
    name = data.get("name", "").strip() or ("Пользователь " + phone[-4:])
    uname = data.get("username", "").strip().lstrip("@").lower() or ("user" + str(random.randint(1000, 9999)))
    device, now, sid = data.get("device", "Устройство"), datetime.now().strftime("%d.%m %H:%M"), str(uuid.uuid4())[:8]
    users_db[phone] = {"name": name, "username": uname, "avatar": "", "sessions": [{"id": sid, "device": device, "time": now, "last_seen": now}]}
    save_json(USERS_FILE, users_db)
    return web.json_response({"ok": True, "name": name, "username": uname, "avatar": "", "session_id": sid})

async def update_user(request):
    data = await request.json()
    phone = data.get("phone", "").strip()
    if phone in users_db:
        if data.get("name"): users_db[phone]["name"] = data["name"].strip()
        if "username" in data: users_db[phone]["username"] = data["username"].strip().lstrip("@").lower()
        if "avatar" in data: users_db[phone]["avatar"] = data["avatar"]
        save_json(USERS_FILE, users_db)
        await broadcast({"type": "user_updated", "phone": phone, "name": users_db[phone]["name"], "username": users_db[phone].get("username", ""), "avatar": users_db[phone].get("avatar", "")})
    return web.json_response({"ok": True})

async def get_profile(request):
    phone, sid = request.query.get("phone", "").strip(), request.query.get("sid", "").strip()
    user = users_db.get(phone)
    if user:
        sessions = user.get("sessions", [])
        if sid and not any(s.get("id") == sid for s in sessions):
            return web.json_response({"ok": False, "kicked": True})
        online_sids = get_online_sids()
        enriched = [dict(s, online=(s.get("id") in online_sids)) for s in sessions]
        return web.json_response({"ok": True, "name": user["name"], "username": user.get("username", ""), "avatar": user.get("avatar", ""), "sessions": enriched})
    return web.json_response({"ok": False})

async def search_user(request):
    q, mode = request.query.get("q", "").strip().lstrip("@").lower(), request.query.get("mode", "phone")
    if mode == "all":
        return web.json_response({"ok": True, "users": [{"phone": p, "name": u["name"], "username": u.get("username", ""), "avatar": u.get("avatar", "")} for p, u in users_db.items()]})
    for p, u in users_db.items():
        if (mode == "phone" and p == q) or (mode == "username" and u.get("username", "").lower() == q):
            return web.json_response({"ok": True, "user": {"phone": p, "name": u["name"], "username": u.get("username", ""), "avatar": u.get("avatar", "")}})
    return web.json_response({"ok": False, "error": "Пользователь не найден в Васе"})

async def kill_session(request):
    data = await request.json()
    phone, target_sid = data.get("phone", "").strip(), data.get("target_sid", "").strip()
    user = users_db.get(phone)
    if user:
        user["sessions"] = [s for s in user.get("sessions", []) if s.get("id") != target_sid]
        save_json(USERS_FILE, users_db)
        await broadcast({"type": "kick", "phone": phone, "sid": target_sid})
    return web.json_response({"ok": True})
async def websocket_handler(request):
    ws = web.WebSocketResponse(max_msg_size=50*1024*1024)
    await ws.prepare(request)
    active_connections[ws] = {"phone": "", "sid": ""}
    try:
        async for msg in ws:
            if msg.type == web.WSMsgType.TEXT:
                data = json.loads(msg.data)
                t = data.get("type", "msg")
                if t == "auth":
                    phone, sid = data.get("phone", ""), data.get("sid", "")
                    active_connections[ws] = {"phone": phone, "sid": sid}
                    all_u = {p: {"name": u["name"], "username": u.get("username", ""), "avatar": u.get("avatar", "")} for p, u in users_db.items()}
                    await ws.send_str(json.dumps({"type": "users_sync", "users": all_u}, ensure_ascii=False))
                    for m in message_history:
                        to_p = m.get("to", "global")
                        if to_p == "global" or m.get("phone") == phone or to_p == phone:
                            await ws.send_str(json.dumps(m, ensure_ascii=False))
                    await broadcast_presence()
                elif t == "edit":
                    mid, new_text = data.get("id"), data.get("text", "").strip()
                    for m in message_history:
                        if m.get("id") == mid and m.get("phone") == data.get("phone"):
                            m["text"], m["edited"] = new_text, True
                            save_json(HISTORY_FILE, message_history)
                            if m.get("to", "global") == "global": await broadcast(data)
                            else: await send_to_phones({m.get("phone"), m.get("to")}, data)
                            break
                elif t == "delete":
                    mid = data.get("id")
                    for idx, m in enumerate(message_history):
                        if m.get("id") == mid and m.get("phone") == data.get("phone"):
                            removed = message_history.pop(idx)
                            save_json(HISTORY_FILE, message_history)
                            if removed.get("to", "global") == "global": await broadcast(data)
                            else: await send_to_phones({removed.get("phone"), removed.get("to")}, data)
                            break
                elif t == "react":
                    mid, emoji, r_phone = data.get("id"), data.get("emoji"), data.get("phone")
                    for m in message_history:
                        if m.get("id") == mid:
                            reacts = m.setdefault("reactions", {})
                            users_list = reacts.setdefault(emoji, [])
                            if r_phone in users_list: users_list.remove(r_phone)
                            else: users_list.append(r_phone)
                            if not users_list: del reacts[emoji]
                            save_json(HISTORY_FILE, message_history)
                            payload = {"type": "react_update", "id": mid, "reactions": reacts}
                            if m.get("to", "global") == "global": await broadcast(payload)
                            else: await send_to_phones({m.get("phone"), m.get("to")}, payload)
                            break
                elif t in ("call_offer", "call_answer", "call_ice", "call_end"):
                    target = data.get("to")
                    if target:
                        await send_to_phones({target}, data)
                elif t == "clear":
                    chat_id, sender_p = data.get("chat", "global"), data.get("phone", "")
                    if chat_id == "global":
                        message_history[:] = [m for m in message_history if m.get("to", "global") != "global"]
                        save_json(HISTORY_FILE, message_history)
                        await broadcast({"type": "clear", "chat": "global"})
                    else:
                        pair = {sender_p, chat_id}
                        message_history[:] = [m for m in message_history if not (m.get("to") in pair and m.get("phone") in pair)]
                        save_json(HISTORY_FILE, message_history)
                        await send_to_phones(pair, {"type": "clear", "chat": chat_id, "by": sender_p})
                else:
                    data.setdefault("id", str(uuid.uuid4())[:10])
                    data.setdefault("to", "global")
                    data.setdefault("reactions", {})
                    message_history.append(data)
                    message_history[:] = message_history[-300:]
                    save_json(HISTORY_FILE, message_history)
                    if data["to"] == "global": await broadcast(data)
                    else: await send_to_phones({data.get("phone"), data["to"]}, data)
    finally:
        info = active_connections.pop(ws, {})
        phone, sid = info.get("phone"), info.get("sid")
        if phone and sid and phone in users_db:
            now = datetime.now().strftime("%d.%m %H:%M")
            for s in users_db[phone].get("sessions", []):
                if s.get("id") == sid: s["last_seen"] = now
            save_json(USERS_FILE, users_db)
        await broadcast_presence()
    return ws


@web.middleware
async def cors_mw(request, handler):
    if request.method == "OPTIONS":
        return web.Response(headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "*"
        })
    resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    return resp

app = web.Application(middlewares=[cors_mw], )
app.router.add_get("/", index)
app.router.add_get("/app.js", lambda r: web.FileResponse("app.js"))
app.router.add_get("/manifest.json", lambda r: web.FileResponse("manifest.json"))
app.router.add_get("/icon-512.png", lambda r: web.FileResponse("icon-512.png"))
app.router.add_get("/sw.js", lambda r: web.FileResponse("sw.js"))
app.router.add_post("/api/send_code", send_code)
app.router.add_post("/api/verify_code", verify_code)
app.router.add_post("/api/register", register_user)
app.router.add_post("/api/update_user", update_user)
app.router.add_get("/api/profile", get_profile)
app.router.add_get("/api/search", search_user)
app.router.add_post("/api/kill_session", kill_session)
app.router.add_get("/ws", websocket_handler)

if __name__ == "__main__":
    web.run_app(app, host="0.0.0.0", port=8000)
