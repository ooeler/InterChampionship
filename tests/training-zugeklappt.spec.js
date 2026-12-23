const { test, expect, login, saisonAnlegen } = require("./fixtures");

// Reiter Training (#204): oben „Meine Trainings“ (offen), dann „Übersicht pro Training“, die übrigen Abschnitte zugeklappt.
// Ohne eigene Trainingsliste (kein zugeordneter Spieler) ist die Übersicht pro Training offen.
const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const ZU = /(^| )cl( |$)/;

async function mitSpieler(page, name = "Silvan Frey") {
  await page.goto("/");
  await saisonAnlegen(page);
  await page.evaluate((n) => localStorage.setItem("__mock_player", n), name);
}

// Titel (data-acc bzw. Text) und Zustand aller Karten im Reiter, in Anzeigereihenfolge
async function karten(page) {
  return page.locator("main > .card").evaluateAll((L) => L.map((c) => {
    const h = c.querySelector(":scope > h3");
    return { k: h.dataset.acc || h.textContent, zu: c.classList.contains("cl"), aria: h.getAttribute("aria-expanded") };
  }));
}

async function trainingReiter(page, rolle) {
  await page.waitForFunction((r) => ROLE == r, rolle);
  await page.click("nav [data-tab=train]");
  await expect(page.locator("h3[data-acc=tov]")).toBeVisible();
}

// Reihenfolge der übrigen Abschnitte wie bisher: Benachrichtigungen zuerst, solange Push auf dem Gerät nicht aktiv ist, sonst zuletzt
async function erwarteUebrige(page, K) {
  const push = await page.evaluate(() => PUSH === false || PUSH === "ios");
  const rest = push ? ["ntf", "duel", "mon"] : ["duel", "mon", "ntf"];
  expect(K.map((x) => x.k)).toEqual(rest);
  for (const x of K) { expect(x.zu, x.k).toBe(true); expect(x.aria, x.k).toBe("false") }
}

test("Spieler mit Trainings: „Meine Trainings“ oben und offen, „Übersicht pro Training“ als zweites, alles andere zugeklappt", async ({ page }) => {
  await mitSpieler(page);
  await login(page, SPIELER);
  await trainingReiter(page, "player");
  const K = await karten(page);
  expect(K[0]).toEqual({ k: "mytr", zu: false, aria: "true" });
  expect(K[1]).toEqual({ k: "tov", zu: true, aria: "false" });
  await erwarteUebrige(page, K.slice(2));
  await expect(page.locator("#tov [data-tgo]").first()).toBeHidden();
});

for (const [wer, user, rolle] of [["Spielleitung", ADMIN, "admin"], ["Captain", undefined, "captain"]]) {
  test(`${wer} ohne zugeordneten Spieler: „Übersicht pro Training“ zuoberst und offen, übrige zugeklappt`, async ({ page }) => {
    await login(page, user);
    await trainingReiter(page, rolle);
    const K = await karten(page);
    expect(K[0]).toEqual({ k: "tov", zu: false, aria: "true" });
    await erwarteUebrige(page, K.slice(1));
    await expect(page.locator("#tov [data-tgo]").first()).toBeVisible();
  });
}

test("Spielleitung mit Spieler: „Meine Trainings“ offen, Übersicht zugeklappt", async ({ page }) => {
  await mitSpieler(page, "Beat Rentsch");
  await login(page, ADMIN);
  await trainingReiter(page, "admin");
  const K = await karten(page);
  expect(K.slice(0, 2)).toEqual([{ k: "mytr", zu: false, aria: "true" }, { k: "tov", zu: true, aria: "false" }]);
  await erwarteUebrige(page, K.slice(2));
});

test("Spieler ohne zugeordneten Spieler: Hinweis „Meine Trainings“ zuoberst, Übersicht pro Training offen", async ({ page }) => {
  await login(page, SPIELER);
  await trainingReiter(page, "player");
  const K = await karten(page);
  expect(K[0]).toMatchObject({ k: "Meine Trainings", zu: false });
  await expect(page.locator("main > .card").first()).toContainText("noch keinem Spieler zugeordnet");
  expect(K[1]).toEqual({ k: "tov", zu: false, aria: "true" });
  await erwarteUebrige(page, K.slice(2));
});

test("Spieleransicht der Spielleitung ohne Spieler: Hinweis oben, Übersicht offen", async ({ page }) => {
  await login(page, ADMIN);
  await page.waitForFunction(() => ROLE == "admin");
  await page.locator(".vw [data-view=player]").click();
  await trainingReiter(page, "player");
  const K = await karten(page);
  expect(K[0]).toMatchObject({ k: "Meine Trainings", zu: false });
  expect(K[1]).toEqual({ k: "tov", zu: false, aria: "true" });
  await erwarteUebrige(page, K.slice(2));
});

test("Abschnitte per Klick und Tastatur auf- und wieder zuklappen", async ({ page }) => {
  await mitSpieler(page);
  await login(page, SPIELER);
  await trainingReiter(page, "player");
  for (const k of ["tov", "duel", "mon", "ntf"]) {
    const c = page.locator("main > .card", { has: page.locator(`h3[data-acc=${k}]`) }), h = c.locator("> h3");
    await expect(c).toHaveClass(ZU);
    await h.click();
    await expect(c).not.toHaveClass(ZU);
    await expect(h).toHaveAttribute("aria-expanded", "true");
    await expect(c.locator("> :not(h3)").first()).toBeVisible();
    await h.click();
    await expect(c).toHaveClass(ZU);
    await expect(h).toHaveAttribute("aria-expanded", "false");
  }
  // Tastatur: Überschrift ist ein Button (role, tabindex), Enter klappt auf
  const h = page.locator("h3[data-acc=mon]");
  await expect(h).toHaveAttribute("role", "button");
  await h.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main > .card", { has: h })).not.toHaveClass(ZU);
  // „Meine Trainings“ lässt sich ebenfalls zuklappen
  const m = page.locator("h3[data-acc=mytr]");
  await m.click();
  await expect(page.locator("main > .card", { has: m })).toHaveClass(ZU);
});

test("„Details mit allen Namen“ in Meine Trainings öffnet die zugeklappte Übersicht pro Training beim gewählten Training", async ({ page }) => {
  await mitSpieler(page);
  await login(page, SPIELER);
  await trainingReiter(page, "player");
  await expect(page.locator("#tov")).toHaveClass(ZU);
  const b = page.locator("h3[data-acc=mytr] ~ .row [data-tsum]").nth(1);
  const k = await b.getAttribute("data-tsum");
  await b.click();
  await page.locator(`[data-tjump="${k}"]`).click();
  await expect(page.locator("#tov")).not.toHaveClass(ZU);
  await expect(page.locator("#tov > h3")).toBeInViewport();
  expect(await page.evaluate(() => TSEL)).toBe(k);
  await expect(page.locator(`#tov [data-tgo="${k}"]`)).toHaveClass(/ on/);
});

test("Push-Ziel #trainings: mit Spieler öffnet „Meine Trainings“ (auch wenn zugeklappt), ohne Spieler die Übersicht", async ({ page }) => {
  await mitSpieler(page);
  await login(page, SPIELER);
  await trainingReiter(page, "player");
  await page.locator("h3[data-acc=mytr]").click();
  await expect(page.locator("main > .card", { has: page.locator("h3[data-acc=mytr]") })).toHaveClass(ZU);
  await page.click("nav [data-tab=rang]");
  await page.evaluate(() => { location.hash = "#trainings" });
  await expect(page.locator("nav [data-tab=train]")).toHaveClass(/on/);
  await expect(page.locator(".card:not(.cl) > h3[data-acc=mytr]")).toBeInViewport();
});

test("Push-Ziel #trainings ohne eigene Trainings: Übersicht pro Training wird geöffnet, auch wenn zugeklappt", async ({ page }) => {
  await login(page);
  await trainingReiter(page, "captain");
  await page.locator("h3[data-acc=tov]").click();
  await expect(page.locator("#tov")).toHaveClass(ZU);
  await page.click("nav [data-tab=rang]");
  await page.evaluate(() => { location.hash = "#trainings" });
  await expect(page.locator("nav [data-tab=train]")).toHaveClass(/on/);
  await expect(page.locator("#tov")).not.toHaveClass(ZU);
  await expect(page.locator("#tov > h3")).toBeInViewport();
});

test("Übersicht zugeklappt: Titel zeigt unbestätigte Trainings an", async ({ page }) => {
  await login(page);
  await trainingReiter(page, "captain");
  const n = await page.evaluate(() => allTr().filter((r) => !r.xe && started(r.x) && !r.x.p.length).length);
  expect(n).toBeGreaterThan(0);
  await page.locator("h3[data-acc=tov]").click();
  await expect(page.locator("#tov")).toHaveClass(ZU);
  await expect(page.locator("#tov > h3")).toContainText(`⚠️ ${n} nicht bestätigt`);
});
