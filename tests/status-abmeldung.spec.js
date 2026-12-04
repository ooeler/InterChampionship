const { test, expect, login, teamsOffen, ruhig, erwarteDialog, naechsterDialog } = require("./fixtures");

const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const db = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_db")).data);
const reasons = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("__mock_abs") || "[]"));
const card = (page, t) => page.locator(".card", { has: page.locator("h3", { hasText: t }) });
const mine = (page) => card(page, "Meine Trainings");
const overview = (page) => card(page, "Übersicht pro Training");
const first = (page) => mine(page).locator(".row").first();

async function seed(page, player = "Silvan Frey") {
  await page.goto("/");
  await page.evaluate((player) => {
    localStorage.setItem("__mock_db", JSON.stringify({ id: "main", data: fix(def()) }));
    localStorage.setItem("__mock_player", player);
  }, player);
}
async function open(page, user = SPIELER) {
  await login(page, user);
  await page.click("nav [data-tab=train]");
}
const choose = async (page, s) => {
  await first(page).locator("[data-abw]").click();
  await mine(page).locator(`[data-stt$='|${s}']`).click();
};
const grund = async (page, g) => {
  const f = mine(page).locator("form#abf");
  await f.locator("input[name=g]").fill(g);
  await f.locator("button").first().click();
  await expect(f).toHaveCount(0);
};

test.describe("Status pro Training", () => {
  test("Unsicher und Verspätet: zählt als angemeldet, sichtbar für alle", async ({ page }) => {
    await seed(page);
    await open(page);
    const btn = first(page).locator("[data-abw]");
    await expect(btn).toHaveText("✓ angemeldet");

    await choose(page, "u");
    await grund(page, "Vielleicht Ferien");
    await expect(btn).toHaveText("❔ unsicher");
    await expect(btn).toHaveClass(/\bun\b/);
    await expect(page.locator("#toast")).toContainText("unsicher");
    await expect.poll(async () => (await db(page)).m[2].tr[1].st).toEqual({ "Silvan Frey": "u" });
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
    await expect(mine(page).locator(".stc")).toHaveCount(0); // Auswahl schliesst sich
    const chip = overview(page).locator("[data-tp='Silvan Frey']");
    await expect(chip).toContainText("❔");
    await expect(overview(page)).toContainText("1 unsicher");

    await choose(page, "v");
    await expect(mine(page).locator("form#abf input[name=g]")).toHaveValue(""); // Grund von Unsicher wird nicht übernommen
    await grund(page, "Stau");
    await expect(btn).toHaveText("⏰ verspätet");
    await expect(overview(page)).toContainText("Silvan Frey: Stau");
    await expect(chip).toContainText("⏰");
    await expect(overview(page)).toContainText("1 verspätet");

    await choose(page, "on");
    await expect(btn).toHaveText("✓ angemeldet");
    await expect.poll(async () => (await db(page)).m[2].tr[1].st).toBeUndefined();
  });

  test("Nach der 23-h-Frist: Unsicher und Verspätet gehen, Abmelden nicht", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-27T20:00:00"));
    await seed(page);
    await open(page);
    await expect(first(page)).toContainText("Abmelden nicht mehr möglich");
    await first(page).locator("[data-abw]").click();
    await expect(mine(page).locator("[data-stt$='|off']")).toHaveCount(0);
    await mine(page).locator("[data-stt$='|v']").click();
    await grund(page, "ca. 10 Min. später");
    await expect(first(page).locator("[data-abw]")).toHaveText("⏰ verspätet");
  });

  test("Umbenennen zieht Status und Sommer Event mit", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => {
      const d = fix(def());
      d.m[2].tr[1].st = { "Silvan Frey": "u" };
      d.evt = { d: "2027-05-07", p: [], ab: ["Silvan Frey"] };
      localStorage.setItem("__mock_db", JSON.stringify({ id: "main", data: d }));
    });
    await login(page, ADMIN);
    await page.click("nav [data-tab=team]"); await teamsOffen(page);
    await page.click(`[data-ted='${await page.evaluate(() => S.t[0].p.includes("Silvan Frey") ? 0 : 1)}']`); // Team bearbeiten
    const inp = page.locator("input[data-pn][value='Silvan Frey']");
    await inp.fill("Silvan Neu");
    await inp.blur();
    await expect.poll(async () => (await db(page)).m[2].tr[1].st).toEqual({ "Silvan Neu": "u" });
    expect((await db(page)).evt.ab).toEqual(["Silvan Neu"]);
  });
});

test.describe("Grund bei Unsicher", () => {
  test("Ohne Grund kein Unsicher; mit Grund sichtbar für Mitglieder, nicht in den öffentlichen Daten", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "u");
    const f = mine(page).locator("form#abf");
    await expect(f.locator("input[name=g]")).toBeFocused();
    await expect(f.locator("input[name=g]")).toHaveAttribute("placeholder", "Grund, warum du unsicher bist");
    await expect(f.locator("button").first()).toHaveText("Unsicher melden");

    await f.locator("input[name=g]").fill("x");
    const kurz = naechsterDialog(page, { typ: "alert" });
    await f.locator("button").first().click();
    expect(await kurz).toBe("Bitte gib einen kurzen Grund an.");
    await expect(f).toBeVisible();
    expect((await db(page)).m[2].tr[1].st).toBeUndefined();
    expect(await reasons(page)).toEqual([]);

    await grund(page, "Knie zwickt");
    await expect(first(page).locator("[data-abw]")).toHaveText("❔ unsicher");
    await expect(first(page)).toContainText("Grund: Knie zwickt");
    await expect.poll(async () => (await db(page)).m[2].tr[1].st).toEqual({ "Silvan Frey": "u" });
    expect(await reasons(page)).toMatchObject([{ d: "2026-10-28", player: "Silvan Frey", reason: "Knie zwickt" }]);
    expect(JSON.stringify(await db(page))).not.toContain("Knie zwickt");
    await expect(overview(page).locator(".abr")).toContainText("❔ Silvan Frey: Knie zwickt");
  });

  test("Abbrechen lässt den Status unverändert", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "u");
    await mine(page).locator("form#abf [data-stt$='|x']").click();
    await expect(mine(page).locator("form#abf")).toHaveCount(0);
    await expect(first(page).locator("[data-abw]")).toHaveText("✓ angemeldet");
    expect((await db(page)).m[2].tr[1].st).toBeUndefined();
  });

  test("Grund ändern; Verspätet braucht einen eigenen Grund, Dabei entfernt ihn", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "u");
    await grund(page, "Knie zwickt");
    await expect(first(page)).toContainText("Grund: Knie zwickt");

    await choose(page, "u");
    await expect(mine(page).locator("form#abf input[name=g]")).toHaveValue("Knie zwickt");
    await grund(page, "Termin offen");
    await expect(first(page)).toContainText("Grund: Termin offen");
    expect(await reasons(page)).toHaveLength(1);

    await choose(page, "v");
    const f = mine(page).locator("form#abf");
    await expect(f.locator("input[name=g]")).toHaveAttribute("placeholder", "Grund der Verspätung (z. B. ca. 20 Min. später, Stau)");
    await expect(f.locator("input[name=g]")).toHaveValue("");
    await expect(f.locator("button").first()).toHaveText("Verspätet melden");
    // ohne Grund: kein Statuswechsel
    await f.locator("button").first().click();
    await expect(f).toBeVisible();
    await expect(first(page).locator("[data-abw]")).toHaveText("❔ unsicher");
    await grund(page, "ca. 20 Min. später");
    await expect(first(page).locator("[data-abw]")).toHaveText("⏰ verspätet");
    await expect.poll(async () => (await reasons(page)).map((r) => r.reason)).toEqual(["ca. 20 Min. später"]);
    await expect(first(page)).toContainText("Grund: ca. 20 Min. später");

    await choose(page, "u");
    await grund(page, "Knie zwickt");
    await choose(page, "on");
    await expect(first(page).locator("[data-abw]")).toHaveText("✓ angemeldet");
    await expect.poll(() => reasons(page)).toEqual([]);
  });

  test("Wechsel zwischen Abgemeldet und Unsicher behält den neuen Grund", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "off");
    await grund(page, "Ferien");
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");

    await choose(page, "u");
    await grund(page, "Evtl. doch zurück");
    await expect(first(page).locator("[data-abw]")).toHaveText("❔ unsicher");
    await expect.poll(async () => (await db(page)).m[2].tr[1].ab || []).toEqual([]);
    await ruhig(page); // kein verspätetes Löschen
    expect(await reasons(page)).toMatchObject([{ reason: "Evtl. doch zurück" }]);

    await choose(page, "off");
    await grund(page, "Doch Ferien");
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");
    await expect.poll(async () => (await db(page)).m[2].tr[1].st).toBeUndefined();
    expect(await reasons(page)).toMatchObject([{ reason: "Doch Ferien" }]);
  });

  test("Nach der 23-h-Frist geht Unsicher mit Grund weiter", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-27T20:00:00"));
    await seed(page);
    await open(page);
    await choose(page, "u");
    await grund(page, "Zug hat Verspätung");
    await expect(first(page).locator("[data-abw]")).toHaveText("❔ unsicher");
  });
});

test.describe("Grund beim Abmelden", () => {
  test("Ohne Grund keine Abmeldung; mit Grund abgemeldet und Grund sichtbar", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "off");
    const f = mine(page).locator("form#abf");
    await expect(f.locator("input[name=g]")).toBeFocused();

    // zu kurz: Dialog, nichts gespeichert
    await f.locator("input[name=g]").fill("x");
    const kurz = naechsterDialog(page, { typ: "alert" });
    await f.locator("button.del").click();
    expect(await kurz).toBe("Bitte gib einen kurzen Grund an.");
    await expect(f).toBeVisible();
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
    expect(await reasons(page)).toEqual([]);

    await f.locator("input[name=g]").fill("Geschäftsreise");
    await f.locator("button.del").click();
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");
    await expect(first(page)).toContainText("Grund: Geschäftsreise");
    await expect.poll(async () => (await db(page)).m[2].tr[1].ab).toEqual(["Silvan Frey"]);
    expect(await reasons(page)).toMatchObject([{ d: "2026-10-28", player: "Silvan Frey", reason: "Geschäftsreise" }]);
    // der Grund landet nie in den öffentlichen Saison-Daten
    expect(JSON.stringify(await db(page))).not.toContain("Geschäftsreise");
    await expect(overview(page).locator(".abr")).toContainText("Silvan Frey: Geschäftsreise");
  });

  test("Formular löst keine Skriptfehler aus", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await seed(page);
    await open(page);
    await choose(page, "off");
    await mine(page).locator("form#abf input[name=g]").click();
    await mine(page).locator("form#abf input[name=g]").fill("Ferien");
    await mine(page).locator("form#abf button.del").click();
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");
    expect(errors).toEqual([]);
  });

  test("Abbrechen lässt alles, wie es war", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "off");
    await mine(page).locator("form#abf [data-stt$='|x']").click();
    await expect(mine(page).locator("form#abf")).toHaveCount(0);
    await expect(first(page).locator("[data-abw]")).toHaveText("✓ angemeldet");
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
  });

  test("Wieder anmelden löscht den Grund", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "off");
    await mine(page).locator("form#abf input[name=g]").fill("krank");
    await mine(page).locator("form#abf button.del").click();
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");
    await choose(page, "on");
    await expect(first(page).locator("[data-abw]")).toHaveText("✓ angemeldet");
    await expect.poll(() => reasons(page)).toEqual([]);
    await expect(first(page)).not.toContainText("Grund:");
  });

  test("Auch in der Übersicht braucht die eigene Abmeldung einen Grund", async ({ page }) => {
    await seed(page);
    await open(page);
    await overview(page).locator("[data-tp='Silvan Frey']").click();
    const f = overview(page).locator("form#abf");
    await expect(f).toBeVisible();
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
    await f.locator("input[name=g]").fill("Ferien");
    await f.locator("button.del").click();
    await expect(overview(page).locator("[data-tp='Silvan Frey']")).toContainText("✗");
    await expect(overview(page).locator(".abr")).toContainText("Ferien");
  });

  test("Andere Mitglieder sehen den Grund, öffentlich niemand", async ({ page }) => {
    await seed(page);
    await open(page);
    await choose(page, "off");
    await mine(page).locator("form#abf input[name=g]").fill("Geschäftsreise");
    await mine(page).locator("form#abf button.del").click();
    await expect(first(page).locator("[data-abw]")).toHaveText("✗ abgemeldet");
    await expect.poll(async () => (await db(page)).m[2].tr[1].ab).toEqual(["Silvan Frey"]); // gespeichert
    await page.click("#lo"); // Benutzermenü
    erwarteDialog(page, { typ: "confirm", text: "Abmelden?", mal: 1 }); await page.click("[data-lo]");
    await expect(page.locator("#li")).toBeVisible();
    expect(await page.evaluate(() => sb.from("absence_reasons").select("reason").order("d").then((r) => r.data))).toEqual([]);

    await open(page, ADMIN);
    await expect(overview(page).locator(".abr")).toContainText("Silvan Frey: Geschäftsreise");
  });

  test("Captain meldet andere nur mit Grund ab", async ({ page }) => {
    await seed(page, "Andreas Scherrer");
    await open(page, { email: "captain@flyingpenguins.test", password: "geheim123" });
    const chip = overview(page).locator("[data-tp='Beat Rentsch']");
    await chip.click();
    const f = overview(page).locator("form#abf");
    await expect(f.locator("input[name=g]")).toBeFocused();
    await expect(f.locator("input[name=g]")).toHaveAttribute("aria-label", "Grund der Abmeldung von Beat Rentsch");
    await expect(f).toContainText("Den Grund sehen nur Beat Rentsch, die Captains und die Spielleitung.");
    // ohne Grund: nichts gespeichert
    await f.locator("button.del").click();
    await expect(f).toBeVisible();
    await expect(chip).not.toContainText("✗");
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
    await f.locator("input[name=g]").fill("Knie verletzt");
    await f.locator("button.del").click();
    await expect(f).toHaveCount(0);
    await expect(chip).toContainText("✗");
    await expect.poll(async () => (await db(page)).m[2].tr[1].ab).toEqual(["Beat Rentsch"]);
    expect(await reasons(page)).toMatchObject([{ d: "2026-10-28", player: "Beat Rentsch", reason: "Knie verletzt" }]);
    expect(JSON.stringify(await db(page))).not.toContain("Knie verletzt");
    await expect(overview(page).locator(".abr")).toContainText("Beat Rentsch: Knie verletzt");
    // wieder anmelden geht ohne Grund (nach Rückfrage) und löscht ihn
    erwarteDialog(page, { typ: "confirm", text: "Beat Rentsch für das Training vom 28.10.2026 wieder anmelden?", mal: 1 });
    await chip.click();
    await expect(chip).not.toContainText("✗");
    await expect.poll(() => reasons(page)).toEqual([]);
  });

  test("Spielleitung: Abbrechen lässt die Person angemeldet", async ({ page }) => {
    await seed(page);
    await open(page, ADMIN);
    const chip = overview(page).locator("[data-tp='Beat Rentsch']");
    await chip.click();
    const f = overview(page).locator("form#abf");
    await expect(f).toBeVisible();
    await f.locator("[data-stt$='|x']").click();
    await expect(f).toHaveCount(0);
    await expect(chip).not.toContainText("✗");
    expect((await db(page)).m[2].tr[1].ab || []).toEqual([]);
    expect(await reasons(page)).toEqual([]);
    // erneut öffnen und mit Grund abmelden
    await chip.click();
    await f.locator("input[name=g]").fill("Militär");
    await f.locator("button.del").click();
    await expect(chip).toContainText("✗");
    expect(await reasons(page)).toMatchObject([{ player: "Beat Rentsch", reason: "Militär" }]);
  });

  test("Spielleitung: Formular wechselt auf die zuletzt angetippte Person", async ({ page }) => {
    await seed(page);
    await open(page, ADMIN);
    await overview(page).locator("[data-tp='Beat Rentsch']").click();
    await overview(page).locator("[data-tp='Tobias Keller']").click();
    const f = overview(page).locator("form#abf");
    await expect(f.locator("input[name=g]")).toHaveAttribute("aria-label", "Grund der Abmeldung von Tobias Keller");
    await f.locator("input[name=g]").fill("Ferien");
    await f.locator("button.del").click();
    await expect.poll(async () => (await db(page)).m[2].tr[1].ab).toEqual(["Tobias Keller"]);
    expect(await reasons(page)).toMatchObject([{ player: "Tobias Keller", reason: "Ferien" }]);
  });
});

test("Edge Function: Mail nennt unsichere und verspätete Spieler", { tag: "@logik" }, async () => {
  const L = await import("../supabase/functions/notify/logic.mjs");
  const state = { t: [{ p: ["A B", "C D", "E F"] }], m: [{ tr: [{ d: "2026-11-11", lead: "A B", p: [], st: { "C D": "u", "E F": "v" } }, { d: "2026-11-18", p: [] }] }] };
  const c = L.trainingCount(state, state.m[0].tr[0]);
  expect(c.unsure).toEqual(["C D"]);
  expect(c.late).toEqual(["E F"]);
  expect(c.field).toBe(3); // zählen weiter als angemeldet
  const [mail] = L.leadMailMessages(state, L.zurichToUtc("2026-11-11", "18:45") - 23 * 36e5 + 1000, "https://x");
  expect(mail.text).toContain("Unsicher: C D");
  expect(mail.text).toContain("Verspätet: E F");
});

test("Übersicht pro Training: Anzahl steht auf Mobilgeräten unter dem Teamnamen", async ({ page, isMobile }) => {
  await seed(page);
  await open(page);
  const h = overview(page).locator(".tsh").first();
  const [n, c] = await h.evaluate((e) => [e.querySelector("b"), e.querySelector(".sp")].map((x) => x.getBoundingClientRect().toJSON())); // gleichzeitig messen, der Tab blendet noch ein
  if (isMobile) {
    expect(c.y).toBeGreaterThanOrEqual(n.y + n.height - 1);
    expect(n.height).toBeLessThan(30); // Teamname bleibt einzeilig
  } else {
    expect(c.x).toBeGreaterThan(n.x + n.width);
  }
});
