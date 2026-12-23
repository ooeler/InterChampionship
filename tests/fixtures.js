const path = require("path");
const base = require("@playwright/test");

const MOCK = path.join(__dirname, "mock-supabase.js");
const USER = { email: "captain@flyingpenguins.test", password: "geheim123" };

// Jede Seite: feste Zeit, Supabase-Mock statt config.js, keine externen Requests.
async function setup(page, { mock = true } = {}) {
  await page.clock.setFixedTime(new Date("2026-10-27T10:00:00"));
  await page.addInitScript(() => {
    try { Object.defineProperty(navigator, "canShare", { value: undefined }) } catch (e) {}
  });
  if (mock) await page.route("**/config.js", (r) => r.fulfill({ path: MOCK, contentType: "application/javascript" }));
  await page.route("**/vendor/supabase.js", (r) => r.fulfill({ body: "", contentType: "application/javascript" }));
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  dialogeUeberwachen(page);
}

// Dialoge (alert/confirm/prompt): Jeder Dialog muss im Test mit erwarteDialog/naechsterDialog angekündigt sein.
// Ein unerwarteter Dialog wird abgelehnt (dismiss) und lässt den Test am Ende scheitern (Prüfung in der Fixture dialogWache).
// So bleibt nicht unbemerkt, wenn die App plötzlich nachfragt oder eine Fehlermeldung zeigt.
let UNERWARTET = [];
function dialogeUeberwachen(page) {
  if (page.__dialoge) return;
  page.__dialoge = [];
  page.on("dialog", async (d) => {
    const typ = d.type(), text = d.message();
    // Die zuletzt angekündigte passende Erwartung gilt (spätere Ankündigungen übersteuern frühere)
    const e = page.__dialoge.slice().reverse().find((x) => x.passt(typ, text));
    if (!e) { UNERWARTET.push(typ + ": " + text); return d.dismiss().catch(() => {}) }
    if (e.mal != null && --e.mal <= 0) page.__dialoge.splice(page.__dialoge.indexOf(e), 1);
    e.L.push(text);
    let a = typeof e.antwort == "function" ? e.antwort(text, typ) : e.antwort;
    if (a === true) a = "accept"; else if (a === false) a = "dismiss";
    await (a == "dismiss" ? d.dismiss() : d.accept(e.eingabe)).catch(() => {});
    if (e.fertig) e.fertig(text);
  });
}

// Kündigt Dialoge an, die der Test erwartet: typ ("alert" | "confirm" | "prompt", leer = jeder), text (Teiltext oder RegExp, leer = jeder),
// antwort ("accept" | "dismiss" oder Funktion (text, typ) → "accept"/"dismiss"/true/false), eingabe (Antwort auf prompt),
// mal (Anzahl, leer = beliebig oft). Gibt die Liste der Meldungen zurück, die dazu erschienen sind.
function erwarteDialog(page, { typ, text, antwort = "accept", eingabe, mal, fertig } = {}) {
  dialogeUeberwachen(page);
  const L = [];
  const passt = (t, m) => (!typ || t == typ) && (text == null || (text instanceof RegExp ? text.test(m) : m.includes(text)));
  page.__dialoge.push({ passt, antwort, eingabe, mal, L, fertig });
  return L;
}

// Genau ein erwarteter Dialog; liefert dessen Meldung (Ersatz für page.waitForEvent("dialog"))
function naechsterDialog(page, o = {}) {
  return new Promise((fertig) => { erwarteDialog(page, { ...o, mal: 1, fertig }) });
}

// Ruhezustand des Speicherns: kein Speichern geplant (Debounce-Timer tm, kern.js) und keines unterwegs (PIF).
// Danach lässt sich prüfen, ob etwas gespeichert wurde oder nicht – ohne feste Wartezeit. Eine Änderung plant das Speichern
// synchron (save() setzt tm), darum ist der Zustand direkt nach der auslösenden Aktion aussagekräftig.
async function ruhig(page) {
  await page.waitForFunction(() => typeof tm != "undefined" && tm == null && !PIF);
}

// Ohne Login zeigt die App die öffentliche Rangliste; der Login öffnet sich über "Anmelden".
async function openLogin(page) {
  await page.goto("/");
  await page.click("#li");
  await base.expect(page.locator("#auth form")).toBeVisible();
}

// Legt den gemeinsamen Saisonstand im Mock an, falls der Test keinen vorbereitet hat (Seite muss geladen sein)
async function saisonAnlegen(page) {
  await page.evaluate(() => { if (!localStorage.getItem("__mock_db")) localStorage.setItem("__mock_db", JSON.stringify({ id: "main", data: fix(def()) })) });
}

async function login(page, user = USER) {
  await openLogin(page);
  // In Produktion gibt es den gemeinsamen Saisonstand immer schon. Spieler dürfen ihn nicht anlegen: Der Server lehnt ab und
  // die App meldet das mit einem Dialog. Hat der Test keinen Stand vorbereitet, wird er hier angelegt, wie ihn die Spielleitung speichert.
  if (!/^(captain|admin)@/.test(user.email)) await saisonAnlegen(page);
  await page.fill("#auth input[name=email]", user.email);
  await page.fill("#auth input[name=pw]", user.password);
  await page.click("#auth form .btn");
  await base.expect(page.locator("header")).toBeVisible();
}

// Reiter Teams: alle Karten starten zugeklappt. Für Tests, die darin arbeiten, die Karten öffnen,
// die früher standardmässig offen waren (Allgemein, Termine, Teams, Einladen, ohne Konto; Strafenkatalog seit #203 im Reiter Kasse).
async function teamsOffen(page) {
  await page.evaluate(() => { ["gen", "term", "tm0", "tm1", "cat", "inv", "na"].forEach((k) => { ACC[k] = true }); render() });
}

// Reiter Training öffnen: nur „Meine Trainings“ (bzw. ohne Spieler die Übersicht pro Training) startet offen (#204).
// Für Tests, die in den übrigen Abschnitten arbeiten, alle Abschnitte aufklappen.
async function trainingOffen(page) {
  await page.click("nav [data-tab=train]");
  await page.evaluate(() => { ["mytr", "tov", "duel", "mon", "ntf"].forEach((k) => { ACC[k] = true }); render() });
}

// Reiter Strafenkasse öffnen; der Strafenkatalog (zugeklappt) wird für Tests, die darin arbeiten, aufgeklappt
async function kasseOffen(page) {
  await page.click("nav [data-tab=kasse]");
  await base.expect(page.locator("#kasse")).toBeVisible();
  await page.evaluate(() => { ACC.cat = true; render() });
}

const test = base.test.extend({
  dialogWache: [async ({}, use) => {
    UNERWARTET = [];
    await use();
    base.expect(UNERWARTET, "unerwartete Dialoge (im Test mit erwarteDialog ankündigen)").toEqual([]);
  }, { auto: true }],
  page: async ({ page }, use, info) => {
    // @logik-Tests laufen nur einmal (Projekt logik): wer eine Seite braucht, muss auf allen Geräten laufen
    if (info.project.name == "logik") throw new Error("Test mit Seite ist als @logik markiert – Markierung entfernen");
    await setup(page);
    await use(page);
  },
});

module.exports = { test, expect: base.expect, setup, login, openLogin, USER, teamsOffen, trainingOffen, kasseOffen, saisonAnlegen, erwarteDialog, naechsterDialog, ruhig };
