// Strafenkasse (#203): Strafen als bezahlt markieren (mit Datum), einfaches Kassenbuch (Ein-/Auszahlungen) und Kassenstand.
// Kasse führen dürfen nur Strafenchef und Spielleitung; Spieler und Captains sehen kein Kassenbuch und buchen nichts.
// Den Kassenstand (nur Summen, Funktion cash_balance) sehen alle Mitglieder; die Strafen eines Trainings zeigt auch der Reiter Training.
const fs = require("fs");
const path = require("path");
const { test, expect, login, kasseOffen, erwarteDialog, naechsterDialog, ruhig } = require("./fixtures");

const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const card = (page, t) => page.locator(".card", { has: page.locator("h3", { hasText: t }) });
const liste = (page) => card(page, /^Strafenliste$/);
const buch = (page) => page.locator("#kbuch");
const summe = (page, k) => page.locator(`#kasse [data-ksum=${k}]`);
const pens = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_pen") || "[]"));
const kassenbuch = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_cash") || "[]"));

// Strafen und Buchungen vorab in die Test-Datenbank legen; strafenchef: angemeldete Person hat die Zusatzrolle
async function seed(page, { pen = [], cash = [], strafenchef = false, player } = {}) {
  await page.goto("/");
  await page.evaluate(({ pen, cash, strafenchef, player }) => {
    localStorage.setItem("__mock_pen", JSON.stringify(pen.map((p, i) => ({ id: i + 1, paid: false, paid_on: null, ...p }))));
    localStorage.setItem("__mock_cash", JSON.stringify(cash.map((c, i) => ({ id: i + 1, created_at: "2026-10-20T18:00:00.000Z", by_name: "Beat Rentsch", ...c }))));
    if (strafenchef) localStorage.setItem("__mock_strafen", "1");
    if (player) localStorage.setItem("__mock_player", player);
  }, { pen, cash, strafenchef, player });
}

async function buchen(page, art, betrag, bemerkung) {
  const f = buch(page).locator("form#cashf");
  await f.locator("select[name=k]").selectOption(art);
  await f.locator("input[name=a]").fill(String(betrag));
  await f.locator("input[name=n]").fill(bemerkung);
  await f.locator("button.add").click();
}

const STRAFEN = [
  { d: "2026-10-21", player: "Silvan Frey", reason: "zu spät", amount: 5 },
  { d: "2026-10-21", player: "Tobias Keller", reason: "Handy", amount: 10.5 },
  { d: "2026-10-14", player: "Silvan Frey", reason: "Shutout", amount: 0, item: "Kiste Bier" },
];

test.describe("Strafenkasse", () => {
  test("Strafenchef markiert eine Strafe als bezahlt (mit Datum) und wieder als offen", async ({ page }) => {
    await seed(page, { pen: STRAFEN, strafenchef: true });
    await login(page, SPIELER);
    await page.click("nav [data-tab=kasse]");
    await expect(summe(page, "o")).toHaveText("CHF 15.50");
    await expect(summe(page, "b")).toHaveText("CHF 0.00");
    await expect(page.locator("#kasse")).toContainText("Offene Sachstrafen1× Kiste Bier");
    await expect(liste(page).locator("[data-pfl=o]")).toHaveText("Offen (3)");

    // bezahlt: Datum = heute (27.10.2026), verschwindet aus „Offen“
    await liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]").click();
    await expect.poll(async () => (await pens(page)).find((p) => p.id == 2)).toMatchObject({ paid: true, paid_on: "2026-10-27" });
    await expect(liste(page).locator(".pnr")).toHaveCount(2);
    await expect(summe(page, "o")).toHaveText("CHF 5.00");
    await expect(summe(page, "b")).toHaveText("CHF 10.50");
    await expect(summe(page, "k")).toHaveText("CHF 10.50"); // Kassenstand ohne eigene Buchung
    expect(await kassenbuch(page)).toEqual([]); // „bezahlt“ bucht nichts ins Kassenbuch
    await liste(page).locator("[data-pfl=b]").click();
    await expect(liste(page).locator(".pnr")).toHaveCount(1);
    await expect(liste(page).locator(".pnr [data-pnpay]")).toHaveText("✓ bezahlt 27.10.");

    // Sachstrafe als erledigt markieren ändert die CHF-Summen nicht
    await liste(page).locator("[data-pfl=a]").click();
    await liste(page).locator(".pnr", { hasText: "Kiste Bier" }).locator("[data-pnpay]").click();
    await expect(page.locator("#kasse")).not.toContainText("Offene Sachstrafen");
    await expect(summe(page, "b")).toHaveText("CHF 10.50");

    // rückgängig nur mit Rückfrage; Abbrechen ändert nichts
    erwarteDialog(page, { typ: "confirm", text: "Strafe von Tobias Keller (Handy, CHF 10.50) wieder als offen markieren?", antwort: "dismiss", mal: 1 });
    await liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]").click();
    await expect(liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]")).toHaveText("✓ bezahlt 27.10.");
    expect((await pens(page)).find((p) => p.id == 2).paid).toBe(true);
    erwarteDialog(page, { typ: "confirm", text: "wieder als offen markieren?", mal: 1 });
    await liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]").click();
    await expect.poll(async () => (await pens(page)).find((p) => p.id == 2)).toMatchObject({ paid: false, paid_on: null });
    await expect(liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]")).toHaveText("offen");
    await expect(summe(page, "o")).toHaveText("CHF 15.50");
    await expect(summe(page, "k")).toHaveText("CHF 0.00");
  });

  test("Kassenbuch: Einzahlung und Auszahlung, Kassenstand = bezahlte Strafen + Einzahlungen − Auszahlungen", async ({ page }) => {
    await seed(page, { pen: [{ ...STRAFEN[0], paid: true, paid_on: "2026-10-22" }, STRAFEN[1]], strafenchef: true, player: "Beat Rentsch" });
    await login(page, SPIELER);
    await page.click("nav [data-tab=kasse]");
    await expect(buch(page)).toContainText("Noch keine Buchungen.");
    await expect(summe(page, "k")).toHaveText("CHF 5.00");

    await buchen(page, "Einzahlung", "100", "Anfangsbestand Bargeld");
    await expect(buch(page).locator(".kbr")).toHaveCount(1);
    await buchen(page, "Auszahlung", "42,35", "Winterevent: Getränke");
    await expect(buch(page).locator(".kbr")).toHaveCount(2);
    // neueste zuerst, mit Art, Datum und „erfasst von“ (setzt der Server)
    await expect(buch(page).locator(".kbr").first()).toContainText("Winterevent: Getränke");
    await expect(buch(page).locator(".kbr").first()).toContainText("Auszahlung · 27.10.2026 · Beat Rentsch");
    await expect(buch(page).locator(".kbr").first().locator("b")).toHaveText("− CHF 42.35");
    await expect(buch(page).locator(".kbr").nth(1).locator("b")).toHaveText("+ CHF 100.00");
    await expect(summe(page, "e")).toHaveText("+ CHF 100.00");
    await expect(summe(page, "a")).toHaveText("− CHF 42.35");
    await expect(summe(page, "k")).toHaveText("CHF 62.65"); // 5 + 100 − 42.35
    expect((await kassenbuch(page)).map((c) => [c.kind, c.amount, c.note, c.created_by])).toEqual([
      ["ein", 100, "Anfangsbestand Bargeld", "u-spieler@flyingpenguins.test"],
      ["aus", 42.35, "Winterevent: Getränke", "u-spieler@flyingpenguins.test"],
    ]);
    // Formular ist danach leer, die Art bleibt
    await expect(buch(page).locator("input[name=a]")).toHaveValue("");
    await expect(buch(page).locator("input[name=n]")).toHaveValue("");
    await expect(buch(page).locator("select[name=k]")).toHaveValue("aus");

    // Korrigieren = löschen (mit Rückfrage) und neu buchen
    erwarteDialog(page, { typ: "confirm", text: "Auszahlung „Winterevent: Getränke“ (CHF 42.35) löschen?", mal: 1 });
    await buch(page).locator(".kbr", { hasText: "Winterevent" }).locator("[data-cashdel]").click();
    await expect(buch(page).locator(".kbr")).toHaveCount(1);
    await expect(summe(page, "k")).toHaveText("CHF 105.00");
    await buchen(page, "Auszahlung", "43.35", "Winterevent: Getränke");
    await expect(summe(page, "k")).toHaveText("CHF 61.65");
    // Auszahlungen über den Bestand hinaus: Kassenstand negativ und rot
    await buchen(page, "Auszahlung", "100", "Hallenmiete");
    await expect(summe(page, "k")).toHaveText("CHF -38.35");
    await expect(summe(page, "k")).toHaveClass(/fl/);
  });

  test("Kassenbuch prüft Betrag und Bemerkung, in der App und auf dem Server", async ({ page }) => {
    await seed(page, { strafenchef: true });
    await login(page, SPIELER);
    await page.click("nav [data-tab=kasse]");
    const betrag = "Bitte einen Betrag zwischen CHF 0.01 und CHF 10000.00 mit höchstens zwei Nachkommastellen angeben.";
    for (const b of ["", "0", "-5", "abc", "1.234", "10000.01", "123456"]) {
      const m = naechsterDialog(page, { typ: "alert" });
      await buchen(page, "Einzahlung", b, "Test");
      expect(await m, b).toBe(betrag);
    }
    const m = naechsterDialog(page, { typ: "alert" });
    await buchen(page, "Einzahlung", "10", "   ");
    expect(await m).toBe("Bitte eine Bemerkung angeben.");
    await expect(buch(page).locator("input[name=n]")).toHaveAttribute("maxlength", "200");
    expect(await kassenbuch(page)).toEqual([]);
    // Grenzwerte sind erlaubt
    await buchen(page, "Einzahlung", "10000", "Maximum");
    await buchen(page, "Einzahlung", "0.01", "Minimum");
    await expect(buch(page).locator(".kbr")).toHaveCount(2);
    // an der App vorbei: die Datenbank-Regeln lehnen ab
    const r = await page.evaluate(async () => {
      const t = async (row) => ((await sb.from("cash_entries").insert(row)).error || {}).message || "ok";
      return [
        await t({ kind: "ein", amount: 0, note: "x" }), await t({ kind: "ein", amount: 1.234, note: "x" }), await t({ kind: "ein", amount: 10000.5, note: "x" }),
        await t({ kind: "plus", amount: 1, note: "x" }), await t({ kind: "aus", amount: 1, note: " " }), await t({ kind: "aus", amount: 1, note: "x".repeat(201) }),
      ];
    });
    expect(r).toEqual(["betrag", "betrag", "betrag", "art", "bemerkung", "bemerkung"].map((k) => `new row for relation "cash_entries" violates check constraint "cash_entries_${k}"`));
    expect(await kassenbuch(page)).toHaveLength(2);
  });

  test("Strafenchef löscht auch bezahlte Strafen – mit Hinweis auf den Kassenstand", async ({ page }) => {
    await seed(page, { pen: [{ ...STRAFEN[1], paid: true, paid_on: "2026-10-22" }], strafenchef: true });
    await login(page, SPIELER);
    await page.click("nav [data-tab=kasse]");
    await liste(page).locator("[data-pfl=b]").click();
    erwarteDialog(page, { typ: "confirm", text: "Strafe löschen?\n\nSie ist als bezahlt markiert: Der Kassenstand sinkt um CHF 10.50.", mal: 1 });
    await liste(page).locator("[data-pndel]").click();
    await expect.poll(() => pens(page)).toEqual([]);
    await expect(summe(page, "k")).toHaveText("CHF 0.00");
  });

  test("Spielleitung führt die Kasse, in der Spieleransicht nicht", async ({ page }) => {
    await seed(page, { pen: [STRAFEN[0]], cash: [{ kind: "ein", amount: 50, note: "Spende" }] });
    await login(page, ADMIN);
    await kasseOffen(page);
    await expect(summe(page, "k")).toHaveText("CHF 50.00");
    await expect(buch(page)).toContainText("Spende");
    await expect(buch(page)).toContainText("Einzahlung · 20.10.2026 · Beat Rentsch");
    await liste(page).locator("[data-pnpay]").click();
    await expect(summe(page, "k")).toHaveText("CHF 55.00");
    await expect(card(page, /^Strafenkatalog$/).locator("form#catf")).toBeVisible();
    // Spieleransicht: wie ein Spieler ohne Zusatzrolle – Kassenstand vom Server, aber kein Kassenbuch
    await page.locator("[data-view=player]").click();
    await expect(buch(page)).toHaveCount(0);
    await expect(summe(page, "k")).toHaveText("CHF 55.00");
    await expect(summe(page, "e")).toHaveText("+ CHF 50.00");
    await expect(page.locator("body")).not.toContainText("Spende");
    await expect(page.locator("[data-pnpay], [data-pndel], form#pen")).toHaveCount(0);
  });
});

test.describe("Strafenkasse: Rechte", () => {
  for (const [wer, user] of [["Spieler", SPIELER], ["Captain", undefined]]) {
    test(`${wer} sieht den Kassenstand, aber kein Kassenbuch und keine Buchungen, und kann nichts buchen`, async ({ page }) => {
      await seed(page, { pen: [{ ...STRAFEN[0], paid: true, paid_on: "2026-10-22" }, STRAFEN[1], { ...STRAFEN[2], paid: true }],
        cash: [{ kind: "ein", amount: 50, note: "Spende" }, { kind: "aus", amount: 12.25, note: "Kreide" }] });
      await login(page, user);
      await page.click("nav [data-tab=kasse]");
      await expect(page.locator("#kasse h3")).toHaveText("Strafenkasse");
      // offen/bezahlt und den Kassenstand (nur Summen) sehen alle Mitglieder; Sachstrafen zählen nicht
      await expect(summe(page, "o")).toHaveText("CHF 10.50");
      await expect(summe(page, "b")).toHaveText("CHF 5.00");
      await expect(summe(page, "e")).toHaveText("+ CHF 50.00");
      await expect(summe(page, "a")).toHaveText("− CHF 12.25");
      await expect(summe(page, "k")).toHaveText("CHF 42.75"); // 5 + 50 − 12.25
      await expect(page.locator("#kasse")).toContainText("Die einzelnen Buchungen sieht nur die Kasse");
      await expect(buch(page)).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText("Kreide");
      // die Funktion liefert nur Summen, keine Buchungen
      expect((await page.evaluate(() => sb.rpc("cash_balance"))).data).toEqual({ bezahlt: 5, ein: 50, aus: 12.25, stand: 42.75 });
      await expect(page.locator("body")).not.toContainText("Spende");
      await expect(liste(page).locator("[data-pnpay]")).toHaveCount(0);
      // an der App vorbei (RLS): nicht lesen, nicht buchen, nicht löschen, nicht als bezahlt markieren
      const r = await page.evaluate(async () => ({
        lesen: (await sb.from("cash_entries").select("id").order("created_at")).data,
        buchen: (await sb.from("cash_entries").insert({ kind: "aus", amount: 50, note: "Bier" })).error.message,
        weg: (await sb.from("cash_entries").delete().eq("id", 1)).error,
        bezahlt: (await sb.from("penalties").update({ paid: true }).eq("id", 2)).error,
      }));
      expect(r).toEqual({ lesen: [], buchen: 'new row violates row-level security policy for table "cash_entries"', weg: null, bezahlt: null });
      expect(await kassenbuch(page)).toHaveLength(2);
      expect((await pens(page))[1]).toMatchObject({ paid: false, paid_on: null });
    });
  }

  test("Kassenstand stimmt für Spieler nach Bezahlt, Einzahlung und Auszahlung durch die Kasse", async ({ page }) => {
    await seed(page, { pen: STRAFEN });
    await login(page, ADMIN);
    await kasseOffen(page);
    await liste(page).locator(".pnr", { hasText: "Handy" }).locator("[data-pnpay]").click();
    await buchen(page, "Einzahlung", "100", "Anfangsbestand");
    await expect(buch(page).locator(".kbr")).toHaveCount(1);
    await buchen(page, "Auszahlung", "30.40", "Winterevent");
    await expect(buch(page).locator(".kbr")).toHaveCount(2);
    await expect(summe(page, "k")).toHaveText("CHF 80.10"); // 10.50 + 100 − 30.40
    // dieselben Zahlen sieht ein Spieler – vom Server, ohne Kassenbuch
    await page.locator("[data-view=player]").click();
    await expect(buch(page)).toHaveCount(0);
    await expect(summe(page, "b")).toHaveText("CHF 10.50");
    await expect(summe(page, "e")).toHaveText("+ CHF 100.00");
    await expect(summe(page, "a")).toHaveText("− CHF 30.40");
    await expect(summe(page, "k")).toHaveText("CHF 80.10");
    // die Kasse markiert eine weitere Strafe als bezahlt: neuer Stand beim nächsten Öffnen des Reiters
    await page.locator("[data-view=admin]").click();
    await liste(page).locator(".pnr", { hasText: "zu spät" }).locator("[data-pnpay]").click();
    await expect(summe(page, "k")).toHaveText("CHF 85.10");
    await page.locator("[data-view=player]").click();
    await expect(summe(page, "k")).toHaveText("CHF 85.10");
    await page.click("nav [data-tab=train]");
    await page.click("nav [data-tab=kasse]");
    await expect(summe(page, "k")).toHaveText("CHF 85.10");
  });

  test("Ohne Login: Kassenstand nicht abrufbar", async ({ page }) => {
    await seed(page, { pen: [{ ...STRAFEN[0], paid: true }], cash: [{ kind: "ein", amount: 50, note: "Spende" }] });
    await page.goto("/");
    await expect(page.locator("#li")).toBeVisible();
    await expect(page.locator("nav [data-tab=kasse]")).toHaveCount(0);
    const r = await page.evaluate(() => sb.rpc("cash_balance"));
    expect(r.data).toBeNull();
    expect(r.error).toBeTruthy();
  });

  test("Reiter Kasse für alle Mitglieder; sieben Reiter, Hall bleibt ganz rechts", async ({ page }) => {
    await seed(page);
    await login(page, SPIELER);
    expect(await page.locator("nav button").evaluateAll((B) => B.map((b) => b.dataset.tab))).toEqual(["spiel", "train", "rang", "team", "kasse", "info", "hall"]);
    await expect(page.locator("nav [data-tab=kasse]")).toHaveText("💰Kasse");
  });

  test("Sieben Reiter passen aufs Handy", async ({ page, isMobile }) => {
    test.skip(!isMobile);
    await seed(page);
    await login(page, SPIELER);
    await expect(page.locator("nav button")).toHaveCount(7);
    // Gerätebreite und das schmalste übliche Handy (360 px)
    for (const breite of [null, 360]) {
      if (breite) await page.setViewportSize({ width: breite, height: 740 });
      await page.locator("nav").evaluate((n) => Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished))); // aktiver Reiter: Symbol springt kurz
      const r = await page.locator("nav button").evaluateAll((L) => L.map((x) => [x.textContent, x.getBoundingClientRect().right, x.scrollWidth <= x.clientWidth + 1]));
      const w = await page.evaluate(() => innerWidth);
      expect(Math.max(...r.map((x) => x[1]))).toBeLessThanOrEqual(w);
      expect(r.filter((x) => !x[2]).map((x) => x[0]), "Beschriftung passt in den Knopf (" + w + " px)").toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
});

test.describe("Strafen im Training", () => {
  const strafen = (page) => page.locator("#tov #tpen");
  async function trainingWaehlen(page, tag) {
    if (!(await page.locator("#tov").isVisible())) await page.click("nav [data-tab=train]");
    await page.locator("#tov .tch [data-tgo]", { hasText: tag }).click();
    await expect(page.locator("#tov .tch [data-tgo].on")).toContainText(tag);
  }

  for (const [wer, user, strafenchef] of [["Spieler", SPIELER, false], ["Captain", undefined, false], ["Strafenchef", SPIELER, true], ["Spielleitung", ADMIN, false]]) {
    test(`Übersicht pro Training zeigt die Strafen des Trainings, nur zur Anzeige (${wer})`, async ({ page }) => {
      await seed(page, { pen: [{ ...STRAFEN[0], paid: true, paid_on: "2026-10-22" }, STRAFEN[1], { ...STRAFEN[2], d: "2026-10-28" }, { d: "2026-10-21", player: "Tobias Keller", reason: "<b>frech</b>", amount: 2 }], strafenchef });
      await login(page, user);
      await trainingWaehlen(page, "21.10.");
      await expect(strafen(page).locator(".kv")).toContainText("⚖️ Strafen3");
      await expect(strafen(page).locator(".tpn")).toHaveCount(3);
      await expect(strafen(page).locator(".tpn").nth(0)).toContainText("Silvan Frey zu spät");
      await expect(strafen(page).locator(".tpn").nth(0).locator("b")).toHaveText("CHF 5.00");
      await expect(strafen(page).locator(".tpn").nth(0).locator(".pnst")).toHaveText("✓ bezahlt 22.10.");
      await expect(strafen(page).locator(".tpn").nth(1)).toContainText("Tobias Keller Handy");
      await expect(strafen(page).locator(".tpn").nth(1).locator(".pnst")).toHaveText("offen");
      // Benutzerdaten als Text, nicht als HTML
      await expect(strafen(page).locator(".tpn").nth(2)).toContainText("<b>frech</b>");
      // ohne Erfassen, Bearbeiten und Löschen
      await expect(strafen(page).locator("button, input, select, form")).toHaveCount(0);
      await expect(page.locator("#tov [data-pnpay], #tov [data-pndel], #tov form#pen")).toHaveCount(0);
      // anderes Training: nur dessen Strafen, hier eine Sachstrafe
      await trainingWaehlen(page, "28.10.");
      await expect(strafen(page).locator(".tpn")).toHaveCount(1);
      await expect(strafen(page).locator(".tpn")).toContainText("Silvan Frey Shutout");
      await expect(strafen(page).locator(".tpn b")).toHaveText("Kiste Bier");
    });
  }

  test("Training ohne Strafen zeigt keine Strafen", async ({ page }) => {
    await seed(page, { pen: [STRAFEN[0]] });
    await login(page, SPIELER);
    await trainingWaehlen(page, "04.11.");
    await expect(page.locator("#tov")).toContainText("Gastspieler");
    await expect(page.locator("#tov #tpen")).toHaveCount(0);
  });

  test("Neue Strafe aus der Kasse erscheint im Training", async ({ page }) => {
    await seed(page, { strafenchef: true });
    await login(page, SPIELER);
    await trainingWaehlen(page, "21.10.");
    await expect(page.locator("#tov #tpen")).toHaveCount(0);
    await page.evaluate(() => sb.from("penalties").insert({ d: "2026-10-21", player: "Tobias Keller", reason: "Handy", amount: 10, item: null }));
    await page.click("nav [data-tab=kasse]");
    await page.click("nav [data-tab=train]");
    await expect(page.locator("#tov #tpen .tpn")).toHaveText(["Tobias Keller HandyCHF 10.00offen"]);
  });
});

test.describe("Strafenkasse: Migration", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", "20261218_42_strafenkasse.sql"), "utf8");
  const norm = (s) => s.replace(/\s+/g, " ");

  test("Kassenbuch: RLS, nur die Kasse, keine Rechte ohne Login, Regeln für die Eingaben", { tag: "@logik" }, () => {
    const s = norm(sql);
    expect(s).toContain("alter table public.cash_entries enable row level security");
    expect(s).toContain("revoke all on table public.cash_entries from anon, public");
    for (const p of ['"Kassenbuch lesen" on public.cash_entries for select to authenticated using (public.can_cash())',
      '"Kassenbuch buchen" on public.cash_entries for insert to authenticated with check (public.can_cash())',
      '"Kassenbuch löschen" on public.cash_entries for delete to authenticated using (public.can_cash())']) expect(s).toContain("create policy " + p);
    expect(s).not.toMatch(/on public\.cash_entries for (update|all)/);
    expect(s).toContain("check (kind in ('ein', 'aus'))");
    expect(s).toContain("check (amount > 0 and amount <= 10000 and amount = round(amount, 2))");
    expect(s).toContain("check (length(btrim(note)) between 1 and 200 and length(note) <= 200)");
    // erfasst von / am: per Trigger aus auth.uid(), nicht vom Gerät
    expect(s).toMatch(/create trigger guard_cash_entry before insert on public\.cash_entries/);
    expect(s).toContain("new.created_by := auth.uid(); new.created_at := now();");
    // can_cash: Spielleitung oder Strafenchef, ohne Login nicht ausführbar
    expect(s).toContain("select coalesce((select role = 'admin' or strafen from public.members where user_id = auth.uid()), false)");
    for (const f of ["can_cash()", "guard_penalty()", "guard_cash_entry()"]) expect(s).toContain(`revoke execute on function public.${f} from public, anon`);
  });

  test("Strafen: bezahlt nur durch die Kasse, Datum per Trigger, bezahlte löscht nur die Kasse", { tag: "@logik" }, () => {
    const s = norm(sql);
    expect(s).toContain('create policy "Strafen ändern" on public.penalties for update to authenticated using (public.can_cash()) with check (public.can_cash())');
    expect(s).toContain('create policy "Strafen löschen" on public.penalties for delete to authenticated using (public.can_cash() or (public.can_fine() and not paid))');
    expect(s).toMatch(/create trigger guard_penalty before insert or update on public\.penalties/);
    expect(s).toContain("new.paid_on := (now() at time zone 'Europe/Zurich')::date;");
    expect(s).toContain("if not public.can_cash() then new.paid := false; end if;");
    expect(s).toContain("check (paid or (paid_on is null and paid_by is null))");
  });

  test("Kassenstand für alle Mitglieder: nur Summen, ohne Login nicht ausführbar, Kassenbuch bleibt geschützt", { tag: "@logik" }, () => {
    const s = norm(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", "20261218_43_kassenstand_fuer_alle.sql"), "utf8"));
    expect(s).toContain("create or replace function public.cash_balance() returns json language plpgsql stable security definer set search_path = public as $$");
    expect(s).toContain("if auth.uid() is null or not exists (select 1 from public.members where user_id = auth.uid()) then raise exception 'Nur für Mitglieder';");
    expect(s).toContain("from public.penalties where paid and item is null;");
    expect(s).toContain("return json_build_object('bezahlt', b, 'ein', e, 'aus', a, 'stand', b + e - a);");
    expect(s).toContain("revoke execute on function public.cash_balance() from public, anon;");
    expect(s).toContain("grant execute on function public.cash_balance() to authenticated, service_role;");
    // keine Lockerung des Kassenbuchs: keine Policies, keine Rechte, keine Liste der Buchungen
    expect(s).not.toMatch(/policy|grant [a-z, ]+ on (table )?public\.cash_entries|disable row level security|note|by_name|created_by/i);
  });
});
