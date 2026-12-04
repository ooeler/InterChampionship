// Benutzerwechsel im selben Tab ohne Neuladen: Nach dem Abmelden darf die nächste Person nichts
// von der vorherigen sehen (Einladungslink, Einladungsliste, Vorschlagsentwurf, „von dir“-Markierungen).
const { test, expect, login, teamsOffen, erwarteDialog } = require("./fixtures");

const ADMIN = { email: "admin@flyingpenguins.test", password: "admin123" };
const CAPTAIN = { email: "captain@flyingpenguins.test", password: "geheim123" };
const SPIELER = { email: "spieler@flyingpenguins.test", password: "spieler123" };
const card = (page, t) => page.locator(".card", { has: page.locator("h3", { hasText: t }) });

// Spielleitung: Einladungslink erstellen, einen Vorschlag senden und einen neuen Entwurf tippen
async function adminSpuren(page) {
  await login(page, ADMIN);
  await page.click("nav [data-tab=team]"); await teamsOffen(page);
  const inv = card(page, "Mitglied einladen");
  await inv.locator("select[name=player]").selectOption("Tobias Keller");
  await inv.locator("form#inv button.add").click();
  await expect(inv.locator(".invk input")).toHaveValue(/#einladung=/);
  await page.click("nav [data-tab=info]");
  const fb = card(page, "Verbesserungsvorschlag");
  await fb.locator("input[name=title]").fill("Vorschlag der Spielleitung");
  await fb.locator("button.add").click();
  await expect(fb.locator(".row", { hasText: "Vorschlag der Spielleitung" })).toContainText("von dir");
  await fb.locator("input[name=title]").fill("Geheimer Entwurf");
  await fb.locator("textarea[name=text]").fill("Nur für die Spielleitung");
}

// Abmelden und über die Login-Maske als andere Person anmelden – ohne page.goto/reload
async function wechsel(page, user) {
  await page.click("#lo"); // Benutzermenü
  erwarteDialog(page, { typ: "confirm", text: "Abmelden?", mal: 1 }); await page.click("[data-lo]");
  await expect(page.locator("#li")).toBeVisible();
  await page.click("#li");
  await page.fill("#auth input[name=email]", user.email);
  await page.fill("#auth input[name=pw]", user.password);
  await page.click("#auth form .btn");
  await expect(page.locator("nav [data-tab=info]")).toBeVisible();
  await expect(page.locator("#auth")).toBeHidden();
}

async function keinFremderVorschlag(page) {
  await page.click("nav [data-tab=info]");
  const fb = card(page, "Verbesserungsvorschlag");
  await expect(fb.locator("input[name=title]")).toHaveValue("");
  await expect(fb.locator("textarea[name=text]")).toHaveValue("");
  await expect(fb.locator(".row", { hasText: "Vorschlag der Spielleitung" })).toBeVisible(); // Liste aller Mitglieder
  await expect(fb.locator(".row", { hasText: "Vorschlag der Spielleitung" })).not.toContainText("von dir");
  return fb;
}

test.describe("Benutzerwechsel ohne Neuladen", () => {
  test("Spielleitung → Captain: kein fremder Einladungslink, keine fremden Löschknöpfe, kein fremder Entwurf", async ({ page }) => {
    await adminSpuren(page);
    await wechsel(page, CAPTAIN);

    await page.click("nav [data-tab=team]"); await teamsOffen(page);
    const inv = card(page, "Mitglied einladen");
    await expect(inv).toContainText("Rolle: Spieler"); // Captain-Ansicht ist geladen
    await expect(inv.locator(".row", { hasText: "Tobias Keller" })).toBeVisible(); // offene Einladung der Spielleitung
    await expect(inv.locator(".invk")).toHaveCount(0);
    await expect(page.locator("input[value*='#einladung=']")).toHaveCount(0);
    await expect(inv.locator("[data-invdel]")).toHaveCount(0);
    await expect(page.locator(".card", { has: page.locator("h3", { hasText: "Benutzer & Rollen" }) })).toHaveCount(0);

    // eigene Einladung: mit Löschknopf
    await inv.locator("form#inv button.add").click();
    await expect(inv.locator(".invk input")).toHaveValue(/#einladung=/);
    await expect(inv.locator("[data-invdel]")).toHaveCount(1);

    const fb = await keinFremderVorschlag(page);
    // eigener Vorschlag: als „von dir“ markiert
    await fb.locator("input[name=title]").fill("Vorschlag des Captains");
    await fb.locator("button.add").click();
    await expect(fb.locator(".row", { hasText: "Vorschlag des Captains" })).toContainText("von dir");
    await expect(fb.locator(".row", { hasText: "Vorschlag der Spielleitung" })).not.toContainText("von dir");
  });

  test("Spielleitung → Spieler: keine Verwaltung, kein fremder Entwurf, keine fremden Markierungen", async ({ page }) => {
    await adminSpuren(page);
    await wechsel(page, SPIELER);

    await page.click("nav [data-tab=team]");
    await expect(page.locator("#app .card").first()).toBeVisible();
    await expect(card(page, "Mitglied einladen")).toHaveCount(0);
    await expect(card(page, "Benutzer & Rollen")).toHaveCount(0);
    await expect(page.locator("[data-invdel]")).toHaveCount(0);
    await expect(page.locator("input[value*='#einladung=']")).toHaveCount(0);

    await keinFremderVorschlag(page);
  });
});
