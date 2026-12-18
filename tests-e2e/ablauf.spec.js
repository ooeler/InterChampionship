// End-to-End gegen eine echte, lokale Supabase: Migrationen, Row Level Security, Trigger und Edge Functions.
// Ein durchgehender Ablauf – die Schritte bauen aufeinander auf (Spielleitung → Einladung → Spieler → Rechte).
const { test, expect } = require("@playwright/test");
const crypto = require("crypto");

const URL = process.env.E2E_SUPABASE_URL, ANON = process.env.E2E_ANON_KEY, SERVICE = process.env.E2E_SERVICE_KEY;
const pw = () => crypto.randomBytes(12).toString("base64url"); // Test-Passwörter nur für diese lokale Datenbank
const ADMIN = { email: "spielleitung@e2e.test", password: pw() };
const PLAYER = { email: "silvan@e2e.test", password: pw() };
// Reiter Teams: alle Karten starten zugeklappt; die früher offenen Karten für die Schritte öffnen
const teamsOffen = (page) => page.evaluate(() => { ["gen", "term", "tm0", "tm1", "cat", "inv", "na"].forEach((k) => { ACC[k] = true }); render() });

// Direkter Zugriff auf die lokale Test-Datenbank (Service-Key = an RLS vorbei, nur zum Vorbereiten und Nachprüfen)
async function rest(path, { key = SERVICE, method = "GET", body } = {}) {
  const r = await fetch(URL + path, {
    method,
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body && JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, data: text ? JSON.parse(text) : null };
}
const state = async () => (await rest("/rest/v1/league_state?id=eq.main&select=data")).data[0].data;

async function login(page, user) {
  await page.goto("/");
  await page.click("#li");
  await page.fill("#auth input[name=email]", user.email);
  await page.fill("#auth input[name=pw]", user.password);
  await page.click("#auth form .btn");
  await expect(page.locator("#lo")).toBeVisible();
}

test.describe.configure({ mode: "serial" });

let admin, player, link, playerId;

test.beforeAll(async ({ browser }) => {
  expect(URL, "E2E_SUPABASE_URL fehlt").toMatch(/^http:\/\/(127\.0\.0\.1|localhost)/);
  // Spielleitung anlegen: Konto über die Admin-API, Mitgliedschaft direkt in der Datenbank (wie im README beschrieben)
  const u = await rest("/auth/v1/admin/users", { method: "POST", body: { email: ADMIN.email, password: ADMIN.password, email_confirm: true } });
  expect(u.status).toBe(200);
  // ohne Einladung legt der Trigger kein Mitglied an
  expect((await rest("/rest/v1/members?user_id=eq." + u.data.id + "&select=user_id")).data).toEqual([]);
  const m = await rest("/rest/v1/members", { method: "POST", body: { user_id: u.data.id, email: ADMIN.email, role: "admin", player: "Othmar Oeler" } });
  expect(m.status).toBe(201);
  admin = await (await browser.newContext()).newPage();
  player = await (await browser.newContext()).newPage();
});

test("Öffentliche Rangliste zeigt den echten Saisonstand ohne Login", async ({ page }) => {
  await page.goto("/");
  const sp = page.locator(".card", { has: page.locator("h3", { hasText: /^Spieltage$/ }) });
  await expect(sp.locator(".row", { hasText: "September" })).toContainText("3 : 11");
  await expect(sp.locator(".row", { hasText: "Oktober" })).toContainText("9 : 5");
  const anw = page.locator(".card", { has: page.locator("h3", { hasText: "Anwesenheit Saison" }) });
  await expect(anw.locator(".row").first()).toContainText("Pascal Hilpertshauser");
});

test("Ohne Login: keine geschützten Daten, keine Änderungen (RLS)", async () => {
  expect((await rest("/rest/v1/members?select=email", { key: ANON })).data).toEqual([]);
  expect((await rest("/rest/v1/penalties?select=id", { key: ANON })).status).not.toBe(200);
  expect((await rest("/rest/v1/invites?select=id", { key: ANON })).status).not.toBe(200);
  expect((await rest("/rest/v1/rpc/snapshot_league", { key: ANON, method: "POST", body: { reason: "x" } })).status).not.toBe(200);
  const before = await state();
  await rest("/rest/v1/league_state?id=eq.main", { key: ANON, method: "PATCH", body: { data: {} } });
  expect(await state()).toEqual(before);
});

test("Spielleitung meldet sich an und sieht die Verwaltung", async () => {
  await login(admin, ADMIN);
  await expect(admin.locator("nav [data-tab=team]")).toBeVisible();
  await admin.click("nav [data-tab=team]"); await teamsOffen(admin);
  await admin.click("h3[data-acc=us]");
  await expect(admin.locator(".card", { hasText: "Benutzer & Rollen" })).toContainText(ADMIN.email);
});

test("Einladungslink: neues Mitglied erstellt sein Konto und ist dem Spieler zugeordnet", async () => {
  const c = admin.locator(".card", { has: admin.locator("h3", { hasText: "Mitglied einladen" }) });
  await c.locator("select[name=player]").selectOption("Silvan Frey");
  await c.locator("select[name=role]").selectOption("player");
  await c.locator("form#inv button.add").click();
  link = await c.locator(".invk input").inputValue();
  expect(link).toMatch(/#einladung=[A-Za-z0-9_-]{43}$/);

  await player.goto(link);
  const a = player.locator("#auth");
  await expect(a.locator(".jw")).toContainText("Silvan Frey");
  await a.locator("input[name=email]").fill(PLAYER.email);
  await a.locator("input[name=p1]").fill(PLAYER.password);
  await a.locator("input[name=p2]").fill(PLAYER.password);
  await a.locator("form button.btn").click();
  await expect(player.locator("#lo")).toBeVisible();
  await expect(player.locator("#hi")).toContainText("Silvan");
  await player.click("nav [data-tab=team]"); await teamsOffen(player); // Statistiken für alle, aber keine Verwaltung
  await expect(player.locator("h3", { hasText: /^Trainingsleitung/ }).first()).toBeVisible();
  await expect(player.locator("h3", { hasText: /^Team 1/ })).toHaveCount(0);

  const m = (await rest("/rest/v1/members?email=eq." + PLAYER.email + "&select=user_id,role,player")).data[0];
  expect(m).toMatchObject({ role: "player", player: "Silvan Frey" });
  playerId = m.user_id;
  expect((await rest("/auth/v1/admin/users/" + playerId)).data.app_metadata).toMatchObject({ invited: true });
});

test("Ein Einladungslink funktioniert nur einmal", async ({ page }) => {
  await page.goto(link);
  await expect(page.locator("#auth .jw")).toContainText("ungültig, abgelaufen oder wurde schon verwendet");
});

test("Spieler meldet sich vom nächsten Training ab – gespeichert in der Datenbank", async () => {
  await player.click("nav [data-tab=train]");
  const btn = player.locator(".card", { hasText: "Meine Trainings" }).locator("[data-abw]:not(.lt)").first();
  await btn.click();
  await player.locator("[data-stt$='|off']").click();
  await player.locator("form#abf input[name=g]").fill("Geschäftsreise");
  await player.locator("form#abf button.del").click();
  await expect(btn).toContainText("abgemeldet");
  await expect.poll(async () => (await state()).m.flatMap((m) => m.tr).some((x) => (x.ab || []).includes("Silvan Frey"))).toBe(true);
  // der Grund ist in der geschützten Tabelle, nie in den öffentlichen Saison-Daten
  expect((await rest("/rest/v1/absence_reasons?select=player,reason")).data).toEqual([{ player: "Silvan Frey", reason: "Geschäftsreise" }]);
  expect((await rest("/rest/v1/absence_reasons?select=reason", { key: ANON })).status).not.toBe(200);
  expect(JSON.stringify(await state())).not.toContain("Geschäftsreise");
  // Besucher: Saison nur über die eingeschränkte Sicht
  expect((await rest("/rest/v1/league_state?select=data", { key: ANON })).data).toEqual([]);
  const pub = (await rest("/rest/v1/rpc/public_league", { key: ANON, method: "POST", body: {} }));
  expect(pub.status).toBe(200);
  expect(pub.data.t[0].p.length).toBeGreaterThan(0);
  const voll = await state();
  expect(pub.data.m.flatMap((m) => m.tr).length).toBe(voll.m.flatMap((m) => m.tr).length);
  // nur Summen: pro Training Datum, Beginn und Anzahl, keine Namenslisten und keine Restaurants
  expect(pub.data.m.flatMap((m) => m.tr).every((x) => Object.keys(x).every((k) => ["d", "t", "n"].includes(k)))).toBe(true);
  expect(pub.data.m.flatMap((m) => m.tr).map((x) => x.n)).toEqual(voll.m.flatMap((m) => m.tr).map((x) => (x.p || []).length));
  expect(pub.data.m.every((m) => m.anw && typeof m.anw == "object" && Array.isArray(m.kp) && m.kp.length == 2)).toBe(true);
  expect(Object.keys(pub.data.m[0].anw).sort()).toEqual(voll.t.flatMap((t) => t.p).filter((p, i, L) => L.indexOf(p) == i).sort());
  expect(pub.data).not.toHaveProperty("stk"); // Trainingsserie nur für Mitglieder
  const apOffen = await rest("/rest/v1/rpc/public_app_points", { key: ANON, method: "POST", body: { monat: 7 } });
  expect(apOffen.status).toBe(200);
  expect(apOffen.data).toEqual([]); // noch nicht gespielt: keine Punkte
  // Gründe: fremde sind für Spieler unsichtbar, die Spielleitung sieht alle, alte werden gelöscht
  await rest("/rest/v1/absence_reasons", { method: "POST", body: [{ d: "2020-01-01", player: "Tobias Keller", reason: "ganz alt" }, { d: "2099-01-01", player: "Tobias Keller", reason: "fremd" }] });
  const lesen = "(await sb.from('absence_reasons').select('reason')).data.map((x) => x.reason).sort()";
  expect(await player.evaluate(`(async () => ${lesen})()`)).toEqual(["Geschäftsreise"]);
  expect(await admin.evaluate(`(async () => ${lesen})()`)).toEqual(["Geschäftsreise", "fremd", "ganz alt"]);
  expect((await rest("/rest/v1/rpc/purge_absence_reasons", { key: ANON, method: "POST", body: {} })).status).not.toBe(200);
  expect((await rest("/rest/v1/rpc/purge_absence_reasons", { method: "POST", body: {} })).data).toBe(1);
  expect((await rest("/rest/v1/absence_reasons?select=reason")).data.map((x) => x.reason).sort()).toEqual(["Geschäftsreise", "fremd"]);
  await rest("/rest/v1/absence_reasons?reason=eq.fremd", { method: "DELETE" });
  // fremde Gründe schreiben geht nicht
  const r = await player.evaluate(async () => (await sb.from("absence_reasons").insert({ d: "2026-12-16", player: "Tobias Keller", reason: "erfunden" })).error.message);
  expect(r).toContain("row-level security");
});

test("Öffentliche Rangliste: anw, n und kp aus dem echten SQL stimmen mit der App überein, ohne stk", async () => {
  const vorher = await state();
  const d = JSON.parse(JSON.stringify(vorher));
  const P = d.t.flatMap((t) => t.p).filter((p, i, L) => L.indexOf(p) == i);
  expect(P.length).toBeGreaterThan(3);
  // "heute" wie public_league (Europe/Zurich) und wie die App (TD, Zeitzone des Browsers): nur Trainings vor beiden Daten zählen
  const heute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date());
  const appHeute = await player.evaluate(() => TD);
  const bis = heute < appHeute ? heute : appHeute;
  const gueltig = (x) => !!x && typeof x == "object" && !Array.isArray(x) && /^\d{4}-\d{2}-\d{2}$/.test(x.d || "");
  const vergangen = d.m.flatMap((m) => m.tr.filter((x) => gueltig(x) && x.d < bis)).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const K = vergangen.length;
  expect(K).toBeGreaterThan(4);
  // P[0] war immer da (Serie K), P[1] fehlte nur am viertletzten Training (Serie 3), die anderen fehlen jedes dritte Mal (Serie < 3)
  vergangen.forEach((x, k) => { x.p = P.filter((p, j) => j == 0 || (j == 1 ? k != K - 4 : (j + k) % 3 != 0)) });
  d.m.forEach((m) => m.tr.forEach((x) => { if (gueltig(x) && x.d >= bis) x.p = [] }));
  expect((await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: d } })).status).toBe(200);
  try {
    const pub = (await rest("/rest/v1/rpc/public_league", { key: ANON, method: "POST", body: {} })).data;
    // Trainingsserie nur für Mitglieder: nicht in der öffentlichen Sicht
    expect(pub).not.toHaveProperty("stk");
    // nachgerechnet wie an() in der App
    const num = (v) => (typeof v == "number" ? v : typeof v == "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? +v.trim() : 0);
    d.m.forEach((m, i) => {
      const T = m.tr.filter(gueltig);
      expect(pub.m[i].tr.map((x) => x.n), "n, Monat " + i).toEqual(T.map((x) => (x.p || []).filter((p) => typeof p == "string").length));
      expect(pub.m[i].anw, "anw, Monat " + i).toEqual(Object.fromEntries(P.map((p) => [p, num((m.base || {})[p]) + T.filter((x) => x.d < bis && x.p.includes(p)).length])));
    });
    // Serie wie streak() in der App: nur noch für Mitglieder, aus den vollen Daten
    const stk = {};
    for (const p of P) {
      let last = 0;
      vergangen.forEach((x, k) => { if (!x.p.includes(p)) last = k + 1 });
      if (K - last >= 3) stk[p] = K - last;
    }
    expect(stk[P[0]]).toBe(K);
    expect(stk[P[1]]).toBe(3);
    // dieselben Werte rechnet die App als Mitglied aus den vollen Daten (an, gkOf wie public_league; streak nur für Mitglieder)
    await player.reload();
    await expect(player.locator("#lo")).toBeVisible();
    const app = () => player.evaluate(() => ({
      stk: Object.fromEntries(allP().map((p) => [p, streak(p).n]).filter((e) => e[1] >= 3)),
      anw: S.m.map((m) => Object.fromEntries(allP().map((p) => [p, an(m, p)]))),
      kp: S.m.map((m) => [0, 1].map((t) => gkOf(m, t))),
    }));
    await expect.poll(async () => (await app()).stk).toEqual(stk);
    const a = await app();
    expect(a.anw).toEqual(pub.m.map((m) => m.anw));
    expect(a.kp).toEqual(pub.m.map((m) => m.kp));
  } finally {
    await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: vorher } });
  }
});

test("Saison-Zeile: ungültige Daten und fremde Zeilen werden abgelehnt (serverseitig)", async () => {
  const vorher = await state();
  const r = await player.evaluate(async () => {
    const get = async () => (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    const send = async (patch, spalten) => {
      const d = await get();
      patch(d);
      return (await sb.from("league_state").update({ data: d, ...spalten }).eq("id", "main")).error?.message;
    };
    return {
      html: await send((d) => { d.m[1].res = ['<img src="x">', 1] }),
      kaputt: await send((d) => { d.m[1].res = null }),
      version: await send((d) => { d.v = 999 }),
      zeit: await send((d) => { d.m[1].tr[0].t = "<b>" }),
      gross: await send((d) => { d.pad = "x".repeat(3100000) }),
      zeile: await send(() => {}, { id: "andere" }),
      neu: (await sb.from("league_state").insert({ id: "andere", data: await get() })).error?.message,
      ohneZahl: await send((d) => { d.m[1].g.x = "y" }),
      gefaelscht: await send(() => {}, { updated_by: "00000000-0000-0000-0000-000000000000", client: "x".repeat(99) }),
      erlaubt: await send((d) => { d.m[1].res = [4, 3]; d.m[1].g.x = 1; delete d.m[1].g.x }),
      ich: me.id,
    };
  });
  for (const k of ["html", "kaputt", "version", "zeit", "gross", "zeile", "neu", "ohneZahl"]) expect(r[k], k).toContain("Ungültige Daten");
  expect(r.gefaelscht).toBeUndefined();
  expect(r.erlaubt).toBeUndefined();
  const z = (await rest("/rest/v1/league_state?id=eq.main&select=updated_by,client,data")).data[0];
  expect(z.updated_by).toBe(r.ich);
  expect(z.client.length).toBeLessThanOrEqual(40);
  expect(z.data.m[1].res).toEqual([4, 3]);
  expect((await rest("/rest/v1/league_state?id=neq.main&select=id")).data).toEqual([]);
  await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: vorher } });
});

test("Spieler darf Teams, Rollen und Strafen nicht ändern (serverseitig)", async () => {
  const r = await player.evaluate(async () => {
    const pen = await sb.from("penalties").insert({ d: "2026-10-28", player: "Tobias Keller", reason: "x", amount: 1 });
    const role = await sb.rpc("set_strafen", { uid: me.id, on_strafen: true });
    const cur = (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    cur.t[0].n = "Gehackt";
    const team = await sb.from("league_state").update({ data: cur }).eq("id", "main");
    return [pen.error && pen.error.message, role.error && role.error.message, team.error && team.error.message];
  });
  expect(r[0]).toContain("row-level security");
  expect(r[1]).toContain("Nur die Spielleitung");
  expect(r[2]).toContain("Nur Admins und Captains");
  expect((await state()).t[0].n).toBe("Lochball Legenden");
  // Infos: fremde Änderungen werden still verworfen, das Speichern selbst scheitert nicht
  const info = await player.evaluate(async () => {
    const cur = (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    cur.info = "## Gehackt";
    return (await sb.from("league_state").update({ data: cur }).eq("id", "main")).error;
  });
  expect(info).toBeNull();
  expect((await state()).info).toBeUndefined();
});

test("Strafenkasse: Spieler und Captains sehen den Kassenstand, aber kein Kassenbuch, buchen nichts und markieren nichts als bezahlt (serverseitig)", async () => {
  const anon = await rest("/rest/v1/cash_entries?select=id", { key: ANON });
  expect(anon.status).not.toBe(200);
  const k = await rest("/rest/v1/cash_entries", { method: "POST", body: { kind: "ein", amount: 50, note: "Startbestand" } });
  expect(k.status).toBe(201);
  expect((await rest("/rest/v1/cash_entries", { method: "POST", body: { kind: "aus", amount: 12.35, note: "Kreide" } })).status).toBe(201);
  const p = await rest("/rest/v1/penalties", { method: "POST", body: [{ d: "2026-10-21", player: "Tobias Keller", reason: "e2e offen", amount: 5, paid: false, paid_on: null }, { d: "2026-10-21", player: "Tobias Keller", reason: "e2e bezahlt", amount: 7, paid: true, paid_on: "2026-10-22" }] });
  expect(p.status).toBe(201);
  const [offen, bezahlt] = p.data.map((x) => x.id);
  const versuche = () => player.evaluate(async ([offen, bezahlt]) => ({
    lesen: (await sb.from("cash_entries").select("id")).data,
    buchen: (await sb.from("cash_entries").insert({ kind: "aus", amount: 50, note: "Bier" })).error?.message,
    weg: (await sb.from("cash_entries").delete().gt("id", 0)).error?.message ?? "ok",
    bezahlt: (await sb.from("penalties").update({ paid: true }).eq("id", offen)).error?.message ?? "ok",
    offen: (await sb.from("penalties").update({ paid: false }).eq("id", bezahlt)).error?.message ?? "ok",
    loeschen: (await sb.from("penalties").delete().eq("id", bezahlt)).error?.message ?? "ok",
    kasse: (await sb.rpc("can_cash")).data,
    stand: await sb.rpc("cash_balance"),
  }), [offen, bezahlt]);
  // Kassenstand = bezahlte Geldstrafen + Einzahlungen − Auszahlungen, nachgerechnet am Server vorbei (Rappen)
  const rp = (L) => L.reduce((t, x) => t + Math.round(x.amount * 100), 0);
  const erwartet = async () => {
    const b = rp((await rest("/rest/v1/penalties?select=amount&paid=is.true&item=is.null")).data);
    const e = rp((await rest("/rest/v1/cash_entries?select=amount&kind=eq.ein")).data), a = rp((await rest("/rest/v1/cash_entries?select=amount&kind=eq.aus")).data);
    return { bezahlt: b / 100, ein: e / 100, aus: a / 100, stand: (b + e - a) / 100 };
  };
  // ohne Login nicht aufrufbar
  expect((await rest("/rest/v1/rpc/cash_balance", { key: ANON, method: "POST", body: {} })).status).not.toBe(200);
  const pruefen = async () => {
    const r = await versuche();
    // den Kassenstand (nur Summen) sehen alle Mitglieder, das Kassenbuch nicht
    expect(r.stand.error).toBeNull();
    expect(r.stand.data).toEqual(await erwartet());
    expect(r.stand.data.ein).toBe(50);
    expect(r.stand.data.bezahlt).toBeGreaterThanOrEqual(7);
    expect(r.lesen).toEqual([]);
    expect(r.buchen).toContain("row-level security");
    expect(r.kasse).toBe(false);
    expect((await rest("/rest/v1/cash_entries?select=note&order=id")).data).toEqual([{ note: "Startbestand" }, { note: "Kreide" }]);
    expect((await rest("/rest/v1/penalties?select=id,paid,paid_on&reason=like.e2e*&order=id")).data).toEqual([{ id: offen, paid: false, paid_on: null }, { id: bezahlt, paid: true, paid_on: "2026-10-22" }]);
  };
  try {
    await pruefen(); // Spieler
    await rest("/rest/v1/members?user_id=eq." + playerId, { method: "PATCH", body: { role: "captain" } });
    await pruefen(); // Captain: erfasst Strafen, aber immer offen; löscht nur offene
    const neu = await player.evaluate(async () => (await sb.from("penalties").insert({ d: "2026-10-21", player: "Tobias Keller", reason: "e2e captain", amount: 3, paid: true, paid_on: "2020-01-01", created_by: null }).select("paid,paid_on,created_by").single()));
    expect(neu.error).toBeNull();
    expect(neu.data).toEqual({ paid: false, paid_on: null, created_by: playerId });
    expect(await player.evaluate(async (id) => (await sb.from("penalties").delete().eq("id", id).select("id")).data.length, offen)).toBe(1);
  } finally {
    await rest("/rest/v1/members?user_id=eq." + playerId, { method: "PATCH", body: { role: "player" } });
    await rest("/rest/v1/penalties?reason=like.e2e*", { method: "DELETE" });
    await rest("/rest/v1/cash_entries?id=gt.0", { method: "DELETE" });
  }
});

test("Event-Daten: nur Spielleitung und Captains ändern sie, ungültige abgelehnt, öffentlich sichtbar (serverseitig)", async () => {
  const vorher = await state();
  const send = (page, patch) => page.evaluate(async (patch) => {
    const cur = (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    Object.assign(cur, patch);
    return (await sb.from("league_state").update({ data: cur }).eq("id", "main")).error?.message || null;
  }, patch);
  try {
    expect(await send(admin, { wev: "2026-12-16", sev: "2027-05-14" })).toBeNull();
    expect((await state()).wev).toBe("2026-12-16");
    // Spieler: Änderung still verworfen (wie info), Speichern scheitert nicht
    expect(await send(player, { wev: "2026-12-30", sev: null })).toBeNull();
    expect([(await state()).wev, (await state()).sev]).toEqual(["2026-12-16", "2027-05-14"]);
    // ungültig: abgelehnt, auch für die Spielleitung
    expect(await send(admin, { wev: "<b>" })).toContain("Ungültige Daten: Event-Datum");
    expect(await send(admin, { sev: 20270514 })).toContain("Ungültige Daten: Event-Datum");
    // Besucher sehen die gewählten Daten
    const pub = (await rest("/rest/v1/rpc/public_league", { key: ANON, method: "POST", body: {} })).data;
    expect([pub.wev, pub.sev]).toEqual(["2026-12-16", "2027-05-14"]);
  } finally {
    await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: vorher } });
  }
});

test("Trainingsleitung: nur die Spielleitung teilt ein, ein Spieler trägt nur sich selbst ein oder aus (serverseitig)", async () => {
  const vorher = await state();
  // Leitung von zwei Trainings direkt über den Client setzen (wie ein manipulierter Client); Fehler oder null
  const send = (page, a, b) => page.evaluate(async ([a, b]) => {
    const cur = (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    const set = (x, v) => { if (v) x.lead = v; else delete x.lead };
    set(cur.m[0].tr[0], a);
    set(cur.m[0].tr[1], b);
    return (await sb.from("league_state").update({ data: cur }).eq("id", "main")).error?.message || null;
  }, [a, b]);
  const leads = async () => { const s = await state(); return [s.m[0].tr[0].lead, s.m[0].tr[1].lead] };
  try {
    const s = await state();
    s.m[0].tr[0].lead = "Tobias Keller";
    delete s.m[0].tr[1].lead;
    await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: s } });
    // Spieler: fremde Leitung entfernen und jemand anderen einteilen – still verworfen, Speichern scheitert nicht
    expect(await send(player, null, "Tobias Keller")).toBeNull();
    expect(await leads()).toEqual(["Tobias Keller", undefined]);
    // sich selbst eintragen, auch anstelle einer anderen Leitung („Übernehmen“) – gilt
    expect(await send(player, "Silvan Frey", "Silvan Frey")).toBeNull();
    expect(await leads()).toEqual(["Silvan Frey", "Silvan Frey"]);
    // die eigene Leitung jemand anderem geben: verworfen; sich austragen: gilt
    expect(await send(player, "Tobias Keller", null)).toBeNull();
    expect(await leads()).toEqual(["Silvan Frey", undefined]);
    // Spielleitung: beliebig
    expect(await send(admin, "Tobias Keller", "Silvan Frey")).toBeNull();
    expect(await leads()).toEqual(["Tobias Keller", "Silvan Frey"]);
  } finally {
    await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: vorher } });
  }
});

test("Konto ohne Einladung wird kein Mitglied und sieht keine geschützten Daten", async () => {
  const fremd = { email: "fremd@e2e.test", password: pw() };
  // auch wenn das Konto Benutzerdaten mitbringt, die nach Einladung aussehen (die kann jede Person selbst setzen)
  const u = await rest("/auth/v1/admin/users", { method: "POST", body: { ...fremd, email_confirm: true, user_metadata: { invited: true } } });
  expect(u.status).toBe(200);
  try {
    expect((await rest("/rest/v1/members?user_id=eq." + u.data.id + "&select=user_id")).data).toEqual([]);
    const t = await fetch(URL + "/auth/v1/token?grant_type=password", {
      method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify(fremd),
    }).then((r) => r.json());
    expect(t.access_token).toBeTruthy();
    const als = (p) => fetch(URL + p, { headers: { apikey: ANON, Authorization: "Bearer " + t.access_token } }).then((r) => r.json());
    expect(await als("/rest/v1/league_state?select=id")).toEqual([]);
    expect(await als("/rest/v1/members?select=email")).toEqual([]);
    // Kassenstand nur für Mitglieder
    const kb = await fetch(URL + "/rest/v1/rpc/cash_balance", { method: "POST", headers: { apikey: ANON, Authorization: "Bearer " + t.access_token, "Content-Type": "application/json" }, body: "{}" });
    expect(kb.status).not.toBe(200);
    expect(await kb.text()).toContain("Nur für Mitglieder");
  } finally {
    await rest("/auth/v1/admin/users/" + u.data.id, { method: "DELETE" });
  }
});

test("Entfernte Mitgliedschaft entsteht bei einem späteren Update von app_metadata nicht neu", async () => {
  const gast = { email: "eingeladen@e2e.test", password: pw() };
  // wie die Function invite: Konto mit app_metadata.invited = true – der Trigger legt das Mitglied an
  const u = await rest("/auth/v1/admin/users", { method: "POST", body: { ...gast, email_confirm: true, app_metadata: { invited: true } } });
  expect(u.status).toBe(200);
  const mitglied = async () => (await rest("/rest/v1/members?user_id=eq." + u.data.id + "&select=user_id")).data;
  try {
    expect(await mitglied()).toEqual([{ user_id: u.data.id }]);
    // die Spielleitung entfernt die Mitgliedschaft, das Konto bleibt
    expect([200, 204]).toContain((await rest("/rest/v1/members?user_id=eq." + u.data.id, { method: "DELETE" })).status);
    expect(await mitglied()).toEqual([]);
    // späteres Update von app_metadata (invited bleibt true): kein neues Mitglied
    const upd = await rest("/auth/v1/admin/users/" + u.data.id, { method: "PUT", body: { app_metadata: { invited: true, zusatz: "e2e" } } });
    expect(upd.status).toBe(200);
    expect(upd.data.app_metadata).toMatchObject({ invited: true, zusatz: "e2e" });
    expect(await mitglied()).toEqual([]);
  } finally {
    await rest("/auth/v1/admin/users/" + u.data.id, { method: "DELETE" });
  }
});

test("Push-Abo: nur bekannte Push-Dienste, gespeichertes Abo muss zur Adresse passen (serverseitig)", async () => {
  const r = await player.evaluate(async () => {
    const fcm = "https://fcm.googleapis.com/fcm/send/e2e-" + me.id;
    const keys = { p256dh: "x", auth: "y" };
    const save = async (endpoint, sub) => (await sb.from("push_subscriptions").insert({ endpoint, user_id: me.id, sub })).error?.code;
    return {
      anders: await save(fcm, { endpoint: "https://example.org/x", keys }),
      ohne: await save(fcm, { keys }),
      fremd: await save("https://example.org/x", { endpoint: "https://example.org/x", keys }),
      gut: (await save(fcm, { endpoint: fcm, keys })) ?? "ok",
      weg: (await sb.from("push_subscriptions").delete().eq("endpoint", fcm)).error?.code ?? "ok",
    };
  });
  for (const k of ["anders", "ohne", "fremd"]) expect(r[k], k).toBe("23514"); // check_violation
  expect(r.gut).toBe("ok");
  expect(r.weg).toBe("ok");
  expect((await rest("/rest/v1/push_subscriptions?endpoint=like.*e2e-*&select=endpoint")).data).toEqual([]);
});

test("Spielleitung macht den Spieler zum Strafenchef – danach darf er Strafen eintragen", async () => {
  await admin.reload();
  await admin.click("nav [data-tab=team]"); await teamsOffen(admin);
  await admin.click("h3[data-acc=us]");
  await admin.locator(`input[data-mstraf='${playerId}']`).check();
  await expect.poll(async () => (await rest("/rest/v1/members?user_id=eq." + playerId + "&select=strafen")).data[0].strafen).toBe(true);

  await player.reload();
  await player.click("nav [data-tab=kasse]");
  const f = player.locator("form#pen");
  await f.locator("select[name=p]").selectOption("Tobias Keller");
  await f.locator("input[name=g]").fill("zu spät");
  await f.locator("input[name=b]").fill("5");
  await f.locator("button.add").click();
  await expect.poll(async () => (await rest("/rest/v1/penalties?select=player,reason,amount")).data).toEqual([{ player: "Tobias Keller", reason: "zu spät", amount: 5 }]);
});

test("Strafenchef pflegt den Strafenkatalog im Reiter Kasse, Spieler ohne Rolle nicht", async () => {
  await player.click("nav [data-tab=kasse]"); await teamsOffen(player);
  const f = player.locator("form#catf");
  await f.locator("input[name=g]").fill("Handy im Training");
  await f.locator("input[name=b]").fill("10");
  await f.locator("button.add").click();
  await expect.poll(async () => (await rest("/rest/v1/penalty_catalog?reason=eq.Handy%20im%20Training&select=reason,amount,item")).data).toEqual([{ reason: "Handy im Training", amount: 10, item: null }]);
  // Katalog der Herren Inter aus der Migration, inkl. Sachstrafen
  const all = (await rest("/rest/v1/penalty_catalog?select=reason,amount,item&order=reason")).data;
  expect(all).toHaveLength(7);
  expect(all).toContainEqual({ reason: "Shutout vom Goali (Hauptmatch)", amount: 0, item: "Kiste Bier" });
  // bearbeiten (Grund + Betrag)
  await player.locator(".catr", { hasText: "Handy im Training" }).locator("[data-catedit]").click();
  await player.locator("form#cate input[name=g]").fill("Handy in der Garderobe");
  await player.locator("form#cate input[name=b]").fill("15");
  await player.locator("form#cate button.add", { hasText: "Speichern" }).click();
  await expect.poll(async () => (await rest("/rest/v1/penalty_catalog?reason=like.Handy*&select=reason,amount")).data).toEqual([{ reason: "Handy in der Garderobe", amount: 15 }]);
  // ohne Login: nicht lesbar
  expect((await rest("/rest/v1/penalty_catalog?select=id", { key: ANON })).status).not.toBe(200);
});

test("Strafenchef markiert als bezahlt (Datum vom Server) und führt das Kassenbuch", async () => {
  const heute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date()); // JJJJ-MM-TT
  await player.reload();
  await player.click("nav [data-tab=kasse]");
  await player.locator("#pliste .pnr", { hasText: "Tobias Keller" }).locator("[data-pnpay]").click();
  await expect.poll(async () => (await rest("/rest/v1/penalties?select=paid,paid_on,paid_by&reason=eq.zu%20sp%C3%A4t")).data).toEqual([{ paid: true, paid_on: heute, paid_by: playerId }]);
  // Datum und Person kommen vom Server, nicht vom Gerät
  const fremd = await player.evaluate(async () => (await sb.from("penalties").update({ paid_on: "2020-01-01", paid_by: null }).eq("reason", "zu spät").select("paid_on,paid_by").single()).data);
  expect(fremd).toEqual({ paid_on: heute, paid_by: playerId });

  const f = player.locator("form#cashf");
  await f.locator("select[name=k]").selectOption("ein");
  await f.locator("input[name=a]").fill("20");
  await f.locator("input[name=n]").fill("Spende Sponsor");
  await f.locator("button.add").click();
  await expect.poll(async () => (await rest("/rest/v1/cash_entries?select=kind,amount,note,by_name,created_by")).data).toEqual([{ kind: "ein", amount: 20, note: "Spende Sponsor", by_name: "Silvan Frey", created_by: playerId }]);
  await expect(player.locator("#kasse [data-ksum=k]")).toHaveText("CHF 25.00"); // 5 bezahlt + 20 Einzahlung
  const r = await player.evaluate(async () => {
    const t = async (row) => (await sb.from("cash_entries").insert(row)).error?.code ?? "ok";
    const gefaelscht = await sb.from("cash_entries").insert({ kind: "aus", amount: 1.5, note: "  Kreide  ", created_by: null, created_at: "2020-01-01T00:00:00Z", by_name: "Jemand" }).select("note,by_name,created_at").single();
    return {
      null: await t({ kind: "ein", amount: 0, note: "x" }), drei: await t({ kind: "ein", amount: 1.234, note: "x" }), viel: await t({ kind: "ein", amount: 10000.01, note: "x" }),
      art: await t({ kind: "plus", amount: 1, note: "x" }), leer: await t({ kind: "aus", amount: 1, note: "   " }), lang: await t({ kind: "aus", amount: 1, note: "x".repeat(201) }),
      aendern: (await sb.from("cash_entries").update({ amount: 999 }).gt("id", 0)).error?.code ?? "ok",
      gefaelscht: gefaelscht.data, jahr: gefaelscht.data.created_at.slice(0, 4),
    };
  });
  for (const k of ["null", "drei", "viel", "art", "leer", "lang"]) expect(r[k], k).toBe("23514"); // check_violation
  expect(r.aendern).toBe("42501"); // keine Rechte zum Ändern: korrigieren = löschen und neu buchen
  expect(r.gefaelscht).toMatchObject({ note: "Kreide", by_name: "Silvan Frey" });
  expect(r.jahr).not.toBe("2020");
  await player.reload();
  await player.click("nav [data-tab=kasse]");
  await expect(player.locator("#kasse [data-ksum=k]")).toHaveText("CHF 23.50");
  player.once("dialog", (d) => d.accept());
  await player.locator("#kbuch .kbr", { hasText: "Kreide" }).locator("[data-cashdel]").click();
  await expect.poll(async () => (await rest("/rest/v1/cash_entries?select=note")).data).toEqual([{ note: "Spende Sponsor" }]);
  // die Spielleitung sieht dasselbe Kassenbuch
  await admin.reload();
  await admin.click("nav [data-tab=kasse]");
  await expect(admin.locator("#kbuch")).toContainText("Spende Sponsor");
  await expect(admin.locator("#kasse [data-ksum=k]")).toHaveText("CHF 25.00");
  // Spieleransicht: derselbe Kassenstand vom Server (cash_balance), ohne Kassenbuch
  await admin.locator("[data-view=player]").click();
  await expect(admin.locator("#kbuch")).toHaveCount(0);
  await expect(admin.locator("#kasse [data-ksum=k]")).toHaveText("CHF 25.00");
  await expect(admin.locator("#kasse [data-ksum=e]")).toHaveText("+ CHF 20.00");
  await admin.locator("[data-view=admin]").click();
  await expect(admin.locator("#kbuch")).toBeVisible();
});

test("Rolle Trainer: nur die Spielleitung vergibt sie, nur Trainer schalten ihre Kopie (serverseitig)", async () => {
  const trainer = async () => (await rest("/rest/v1/members?user_id=eq." + playerId + "&select=trainer,lead_mail_cc")).data[0];
  expect(await trainer()).toEqual({ trainer: false, lead_mail_cc: true });
  // Spieler ohne Rolle: weder sich selbst zum Trainer machen noch die Kopie schalten, auch nicht direkt in der Tabelle
  await player.reload();
  const r = await player.evaluate(async () => {
    const set = await sb.rpc("set_trainer", { uid: me.id, on_trainer: true });
    const cc = await sb.rpc("set_lead_cc", { on_cc: false });
    await sb.from("members").update({ trainer: true, lead_mail_cc: false }).eq("user_id", me.id);
    const self = await sb.rpc("me");
    return [set.error && set.error.message, cc.error && cc.error.message, self.data.trainer];
  });
  expect(r[0]).toContain("Nur die Spielleitung");
  expect(r[1]).toContain("Nur für Trainer");
  expect(r[2]).toBe(false);
  expect(await trainer()).toEqual({ trainer: false, lead_mail_cc: true });
  await expect(player.locator("[data-leadcc]")).toHaveCount(0);

  // Spielleitung vergibt die Rolle unter Benutzer & Rollen
  await admin.reload();
  await admin.click("nav [data-tab=team]"); await teamsOffen(admin);
  await admin.click("h3[data-acc=us]");
  await admin.locator(`input[data-mtrainer='${playerId}']`).check();
  await expect.poll(trainer).toEqual({ trainer: true, lead_mail_cc: true });

  // Trainer schaltet seine Kopie in der App aus, darf aber anderen keine Rolle geben
  await player.reload();
  await player.click("nav [data-tab=team]"); await teamsOffen(player);
  await player.click("h3[data-acc=trc]");
  await player.locator("[data-leadcc]").uncheck();
  await expect.poll(trainer).toEqual({ trainer: true, lead_mail_cc: false });
  const adminId = (await rest("/rest/v1/members?email=eq." + ADMIN.email + "&select=user_id")).data[0].user_id;
  const other = await player.evaluate(async (id) => (await sb.rpc("set_trainer", { uid: id, on_trainer: true })).error.message, adminId);
  expect(other).toContain("Nur die Spielleitung");
  expect((await rest("/rest/v1/members?user_id=eq." + adminId + "&select=trainer")).data[0].trainer).toBe(false);
  // ohne Login nicht aufrufbar
  expect((await rest("/rest/v1/rpc/set_trainer", { key: ANON, method: "POST", body: { uid: playerId, on_trainer: false } })).status).not.toBe(200);

  // Rolle wieder entziehen; beim erneuten Vergeben ist die Kopie wieder eingeschaltet
  await admin.locator(`input[data-mtrainer='${playerId}']`).uncheck();
  await expect.poll(trainer).toEqual({ trainer: false, lead_mail_cc: false });
  await admin.locator(`input[data-mtrainer='${playerId}']`).check();
  await expect.poll(trainer).toEqual({ trainer: true, lead_mail_cc: true });
});

test("Resultat der Spielleitung erscheint sofort in der öffentlichen Rangliste", async ({ page }) => {
  await admin.click("nav [data-tab=spiel]");
  await admin.click("[data-c='2']"); // November
  await admin.click("[data-sped]"); // Spieltag freigeben
  const plus = (t) => admin.locator(`button[data-k=res][data-t='${t}'][data-d='1']`).first();
  await plus(0).click();
  await plus(0).click();
  await plus(1).click();
  await expect.poll(async () => (await state()).m[2].res).toEqual([2, 1]);

  await page.goto("/");
  const sp = page.locator(".card", { has: page.locator("h3", { hasText: /^Spieltage$/ }) });
  await expect(sp.locator(".row", { hasText: "November" })).toContainText("2 : 1");
});

test("Jede Änderung wird automatisch gesichert (Datensicherung)", async () => {
  const h = (await rest("/rest/v1/league_state_history?select=reason")).data.map((x) => x.reason);
  expect(h).toContain("Änderung");
  // ältere Sicherungen: nur die 14 neuesten bleiben
  const d = await state();
  for (let i = 0; i < 16; i++) await rest("/rest/v1/league_state_history", { method: "POST", body: { state_id: "main", data: d, reason: "Limit " + i } });
  // alles der letzten 14 Tage bleibt; ältere nur, solange sie zu den 14 neuesten gehören
  expect((await rest("/rest/v1/league_state_history?select=id&reason=like.Limit*")).data.length).toBe(16);
  await rest("/rest/v1/league_state_history?reason=like.Limit*", { method: "PATCH", body: { saved_at: "2020-01-01T00:00:00Z" } });
  await rest("/rest/v1/league_state_history", { method: "POST", body: { state_id: "main", data: d, reason: "neu" } });
  const alt = (await rest("/rest/v1/league_state_history?select=reason&reason=like.Limit*")).data.length;
  expect(alt).toBeLessThanOrEqual(13);
  expect((await rest("/rest/v1/league_state_history?select=reason&reason=eq.neu")).data.length).toBe(1);
});

test("Hall pflegen Spielleitung und Captains, Spieler nicht (serverseitig)", async () => {
  const pflegen = () => player.evaluate(async () => {
    const a = await sb.from("hall_seasons").upsert({ season: "90/91", sommer: "SpVgg Nieder", team_a: "Alte Füchse", logo_a: "data:image/webp;base64,AAAA" });
    const b = await sb.from("hall_photos").insert({ season: "90/91", kind: "sommer", data: "data:image/jpeg;base64,AAAA" });
    return [a.error && a.error.message, b.error && b.error.message];
  });
  const r = await pflegen();
  expect(r[0]).toContain("row-level security");
  expect(r[1]).toContain("row-level security");

  await rest("/rest/v1/members?user_id=eq." + playerId, { method: "PATCH", body: { role: "captain" } });
  expect(await pflegen()).toEqual([null, null]);
  await player.evaluate(() => sb.from("hall_seasons").delete().eq("season", "90/91"));
  await rest("/rest/v1/members?user_id=eq." + playerId, { method: "PATCH", body: { role: "player" } });
  expect((await rest("/rest/v1/hall_seasons?select=season&season=eq.90/91")).data).toEqual([]);
  expect((await rest("/rest/v1/hall_photos?select=id")).data).toEqual([]);
});

test("App-Aktivität: nur eigene Einträge, Mitglieder sehen nur Punkte, Spielleitung ist markiert", async () => {
  const r = await player.evaluate(async () => {
    for (let i = 0; i < 5; i++) await sb.rpc("log_activity", { aktion: true }); // höchstens 3 pro Tag
    const t = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const a = await sb.rpc("activity_points", { von: t(-1), bis: t(1) });
    const b = await sb.from("app_activity").select("player");
    return [a.data, b.error && b.error.message];
  });
  expect(r[0]).toContainEqual({ player: "Silvan Frey", punkte: 1, spielleitung: false });
  expect(r[0].find((x) => x.player == "Othmar Oeler").spielleitung).toBe(true);
  expect(r[1]).toContain("permission denied");
  expect((await rest("/rest/v1/rpc/activity_points", { key: ANON, method: "POST", body: { von: "2026-01-01", bis: "2027-01-01" } })).status).not.toBe(200);
  expect((await rest("/rest/v1/rpc/log_activity", { key: ANON, method: "POST", body: {} })).status).not.toBe(200);
});

test("Restaurants: Wiederherstellung aus dem Verlauf, ein Spieler kann sie nicht überschreiben", async () => {
  const s = await state();
  s.m[0].tr[0].r = "Rössli";
  expect((await rest("/rest/v1/league_state_history", { method: "POST", body: { state_id: "main", data: s, reason: "Test" } })).status).toBe(201);
  const r = await rest("/rest/v1/rpc/restore_restaurants", { method: "POST", body: {} });
  expect(r.data).toBeGreaterThan(0);
  expect((await state()).m[0].tr[0].r).toBe("Rössli");
  expect((await rest("/rest/v1/rpc/restore_restaurants", { key: ANON, method: "POST", body: {} })).status).not.toBe(200);

  await player.evaluate(async () => {
    const cur = (await sb.from("league_state").select("data").eq("id", "main").single()).data.data;
    delete cur.m[0].tr[0].r;
    await sb.from("league_state").update({ data: cur }).eq("id", "main");
  });
  expect((await state()).m[0].tr[0].r).toBe("Rössli");
  delete s.m[0].tr[0].r;
  await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { data: s } });
});

test("Spielleitung löscht einen Benutzer – Konto weg, Spieler und Daten bleiben", async () => {
  // der Spieler hat zuletzt gespeichert (updated_by) – das darf das Löschen nicht blockieren
  await rest("/rest/v1/league_state?id=eq.main", { method: "PATCH", body: { updated_by: playerId } });
  const r = await player.evaluate(async (uid) => (await sb.rpc("delete_member", { uid })).error.message, playerId);
  expect(r).toContain("Nur die Spielleitung");
  await admin.reload();
  await admin.click("nav [data-tab=team]"); await teamsOffen(admin);
  await admin.click("h3[data-acc=us]");
  admin.once("dialog", (d) => d.accept());
  await admin.locator(`[data-mdel='${playerId}']`).click();
  await expect.poll(async () => (await rest("/rest/v1/members?user_id=eq." + playerId + "&select=user_id")).data).toEqual([]);
  expect((await rest("/auth/v1/admin/users/" + playerId)).status).toBe(404);
  expect(JSON.stringify((await state()).t)).toContain("Silvan Frey");
  expect((await rest("/rest/v1/league_state?id=eq.main&select=updated_by")).data[0].updated_by).toBeNull();
  await expect(admin.locator(".card", { hasText: "Benutzer & Rollen" })).not.toContainText(PLAYER.email);
  expect((await rest("/rest/v1/absence_reasons?select=player")).data).toEqual([{ player: "Silvan Frey" }]); // Grund bleibt, Spieler bleibt
});

test("Wartungsstatus: öffentlich lesbar, aber nur vom Release änderbar", async ({ page }) => {
  expect((await rest("/rest/v1/app_status?select=maintenance", { key: ANON })).data).toEqual([{ maintenance: false }]);
  await rest("/rest/v1/app_status?id=eq.main", { key: ANON, method: "PATCH", body: { maintenance: true } });
  const r = await admin.evaluate(async () => (await sb.from("app_status").update({ maintenance: true }).eq("id", "main").select()).error.message);
  expect(r).toContain("permission denied"); // auch die Spielleitung nicht – nur der Release-Workflow
  expect((await rest("/rest/v1/app_status?select=maintenance")).data).toEqual([{ maintenance: false }]);
  // eingeschaltet (wie im Release-Workflow) → Wartungsseite, ausgeschaltet → App lädt neu
  await rest("/rest/v1/app_status?id=eq.main", { method: "PATCH", body: { maintenance: true } });
  await page.goto("/");
  await expect(page.locator("#wart")).toBeVisible();
  await rest("/rest/v1/app_status?id=eq.main", { method: "PATCH", body: { maintenance: false } });
  await page.evaluate(() => maint());
  await expect(page.locator("#wart")).toBeHidden();
});

test("Hall of INTER Fame: Gewinner und Fotos öffentlich", async () => {
  // Das Ende der Wartung lädt offene Seiten neu – manchmal genau jetzt. Dann einfach nochmals versuchen.
  const nochmals = async (fn) => {
    for (let i = 0; ; i++) {
      try {
        await admin.waitForFunction(() => typeof sb != "undefined" && !!sb && !!me, null, { timeout: 15000 }); // nach dem Neuladen erst, wenn die App bereit ist
        return await admin.evaluate(fn);
      } catch (e) {
        if (i > 3 || !/destroyed|navigation|attached|is not defined|Timeout/i.test(e.message)) throw e;
        await admin.waitForLoadState("load").catch(() => {});
        await expect(admin.locator("#lo")).toBeVisible();
      }
    }
  };
  const r = await nochmals(async () => {
    await sb.from("hall_photos").delete().eq("season", "91/92"); // ein abgebrochener Versuch hinterlässt sonst Bilder
    const a = await sb.from("hall_seasons").upsert({ season: "91/92", sommer: "SpVgg Nieder", attendance: "Beat Rentsch" });
    const b = await sb.from("hall_photos").insert({ season: "91/92", caption: "Pokal", data: "data:image/jpeg;base64,AAAA" });
    const c = await sb.from("hall_photos").insert({ season: "91/92", data: "<script>" });
    const bild = { season: "91/92", kind: "scorer", data: "data:image/jpeg;base64,AAAA" };
    const d = await sb.from("hall_photos").insert(bild);
    const e = await sb.from("hall_photos").insert(bild);
    const f = await sb.from("hall_photos").insert({ ...bild, kind: "falsch" });
    return [a.error, b.error, c.error && c.error.message, d.error, e.error && e.error.message, f.error && f.error.message];
  });
  expect(r[0]).toBeNull();
  expect(r[1]).toBeNull();
  expect(r[2]).toContain("hall_photos_data_check");
  expect(r[3]).toBeNull();
  expect(r[4]).toContain("hall_photos_kind"); // nur ein Bild pro Titel
  expect(r[5]).toContain("hall_photos_kind_check");
  expect((await rest("/rest/v1/hall_seasons?select=season,sommer&season=eq.91/92", { key: ANON })).data).toEqual([{ season: "91/92", sommer: "SpVgg Nieder" }]);
  expect((await rest("/rest/v1/hall_seasons?select=team_a&season=eq.23/24", { key: ANON })).data).toEqual([{ team_a: "Kox Fillers" }]);
  expect((await rest("/rest/v1/hall_photos?select=caption&kind=is.null", { key: ANON })).data).toEqual([{ caption: "Pokal" }]);
  expect((await rest("/rest/v1/hall_photos?select=created_by", { key: ANON })).status).not.toBe(200);
  expect((await rest("/rest/v1/hall_photos", { key: ANON, method: "POST", body: { season: "91/92", data: "data:image/jpeg;base64,AAAA" } })).status).not.toBe(201);
  expect((await rest("/rest/v1/hall_seasons", { key: ANON, method: "POST", body: { season: "x" } })).status).not.toBe(201);
  // Saison löschen nimmt die Fotos mit
  await nochmals(() => sb.from("hall_seasons").delete().eq("season", "91/92"));
  expect((await rest("/rest/v1/hall_photos?select=id")).data).toEqual([]);
});
