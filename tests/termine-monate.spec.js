// Spielleitung: Trainings und Match Days bearbeiten, Trainings einem anderen Monat zuteilen (Teams-Reiter)
// Der Match Day eines Monats ist immer sein spätester Termin.
const { test, expect, login, teamsOffen, erwarteDialog, naechsterDialog, ruhig } = require("./fixtures");

const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const BTN = "📅 Trainings und Spieldaten bearbeiten";
const db = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_db")).data);
const dates = (d, i) => d.m[i].tr.map((x) => x.d);
// Datum/Zeit setzen: WebKit meldet die Änderung erst beim Verlassen des Felds
const put = async (loc, v) => { await loc.fill(v); await loc.blur(); };

// Oktober bekommt Trainings (inkl. Anwesenheit, Abmeldung, Leitung, Gast, Restaurant) und einen Match Day; ohne Resultat
const OKT = `d.m[1].tr = [
  { d: "2026-09-30", p: ["Andreas Scherrer"] },
  { d: "2026-10-07", t: "19:00", p: ["Andreas Scherrer", "Silvan Frey"], ab: ["Beat Rentsch"], st: { "Julien Stadler": "v" }, lead: "Julien Stadler", gs: [{ n: "Gast G", gk: true }], r: "Pizzeria Roma" },
  { d: "2026-10-14", p: [] }];`;

async function seed(page, { player = "Andreas Scherrer", patch = "", view = "" } = {}) {
  await page.goto("/");
  await page.evaluate(({ player, patch, view }) => {
    const d = fix(def());
    new Function("d", patch)(d);
    localStorage.setItem("__mock_db", JSON.stringify({ id: "main", data: d }));
    if (player) localStorage.setItem("__mock_player", player);
    if (view) localStorage.setItem("ic_view", view);
  }, { player, patch, view });
}
async function openEditor(page) {
  await login(page, ADMIN);
  await page.click("nav [data-tab=team]"); await teamsOffen(page);
  await page.locator("#term [data-term]").click();
  await expect(page.locator("#term .tmb")).toHaveCount(8);
  // vergangene Termine sind zugeklappt – für die Bearbeitungstests alle aufklappen
  const zu = page.locator("#term [data-tpast][aria-expanded=false]");
  while (await zu.count()) await zu.first().click();
}

test("vergangene Termine sind im Editor zugeklappt, pro Monat aufklappbar", async ({ page }) => {
  await seed(page);
  await login(page, ADMIN);
  await page.click("nav [data-tab=team]"); await teamsOffen(page);
  await page.locator("#term [data-term]").click();
  const td = await page.evaluate(() => TD);
  const vergangen = await page.evaluate(() => S.m.map((m) => m.tr.filter((x) => x.d < TD).length));
  const nov = block(page, 2), t = vergangen[2]; // November-Block: 21.10. ist vorbei
  expect(t).toBeGreaterThan(0);
  // nur kommende Termine sichtbar, Knopf mit Anzahl
  await expect(nov.locator(".tmr")).toHaveCount(await page.evaluate(() => S.m[2].tr.filter((x) => x.d >= TD).length));
  await expect(nov.locator("[data-tpast]")).toHaveText(`▸ ${t} ${t == 1 ? "vergangener Termin" : "vergangene Termine"} anzeigen`);
  for (const d of await nov.locator("[data-tmd]").evaluateAll((L) => L.map((e) => e.value))) expect(d >= td).toBe(true);
  // Monat ohne vergangene Termine: kein Knopf
  await expect(block(page, 3).locator("[data-tpast]")).toHaveCount(0);
  // aufklappen und wieder zuklappen
  await nov.locator("[data-tpast]").click();
  await expect(nov.locator("[data-tpast]")).toHaveAttribute("aria-expanded", "true");
  await expect(nov.locator(".tmr")).toHaveCount(await page.evaluate(() => S.m[2].tr.length));
  await nov.locator("[data-tpast]").click();
  await expect(nov.locator("[data-tpast]")).toHaveAttribute("aria-expanded", "false");
  await expect(nov.locator(".tmr", { hasText: "21.10.2026" })).toHaveCount(0);
});
const block = (page, i) => page.locator(`#term [data-tmb="${i}"]`);
const monat = (page) => page.locator(".card", { has: page.locator("h3", { hasText: "Monatsübersicht" }) });
const overview = (page) => page.locator(".card", { has: page.locator("h3", { hasText: "Übersicht pro Training" }) });
const cells = (page, name) => monat(page).locator("tr", { hasText: name }).locator("td").allTextContents();

test("nur die Spielleitung sieht „Trainings und Spieldaten bearbeiten“", async ({ page }) => {
  await seed(page);
  await login(page, ADMIN);
  await page.click("nav [data-tab=team]"); await teamsOffen(page);
  await expect(page.getByRole("button", { name: BTN })).toBeVisible();
  // Ansicht „Spieler“ der Spielleitung: kein Button
  await page.locator("[data-view=player]").click();
  await expect(page.locator("main")).toContainText("Lochball Legenden");
  await expect(page.getByRole("button", { name: BTN })).toHaveCount(0);
  await expect(page.locator("#term")).toHaveCount(0);
});

for (const [wer, user] of [["Captain", undefined], ["Spieler", SPIELER]]) {
  test(`${wer} sieht den Termin-Editor nicht`, async ({ page }) => {
    await seed(page, { player: user ? null : "Andreas Scherrer" });
    await login(page, user);
    await page.click("nav [data-tab=team]"); await teamsOffen(page);
    await expect(page.locator("main")).toContainText("Lochball Legenden");
    await expect(page.getByRole("button", { name: BTN })).toHaveCount(0);
    await expect(page.locator("#term")).toHaveCount(0);
  });
}

test("Training von Oktober nach November: Daten bleiben, Zählungen wandern mit", async ({ page }) => {
  await seed(page, { patch: OKT + "d.m[1].res = [null, null];" });
  await openEditor(page);
  const vorher = (await db(page)).m[1].tr[1];
  const before = await page.evaluate(() => ({ an: [an(S.m[1], "Andreas Scherrer"), an(S.m[2], "Andreas Scherrer")], pct: [pct(S.m[1], 0), pct(S.m[2], 0), pct(S.m[2], 1)] }));
  expect(before).toEqual({ an: [7, 1], pct: [56, 88, 100] });
  // Trainings und Match Day haben eine Monatsauswahl
  await expect(block(page, 1).locator(".tmr")).toHaveCount(3);
  await expect(block(page, 1).locator("[data-tmm]")).toHaveCount(3);
  await expect(block(page, 1).locator(".tmr").last()).toContainText("Match Day");
  await block(page, 1).locator('[data-tmm="1,1"]').selectOption("2");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(["2026-10-07", "2026-10-21", "2026-10-28", "2026-11-04"]);
  const d = await db(page);
  expect(dates(d, 1)).toEqual(["2026-09-30", "2026-10-14"]);
  expect(d.m[2].tr[0]).toEqual(vorher); // Anwesenheit, Abmeldung, Status, Leitung, Gast, Restaurant, Beginn
  // kein Resultat → keine Rückfrage (ein Dialog liesse den Test scheitern, siehe fixtures.js)
  await expect(block(page, 2).locator(".tmr").first()).toContainText("07.10.2026");
  await expect(block(page, 2).locator(".tmr").last()).toContainText("Match Day");
  await expect(block(page, 2).locator('[data-tmm="2,0"]')).toHaveValue("2");
  const after = await page.evaluate(() => ({ an: [an(S.m[1], "Andreas Scherrer"), an(S.m[2], "Andreas Scherrer")], pct: [pct(S.m[1], 0), pct(S.m[2], 0), pct(S.m[2], 1)] }));
  expect(after).toEqual({ an: [6, 2], pct: [63, 50, 56] });
  // Monatsübersicht: November zählt das Training, Oktober nicht mehr
  await page.click("nav [data-tab=train]");
  await monat(page).locator("[data-tmon='2']").click();
  await expect(monat(page)).toContainText("4 Trainings, davon 2 vorbei");
  expect((await cells(page, "Andreas Scherrer"))[1]).toBe("2");
  expect((await cells(page, "Silvan Frey"))[1]).toBe("2");
  expect((await cells(page, "Beat Rentsch")).slice(1, 3)).toEqual(["1", "1"]);
  await monat(page).locator("[data-tmon='1']").click();
  await expect(monat(page)).toContainText("2 Trainings, davon 2 vorbei");
  expect((await cells(page, "Andreas Scherrer"))[1]).toBe("6");
  // Übersicht pro Training: Novemberblock enthält das Training mit seiner Anwesenheit
  await overview(page).locator("[data-tsm='2']").click();
  await expect(overview(page).locator(".tch")).toContainText("07.10.");
  await overview(page).locator(".tch [data-tgo='2,0']").click();
  await expect(overview(page)).toContainText("Mi, 07.10.2026 · Beginn 19:00");
  await expect(overview(page).locator(".blk")).toContainText("November-Block: Trainings vom 07.10. bis zum Match Day am 04.11.");
});

// Dialoge mitschreiben und beantworten (Bestätigen nur bei confirm und answer); spätere Aufrufe übersteuern frühere
function dialogs(page, answer = () => true) {
  const L = [];
  erwarteDialog(page, { antwort: (m, t) => { L.push(t + ": " + m); return t == "confirm" && answer(m) } });
  return L;
}
const md = (d, i) => d.m[i].tr[d.m[i].tr.length - 1].d;

test("Match Day ist immer der späteste Termin: späteres Training zuteilen macht es zum Match Day (Rückfrage)", async ({ page }) => {
  await seed(page, { patch: `d.m[3].tr[0].ab = ["Andreas Scherrer"]; d.m[3].tr[0].p = [];` });
  await openEditor(page);
  // Abbrechen: alles bleibt
  let L = dialogs(page, () => false);
  const vorher = await db(page);
  await block(page, 3).locator('[data-tmm="3,0"]').selectOption("2");
  await expect.poll(() => L.length).toBe(1);
  expect(L[0]).toContain("confirm: Der Match Day ist immer der späteste Termin eines Monats");
  expect(L[0]).toContain("November: Match Day neu am Mi, 11.11.2026 (bisher Mi, 04.11.2026)");
  await ruhig(page);
  expect(await db(page)).toEqual(vorher);
  await expect(block(page, 3).locator('[data-tmm="3,0"]')).toHaveValue("3");
  // Bestätigen: 11.11. gehört zum November und ist dort der Match Day, der 04.11. ein normales Training
  L = dialogs(page, () => true);
  await block(page, 3).locator('[data-tmm="3,0"]').selectOption("2");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(["2026-10-21", "2026-10-28", "2026-11-04", "2026-11-11"]);
  expect(dates(await db(page), 3)).toEqual(["2026-11-18", "2026-11-25", "2026-12-02"]);
  expect((await db(page)).m[2].tr[3].ab).toEqual(["Andreas Scherrer"]);
  await expect(block(page, 2).locator(".tmr").last()).toContainText("Match Day");
  await expect(block(page, 2).locator(".tmr").last()).toContainText("11.11.2026");
  await expect(block(page, 2).locator('[data-tmm="2,2"]')).toHaveValue("2"); // 04.11. jetzt ein Training mit Monatsauswahl
  // Datum im Editor ändern ohne Wechsel des Match Days: keine Rückfrage, bleibt im November
  L = dialogs(page, () => true);
  await put(block(page, 2).locator('[data-tmd="2,1"]'), "2026-11-05");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(["2026-10-21", "2026-11-04", "2026-11-05", "2026-11-11"]);
  expect(L).toEqual([]);
  // Meine Trainings: Abmeldung bleibt
  await page.click("nav [data-tab=train]");
  const mine = page.locator(".card", { has: page.locator("h3", { hasText: "Meine Trainings" }) });
  await expect(mine.locator(".row", { hasText: "11.11.2026" })).toContainText("abgemeldet");
});

test("Training-Tab: Match Day vor ein Training verschieben – Rückfrage, Abbrechen lässt alles unverändert", async ({ page }) => {
  await seed(page, { patch: "d.m[3].res = [2, 1];" });
  await login(page, ADMIN);
  await page.click("nav [data-tab=train]");
  await overview(page).locator("[data-tsm='3']").click();
  await overview(page).locator(".tch [data-tgo='3,3']").click();
  await expect(overview(page).locator("[data-tdt]")).toHaveValue("2026-12-02");
  let L = dialogs(page, () => false);
  const vorher = await db(page);
  await put(overview(page).locator("[data-tdt]"), "2026-11-20");
  await expect.poll(() => L.length).toBe(1);
  expect(L[0]).toContain("Dezember: Match Day neu am Mi, 25.11.2026 (bisher Mi, 02.12.2026) – Resultat schon eingetragen");
  await ruhig(page);
  expect(await db(page)).toEqual(vorher);
  L = dialogs(page, () => true);
  await page.evaluate(() => { TSEL = "3,3"; render() });
  await put(overview(page).locator("[data-tdt]"), "2026-11-20");
  await expect.poll(async () => dates(await db(page), 3)).toEqual(["2026-11-11", "2026-11-18", "2026-11-20", "2026-11-25"]);
  expect(md(await db(page), 3)).toBe("2026-11-25");
});

test("Winter Event wird nie Match Day", async ({ page }) => {
  // Januar-Block nur mit Winter Event (09.12.) und Match Day (06.01.)
  await seed(page, { patch: `d.m[4].tr = [{ d: "2026-12-09", p: [] }, { d: "2027-01-06", p: [] }];` });
  await openEditor(page);
  const L = dialogs(page, () => true);
  const vorher = await db(page);
  await put(block(page, 4).locator('[data-tmd="4,1"]'), "2026-12-08");
  await expect.poll(() => L.length).toBe(1);
  expect(L[0]).toContain("alert: Der Winter Event kann nicht Match Day sein");
  await ruhig(page);
  expect(await db(page)).toEqual(vorher);
  await expect(block(page, 4).locator('[data-tmd="4,1"]')).toHaveValue("2027-01-06");
});


test("Match Day: Datum und Beginn änderbar; Winter Event fest", async ({ page }) => {
  await seed(page);
  await openEditor(page);
  const md = block(page, 2).locator(".tmr").last();
  await expect(md).toContainText("Match Day");
  await put(md.locator("[data-tmt]"), "19:30");
  await expect.poll(async () => (await db(page)).m[2].tr[2].t).toBe("19:30");
  await put(block(page, 2).locator('[data-tmd="2,2"]'), "2026-11-05");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(["2026-10-21", "2026-10-28", "2026-11-05"]);
  await expect(page.locator("#term .tmr.tmd")).toHaveCount(6); // Sep/Okt haben in den Testdaten keine Trainings
  // Winter Event (09.12., im Januar-Block): Datum und Monat fest, Beginn änderbar
  const we = block(page, 4).locator(".tmr").first();
  await expect(we).toContainText("Winter Event");
  await expect(we.locator("[data-tmd]")).toBeDisabled();
  await expect(we.locator("[data-tmm]")).toHaveCount(0);
  await expect(we.locator("[data-tmt]")).toBeEnabled();
  await expect(page.locator("#term")).toContainText("Sommer Event");
});

// Match Day wie ein Training in einen anderen Monat verschieben: im alten Monat wird der späteste verbliebene Termin Match Day
test("Match Day in den nächsten Monat verschieben: dort neuer Match Day, im alten Monat das letzte verbliebene Training", async ({ page }) => {
  await seed(page);
  await openEditor(page);
  const vorher = await db(page);
  const nov = dates(vorher, 2), dez = dates(vorher, 3), mdNov = vorher.m[2].tr[nov.length - 1];
  const L = erwarteDialog(page, { typ: "confirm" });
  await block(page, 2).locator(`[data-tmm="2,${nov.length - 1}"]`).selectOption("3");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(nov.slice(0, -1));
  const nach = await db(page);
  // November: das letzte verbliebene Training ist jetzt Match Day
  expect(nach.m[2].tr[nach.m[2].tr.length - 1].d).toBe(nov[nov.length - 2]);
  // Dezember: der verschobene Termin ist nach Datum eingeordnet (vor den Dezember-Terminen), mit seinen Daten
  expect(dates(nach, 3)).toEqual([...dez, mdNov.d].sort());
  expect(nach.m[3].tr.find((x) => x.d == mdNov.d)).toEqual(mdNov);
  expect(L.join(" | ")).toContain("November: Match Day neu am");
  await expect(block(page, 2).locator(".tmr").last()).toContainText("Match Day");
});

test("Match Day in einen leeren Monat: wird dort Match Day", async ({ page }) => {
  await seed(page);
  await openEditor(page);
  const nov = dates(await db(page), 2);
  erwarteDialog(page, { typ: "confirm", text: "Im Oktober ist schon ein Resultat eingetragen", mal: 1 });
  erwarteDialog(page, { typ: "confirm", text: "Der Match Day ist immer der späteste Termin eines Monats", mal: 1 });
  await block(page, 2).locator(`[data-tmm="2,${nov.length - 1}"]`).selectOption("1");
  await expect.poll(async () => dates(await db(page), 1)).toEqual([nov[nov.length - 1]]);
  await expect(block(page, 1).locator(".tmr").last()).toContainText("Match Day");
});

test("Monat mit Resultat: Rückfrage, Abbrechen lässt alles unverändert", async ({ page }) => {
  await seed(page, { patch: OKT }); // Oktober hat in den Testdaten schon ein Resultat (9 : 5)
  await openEditor(page);
  await expect(block(page, 1)).toContainText("Resultat eingetragen");
  const vorher = await db(page);
  const frage = naechsterDialog(page, { typ: "confirm", antwort: "dismiss" });
  await block(page, 1).locator('[data-tmm="1,1"]').selectOption("2");
  const msg = await frage;
  expect(msg).toContain("Im Oktober ist schon ein Resultat eingetragen");
  expect(msg).toContain("von Oktober nach November verschieben?");
  await expect(block(page, 1).locator('[data-tmm="1,1"]')).toHaveValue("1");
  await ruhig(page); // kein Speichern geplant oder unterwegs
  expect(await db(page)).toEqual(vorher);
  expect(await page.evaluate(() => S.m[1].tr.map((x) => x.d))).toEqual(["2026-09-30", "2026-10-07", "2026-10-14"]);
  // Bestätigen verschiebt
  erwarteDialog(page, { typ: "confirm", text: "Im Oktober ist schon ein Resultat eingetragen", mal: 1 });
  await block(page, 1).locator('[data-tmm="1,1"]').selectOption("2");
  await expect.poll(async () => dates(await db(page), 2)).toEqual(["2026-10-07", "2026-10-21", "2026-10-28", "2026-11-04"]);
});

test("Zusammenführen mit einer gleichzeitigen Änderung: Trainings rein nach Datum, der späteste Termin ist der Match Day", async ({ page }) => {
  await page.goto("/");
  const r = await page.evaluate(() => {
    const md = () => ({ d: "2026-11-04", p: [] });
    const base = [{ d: "2026-10-21", p: [] }, md()];
    const server = [{ d: "2026-10-21", p: [] }, md(), { d: "2026-11-11", p: ["Andreas Scherrer"] }]; // Spielleitung hat den 11.11. dem November zugeteilt (neuer Match Day)
    const mine = [{ d: "2026-10-21", p: ["Silvan Frey"] }, md()]; // gleichzeitig bestätigt jemand die Anwesenheit
    return merge3(base, mine, server).map((x) => x.d + ":" + x.p.join());
  });
  expect(r).toEqual(["2026-10-21:Silvan Frey", "2026-11-04:", "2026-11-11:Andreas Scherrer"]);
});

test("Alt-Daten mit einem Training nach dem Match Day werden beim Laden nicht still umsortiert", async ({ page }) => {
  await seed(page, { patch: `d.m[2].tr = [{ d: "2026-10-21", p: [] }, { d: "2026-11-11", p: [] }, { d: "2026-11-04", p: [] }]; d.m[3].tr.shift();` });
  await openEditor(page);
  expect(await page.evaluate(() => S.m[2].tr.map((x) => x.d))).toEqual(["2026-10-21", "2026-11-11", "2026-11-04"]);
  await expect(block(page, 2)).toContainText("Training nach dem Match Day");
  await expect(block(page, 2).locator(".tmr").last()).toContainText("04.11.2026");
});

// Match Days lassen sich nicht tauschen (Funktion entfernt): ein verschobener Spieltag bekommt einfach ein späteres Datum
test("kein Match-Day-Tausch im Editor", async ({ page }) => {
  await seed(page);
  await openEditor(page);
  await expect(page.locator("#term [data-tsw]")).toHaveCount(0);
  await expect(page.locator("#term")).not.toContainText("tauschen");
  expect(await page.evaluate(() => typeof swapMD)).toBe("undefined");
});
