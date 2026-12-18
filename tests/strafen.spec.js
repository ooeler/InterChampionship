// Strafen erfassen und anzeigen – seit #203 im eigenen Reiter „Kasse“ (Strafenkasse), nicht mehr unter „Übersicht pro Training“.
// Bezahlt markieren und Kassenbuch: tests/strafenkasse.spec.js
const { test, expect, login, erwarteDialog } = require("./fixtures");

const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const card = (page, t) => page.locator(".card", { has: page.locator("h3", { hasText: t }) });
const overview = (page) => card(page, "Übersicht pro Training");
const erfassen = (page) => card(page, /^Strafe erfassen$/);
const liste = (page) => card(page, /^Strafenliste$/);
const board = (page) => card(page, /^Strafen$/);
const pens = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_pen") || "[]"));
const kasse = (page) => page.click("nav [data-tab=kasse]");

// Strafen vorab in die Test-Datenbank legen
async function seed(page, list = []) {
  await page.goto("/");
  await page.evaluate((list) => localStorage.setItem("__mock_pen", JSON.stringify(list.map((p, i) => ({ id: i + 1, paid: false, ...p })))), list);
}

async function addPenalty(page, player, reason, amount, d) {
  const f = erfassen(page).locator("form#pen");
  if (d) await f.locator("select[name=d]").selectOption(d);
  await f.locator("select[name=p]").selectOption(player);
  await f.locator("input[name=g]").fill(reason);
  if (amount != null) await f.locator("input[name=b]").fill(String(amount));
  await f.locator("button.add").click();
}

test.describe("Strafen", () => {
  test("Captain erfasst eine Strafe im Reiter Kasse für das gewählte Training", async ({ page }) => {
    await seed(page);
    await login(page);
    await kasse(page);
    // vorgewählt: das letzte Training bis heute (27.10.2026)
    const d0 = await erfassen(page).locator("select[name=d]").inputValue();
    expect(d0).toBe(await page.evaluate(() => allTr().filter((r) => !r.xe && r.x.d <= "2026-10-27").pop().x.d));
    await page.evaluate(() => { TD = "2026-11-30"; render() }); // ein paar Trainings später, damit es mehrere zur Auswahl gibt
    // Auswahl: vergangene Trainings, neuestes zuerst
    const opts = await erfassen(page).locator("select[name=d] option").evaluateAll((o) => o.map((x) => x.value));
    expect(opts.length).toBeGreaterThan(1);
    expect(opts.every((d) => d <= "2026-11-30")).toBe(true);
    expect(opts).not.toContain(await page.evaluate(() => allTr().filter((r) => r.x.d > "2026-11-30")[0].x.d));
    expect([...opts].sort().reverse()).toEqual(opts);
    await addPenalty(page, "Silvan Frey", "zu spät", 5);
    await expect(liste(page).locator(".pnr")).toHaveCount(1);
    await expect(liste(page).locator(".pnr")).toContainText("Silvan Frey");
    await expect(liste(page).locator(".pnr")).toContainText("zu spät");
    await expect(liste(page).locator(".pnr")).toContainText("CHF 5.00");
    expect(await pens(page)).toEqual([expect.objectContaining({ d: d0, player: "Silvan Frey", reason: "zu spät", amount: 5, paid: false })]);
    // anderes Training wählen
    await addPenalty(page, "Tobias Keller", "Handy", 10, opts[0]);
    await expect.poll(async () => (await pens(page)).map((p) => [p.d, p.player])).toEqual([[d0, "Silvan Frey"], [opts[0], "Tobias Keller"]]);
    await expect(liste(page).locator(".pnr").first()).toContainText(opts[0].split("-").reverse().join(".")); // neueste zuerst
    // erscheint in der Übersicht pro Spieler
    await expect(board(page)).toContainText("Total CHF 15.00 · offen CHF 15.00");
  });

  test("Unter „Übersicht pro Training“ stehen die Strafen nur zur Anzeige, erfasst und bearbeitet wird in der Kasse", async ({ page }) => {
    await seed(page, [{ d: "2026-10-28", player: "Silvan Frey", reason: "zu spät", amount: 5 }]);
    await login(page);
    await page.click("nav [data-tab=train]");
    await expect(overview(page)).toBeVisible();
    await expect(overview(page).locator(".pnr, form#pen, [data-pnpay], [data-pndel]")).toHaveCount(0);
    await expect(overview(page).locator("#tpen .tpn")).toHaveText(["Silvan Frey zu spätCHF 5.00offen"]);
    await expect(overview(page).locator("#tpen")).toContainText("Erfassen und bearbeiten im Reiter 💰 Kasse.");
    await expect(board(page)).toHaveCount(0); // Übersicht pro Spieler ist ebenfalls in der Kasse
  });

  test("Vorschläge für den Grund, Betrag wird übernommen", async ({ page }) => {
    await seed(page, [{ d: "2026-10-07", player: "Tobias Keller", reason: "Handy", amount: 10 }, { d: "2026-10-14", player: "Tobias Keller", reason: "zu spät", amount: 5 }, { d: "2026-10-21", player: "Silvan Frey", reason: "zu spät", amount: 5 }]);
    await login(page);
    await kasse(page);
    expect(await page.locator("#pgr option").evaluateAll((o) => o.map((x) => x.value))).toEqual(["zu spät", "Handy"]);
    await erfassen(page).locator("input[name=g]").fill("Handy");
    await expect(erfassen(page).locator("input[name=b]")).toHaveValue("10");
    await erfassen(page).locator("select[name=p]").selectOption("Silvan Frey");
    await erfassen(page).locator("button.add", { hasText: "+ Strafe" }).click();
    await expect.poll(async () => (await pens(page)).length).toBe(4);
    expect((await pens(page))[3]).toMatchObject({ player: "Silvan Frey", reason: "Handy", amount: 10 });
  });

  test("Captain löscht offene Strafen, markiert aber nicht als bezahlt und löscht keine bezahlten", async ({ page }) => {
    await seed(page, [{ d: "2026-10-21", player: "Silvan Frey", reason: "zu spät", amount: 5 }, { d: "2026-10-14", player: "Tobias Keller", reason: "Handy", amount: 10, paid: true, paid_on: "2026-10-20" }]);
    await login(page);
    await kasse(page);
    await liste(page).locator("[data-pfl=a]").click();
    await expect(liste(page).locator(".pnr")).toHaveCount(2);
    await expect(liste(page).locator("[data-pnpay]")).toHaveCount(0);
    await expect(liste(page).locator(".pnr", { hasText: "Tobias Keller" })).toContainText("✓ bezahlt 20.10.");
    await expect(liste(page).locator(".pnr", { hasText: "Tobias Keller" }).locator("[data-pndel]")).toHaveCount(0);
    erwarteDialog(page, { typ: "confirm", text: "Strafe löschen?", mal: 1 });
    await liste(page).locator(".pnr", { hasText: "Silvan Frey" }).locator("[data-pndel]").click();
    await expect(liste(page).locator(".pnr")).toHaveCount(1);
    expect((await pens(page)).map((p) => p.player)).toEqual(["Tobias Keller"]);
    // auch direkt an der App vorbei (RLS): bezahlt markieren ändert nichts, bezahlte Strafe bleibt
    await page.evaluate(async () => { await sb.from("penalties").update({ paid: false }).eq("id", 2); await sb.from("penalties").delete().eq("id", 2) });
    expect(await pens(page)).toEqual([expect.objectContaining({ id: 2, paid: true, paid_on: "2026-10-20" })]);
    // neue Strafen erfasst ein Captain immer offen
    await page.evaluate(() => sb.from("penalties").insert({ d: "2026-10-21", player: "Silvan Frey", reason: "x", amount: 1, paid: true }));
    expect((await pens(page))[1]).toMatchObject({ reason: "x", paid: false, paid_on: null });
  });

  test("Spieler ohne Rolle sehen Strafen, können aber keine eintragen", async ({ page }) => {
    await seed(page, [{ d: "2026-10-21", player: "Silvan Frey", reason: "zu spät", amount: 5 }, { d: "2026-10-14", player: "Tobias Keller", reason: "Handy", amount: 10, paid: true, paid_on: "2026-10-20" }]);
    await page.evaluate(() => localStorage.setItem("__mock_player", "Silvan Frey"));
    await login(page, SPIELER);
    await kasse(page);
    await expect(liste(page).locator(".pnr")).toContainText("zu spät");
    await expect(liste(page).locator(".pnr")).toContainText("offen");
    await liste(page).locator("[data-pfl=b]").click();
    await expect(liste(page).locator(".pnr")).toContainText("✓ bezahlt 20.10.");
    await expect(erfassen(page)).toHaveCount(0);
    await expect(page.locator("form#pen, [data-pnpay], [data-pndel]")).toHaveCount(0);
    // eigene offene Strafen hervorgehoben
    await expect(page.locator("#kasse")).toContainText("Davon offen bei dirCHF 5.00");
    await expect(board(page)).toContainText("du: CHF 5.00 offen");
    await expect(board(page).locator(".row.lme")).toContainText("Silvan Frey");
    // auch direkt an der Datenbank vorbei geht nichts (RLS)
    const r = await page.evaluate(() => sb.from("penalties").insert({ d: "2026-10-28", player: "Tobias Keller", reason: "x", amount: 1 }));
    expect(r.error.message).toContain("row-level security");
  });

  test("Strafenchef darf eintragen", async ({ page }) => {
    await seed(page);
    await page.evaluate(() => localStorage.setItem("__mock_strafen", "1"));
    await login(page, SPIELER);
    await kasse(page);
    await addPenalty(page, "Tobias Keller", "Material vergessen", 3);
    await expect(liste(page).locator(".pnr")).toContainText("Tobias Keller");
  });

  test("Spielleitung vergibt die Zusatzrolle Strafenchef", async ({ page }) => {
    await seed(page);
    await login(page, ADMIN);
    await page.click("nav [data-tab=team]");
    await page.click("h3[data-acc=us]"); // standardmässig zugeklappt
    const box = page.locator("input[data-mstraf='u-spieler@flyingpenguins.test']");
    await expect(box).not.toBeChecked();
    await box.check();
    const log = await page.evaluate(() => JSON.parse(localStorage.getItem("__mock_log")).filter((l) => l.fn == "set_strafen"));
    expect(log[0].args).toEqual({ uid: "u-spieler@flyingpenguins.test", on_strafen: true });
  });

  test("Übersicht pro Spieler: Top 5, nach offenem Betrag sortiert", async ({ page }) => {
    const names = ["Silvan Frey", "Tobias Keller", "Andi Scherrer", "Marco Huber", "Luca Meier", "Nico Brunner"];
    await seed(page, names.map((n, i) => ({ d: "2026-10-21", player: n, reason: "zu spät", amount: i + 1 })));
    await login(page);
    await kasse(page);
    await expect(board(page).locator(".row")).toHaveCount(5);
    await expect(board(page).locator(".row").first()).toContainText("Nico Brunner");
    await board(page).locator("[data-more]").click();
    await expect(board(page).locator(".row")).toHaveCount(6);
  });

  test("Ohne Login: keine Strafen und kein Reiter Kasse", async ({ page }) => {
    await seed(page, [{ d: "2026-10-28", player: "Silvan Frey", reason: "zu spät", amount: 5 }]);
    await page.reload();
    await expect(page.locator("body")).not.toContainText("zu spät");
    await expect(page.locator("nav [data-tab=kasse]")).toHaveCount(0);
    await page.evaluate(() => { tab = "kasse"; render() });
    await expect(page.locator("#kasse")).toHaveCount(0);
    await expect(board(page)).toHaveCount(0);
  });
});
