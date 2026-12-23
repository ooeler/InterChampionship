# InterChampionship

PWA der **UHC Flying Penguins** für die interne Inter-Herren-Meisterschaft: Spieltage, Anwesenheit, Pre-Game, Resultate, Skorer, Rangliste, Konzept – mit Login nur für eingeladene Mitglieder, Live-Sync zwischen allen Handys, Push-Nachrichten und Social-Media-Bild.

Alles läuft **kostenlos**: GitHub (Code, Tests, Hosting über GitHub Pages) + Supabase Free (Login, Datenbank, Push-Versand).

## Funktionen

| Bereich | Wer | Inhalt |
|---|---|---|
| ⚡ Spieltag | alle | „Meine Trainings“: selbst ab- und wieder anmelden; Resultat, Pre-Game, Startvorsprung, Anwesenheit (nächstes Training ist automatisch offen, Abmeldungen markiert), Tore/Assists, Ablauf Matchtag mit „x von y dabei“ |
| ⚽ Training | alle | Zuoberst „Meine Trainings“ (offen), danach „Übersicht pro Training“ und die übrigen Abschnitte (Benachrichtigungen, Team-Duell, Monatsübersicht) zugeklappt – Titel antippen öffnet. Ohne zugeordneten Spieler ist die Übersicht pro Training offen; Push-Nachrichten und „Details mit allen Namen“ öffnen den Zielabschnitt |
| 🏆 Rangliste | alle | Spielstand der laufenden Serie (bis Ende Dezember Winter-, danach Sommermeisterschaft), Spieltage, Anwesenheit, Skorer, Torschützen |
| 👥 Teams | Spielleitung & Captains | Teams, Spieler, Captain, Logos, Sponsor, Backup |
| 💰 Kasse (Strafenkasse) | alle Mitglieder; Kasse führen: Strafenchef & Spielleitung | Strafen erfassen (Strafenchef, Captains, Spielleitung; pro Training), offene und bezahlte Strafen mit Summen, eigene offene Strafen hervorgehoben, Statistik und Strafenkatalog. Strafenchef und Spielleitung markieren Strafen als bezahlt (Datum automatisch) und führen ein einfaches Kassenbuch (Ein- und Auszahlungen mit Bemerkung). Kassenstand = bezahlte Strafen + Einzahlungen − Auszahlungen; den Kassenstand (nur Summen) sehen alle Mitglieder, das Kassenbuch mit den einzelnen Buchungen nur Strafenchef und Spielleitung. Die Strafen eines Trainings zeigt zusätzlich Training → Übersicht pro Training (nur Anzeige) |
| ℹ️ Infos | alle | Verbesserungsvorschlag (→ GitHub-Issue) und das Inter-Herren-Konzept |
| Benutzer & Rollen | Spielleitung | Rolle und zugeordneten Spieler pro Konto setzen, Zusatzrollen Restaurant-Chef, Strafenchef und Trainer (Trainer bekommen die Mail an die Trainingsleitung in Kopie) |
| 📸 Social Media | Spielleitung | „Final Score“-Bild 1080×1080 aus den Daten + eigenen Fotos |
| 📣 Push | alle | 3 Tage vor dem Match Day und nach „Resultat melden“; Trainingsleitung direkt bei Abmeldeschluss (23 h vorher) mit der Anzahl Angemeldeter (zusätzlich zur Mail); wer sich am Trainingstag als verspätet meldet (bis 30 Min. vor Beginn), meldet das der Trainingsleitung und der Spielleitung; wer noch unsicher ist, bekommt 2,5 h vor dem Abmeldeschluss eine Erinnerung. Antippen öffnet direkt „Meine Trainings“ bzw. den Spieltag, auch bei offener App |
| Forfait | Spielleitung & Captains | Setzt 0 : 5 gemäss Konzept |

Beim Laden fliegt das Flying-Penguins-Logo ein (bei „Bewegung reduzieren“ im System ruhig).

Begrüssung: „Hallo Name!“, am Match Day „heute ist Match Day“, früh morgens „Hallo Frühaufsteher“, nach über 30 Tagen Pause „willkommen zurück“.

## Projektstruktur

```
app/                      Die PWA (wird so ausgeliefert)
  index.html              App
  sw.js                   Service Worker (offline, Push)
  config.js               Verbindungsdaten (beim Release automatisch erzeugt)
supabase/
  setup.sql               Tabellen, Rollen, Sicherheitsregeln
  cron.sql                Täglicher Match-Day-Check
  functions/notify/       Edge Function für Push-Nachrichten
tests/                    Playwright-Tests mit nachgebauter Datenbank (Android, iPhone, Desktop; reine Logiktests mit @logik nur einmal)
tests-e2e/                E2E-Ablauf gegen eine echte, lokale Supabase (im CI per Docker)
.github/                  Tests, Release-Deploy, Dependabot, CodeQL
```

## Einrichtung (einmalig)

### 1. Supabase

1. Auf [supabase.com](https://supabase.com) kostenloses Projekt anlegen (Region Zürich/Frankfurt).
2. **SQL Editor** → Inhalt von `supabase/setup.sql` einfügen → *Run*.
3. **Authentication → Sign In / Providers**:
   - *Allow new users to sign up* **ausschalten** (nur Eingeladene kommen rein – auch per Google/Microsoft).
   - Email: aktiv lassen.
   - Optional **Google** und/oder **Azure (Microsoft)** aktivieren (Client-ID/Secret aus Google Cloud Console bzw. Microsoft Entra; Anleitung direkt bei Supabase verlinkt).
4. **Authentication → URL Configuration**: *Site URL* und *Redirect URLs* = deine App-Adresse, z. B. `https://<github-name>.github.io/InterChampionship/`.
5. **Benutzer einladen**: in der App unter **Teams → Mitglied einladen** einen **Einladungslink** erstellen (optional mit Spieler und Rolle) und persönlich schicken, z. B. per WhatsApp. Der Link ist 7 Tage gültig und nur einmal verwendbar; die Person erstellt damit ihr Konto mit Mail und Passwort. Es braucht **keinen Mailversand**. Mit Google/Microsoft/GitHub kann sie sich danach mit derselben Mail-Adresse anmelden.
6. **E-Mail-Versand (optional)**: nur für „Passwort vergessen“ und die Mail an die Trainingsleitung nötig. Beides läuft über die Edge Functions mit denselben Secrets (SMTP, z. B. Mailomat, oder Brevo – siehe *Mail an die Trainingsleitung* unten), nicht über den Mailversand von Supabase Auth. Für „Passwort vergessen“ erzeugt die Function `passwort` den Link zum Zurücksetzen und verschickt ihn; er führt zur App-Adresse aus dem Secret `APP_URL` (optional, Standard `https://ooeler.github.io/InterChampionship/`; muss unter *Redirect URLs* stehen). Pro Adresse höchstens eine Mail in 10 Minuten, insgesamt höchstens 30 Anfragen pro Stunde.
7. Erste Spielleitung: unter **Authentication → Users → Add user** dein Konto anlegen (Mitglied wird automatisch nur, wer über einen Einladungslink kommt), dann im SQL Editor:
   ```sql
   insert into public.members (user_id, email, role)
   select id, email, 'admin' from auth.users where email = 'deine@adresse.ch'
   on conflict (user_id) do update set role = 'admin';
   ```
   Weitere Rollen und Spieler-Zuordnungen danach direkt in der App unter **Teams → Benutzer & Rollen**.

### 2. Push-Nachrichten

Die Schlüssel liegen in `.secrets/push.env` (nicht im Git!). Den Wert `VAPID_SUBJECT` auf eine echte Kontakt-Adresse ändern.

1. **Edge Functions → Secrets**: alle vier Werte aus `.secrets/push.env` eintragen.
2. `supabase/cron.sql` öffnen, `<PROJECT_REF>` und `<CRON_SECRET>` ersetzen, im SQL Editor ausführen (die Datei mit eingesetzten Werten nicht committen).
3. Hinweis iPhone: Push funktioniert erst, wenn die App über *Teilen → Zum Home-Bildschirm* installiert ist (ab iOS 16.4).

**Mail an die Trainingsleitung (optional):** Direkt bei Abmeldeschluss (23 h vor dem Training, meist am Vorabend) bekommt die eingeteilte Trainingsleitung eine Dankes-Mail mit der Anzahl Feldspieler und Torhüter über alle Teams (inkl. Gastspieler) und den Abmeldungen; in Kopie (CC) geht sie an alle mit der Zusatzrolle **Trainer** (vergibt die Spielleitung unter **Teams → Benutzer & Rollen**; jeder Trainer kann die Kopie unter **Teams → Trainer** für sich abschalten). Ohne Trainer gibt es keine Kopie. Dafür in [Brevo](https://www.brevo.com) unter *Senders, Domains & Dedicated IPs → Senders* die Absenderadresse verifizieren (Bestätigungsmail, keine DNS-Einträge nötig), unter *SMTP & API → API Keys* einen API-Schlüssel erstellen und in Supabase unter **Edge Functions → Secrets** eintragen:
- `BREVO_API_KEY` – der API-Schlüssel (nicht der SMTP-Schlüssel)
- `MAIL_FROM` – die in Brevo verifizierte Absenderadresse, z. B. `app@deine-domain.ch` oder `Herren Inter <app@deine-domain.ch>`

**Statt Brevo: SMTP, z. B. [Mailomat](https://mailomat.swiss) (Server in der Schweiz).** Im Mailomat-Konto die Absender-Domain per DNS-Eintrag verifizieren und SMTP-Zugangsdaten erstellen, dann in Supabase unter **Edge Functions → Secrets** eintragen:
- `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` – die SMTP-Zugangsdaten aus Mailomat
- `SMTP_PORT` – optional, Standard `465` (Supabase Edge Functions blockieren die Ports 25 und 587)
- `MAIL_FROM` – eine Adresse der verifizierten Domain, z. B. `Herren Inter <app@deine-domain.ch>`

Sind die drei SMTP-Werte gesetzt, geht jede Mail über SMTP, sonst über Brevo. Zurück zu Brevo: `SMTP_HOST` löschen.

Falls in Brevo unter *Security → Authorised IPs* die IP-Sperre aktiv ist, diese ausschalten: die Edge Functions haben wechselnde Adressen. Test: in der App **Teams → Mail und Benachrichtigung testen → ✉️ Test-Mail an mich**.

Ohne diese beiden Werte wird keine Mail verschickt (die App funktioniert trotzdem). Die Mail geht an die Adresse des Kontos, das dem Spieler zugeordnet ist (Teams → Benutzer & Rollen).

### 3. Verbesserungsvorschläge → GitHub-Issues

Im Tab **Infos** können alle Mitglieder Ideen und Fehler melden. Die Edge Function `feedback` speichert den Vorschlag in Supabase; der GitHub-Ablauf **„Vorschläge → Issues“** legt daraus alle 10 Minuten ein Issue an (Labels `verbesserung` bzw. `fehler` + `aus-der-app`, max. 5 pro Person und Tag, keine Mail-Adressen). In der App erscheint unter „Meine Vorschläge“ der Status mit Link zum Issue.

Es wird **kein persönliches GitHub-Token** benötigt – der Ablauf nutzt den eingebauten Token von GitHub Actions. Voraussetzung ist nur das Secret `SUPABASE_CRON_SECRET` (siehe unten).

### 4. Login mit Google, Microsoft oder GitHub (optional)

Die App zeigt die Knöpfe, sobald der Anbieter in Supabase aktiv und in der GitHub-Variable `OAUTH_PROVIDERS` eingetragen ist (z. B. `google,azure,github`). Auch per Anbieter kommen nur **eingeladene** Adressen rein.

Callback-URL für alle Anbieter: `https://bxzywtpddgtfgghyiduf.supabase.co/auth/v1/callback`

| Anbieter | Wo erstellen | In Supabase eintragen |
|---|---|---|
| Google | Google Cloud Console → APIs & Services → Credentials → OAuth-Client-ID (Web) | Authentication → Providers → Google: Client ID + Secret |
| Microsoft | Microsoft Entra → App-Registrierungen → Neue Registrierung, Secret unter „Certificates & secrets“ | Providers → Azure: Client ID, Secret, URL `https://login.microsoftonline.com/common` |
| GitHub | GitHub → Settings → Developer settings → OAuth Apps → New | Providers → GitHub: Client ID + Secret |

### Sicherheit

- Passwörter verwaltet ausschliesslich Supabase (gehasht); die App sieht sie nie.
- Freie Registrierung ist aus, Zugriff nur über Einladungen; Daten sind durch Row Level Security geschützt.
- Die ausgelieferte App hat eine **Content-Security-Policy** mit Prüfsummen (`scripts/build.mjs`): nur der eigene Code läuft, Verbindungen nur zu Supabase. Bilddaten werden vor der Anzeige geprüft.
- Empfohlen in Supabase → Authentication: *Secure password change* an, Passwortanforderungen „Buchstaben und Ziffern“, optional Zwei-Faktor (TOTP).

### 5. GitHub

1. Repository `InterChampionship` anlegen und den Code pushen.
2. **Settings → Pages** → *Source: GitHub Actions*.
3. **Settings → Secrets and variables → Actions**
   - *Variables*: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_PROJECT_REF`, `VAPID_PUBLIC_KEY`, optional `OAUTH_PROVIDERS` (z. B. `google,azure`)
   - *Secrets*: `SUPABASE_ACCESS_TOKEN` (Supabase → Account → Access Tokens)
4. **Settings → Code security**: *Dependabot alerts* und *Dependabot security updates* einschalten, *CodeQL* läuft über den Workflow.
   **Settings → Actions → General → Workflow permissions**: *Allow GitHub Actions to create and approve pull requests* einschalten (für Komponenten-Updates).
   Optional, damit Komponenten-Updates ohne Freigabe von Hand geprüft und gemergt werden: eine eigene GitHub App mit den Secrets `KOMPONENTEN_APP_CLIENT_ID`, `KOMPONENTEN_APP_KEY` und der Variable `KOMPONENTEN_APP_SLUG` (Anleitung in `SECURITY.md`, *GitHub App für Komponenten-Updates*).
5. Optional **Settings → Environments → github-pages → Required reviewers**: dich eintragen, dann fragt GitHub vor jedem Deploy zusätzlich nach.

### 6. Vollsicherung auf den eigenen Rechner

Die Datensicherung in der App umfasst nur die Saison-Daten. Die Vollsicherung holt alles auf den eigenen Rechner: Konten mit Passwort-Hashes, Rollen, Saison-Daten, Strafen, Hall und Gründe. Die Datei ist verschlüsselt und gehört nie ins Repository.

Einmalig die PostgreSQL-Werkzeuge installieren (Version wie die Datenbank oder neuer):

```bash
winget install PostgreSQL.PostgreSQL.17
```

Sichern in Git Bash. Das Skript fragt nach der Datenbank-Adresse (Supabase → Connect → Session pooler) und einem Passwort, das du im Passwort-Manager ablegst:

```bash
bash scripts/vollsicherung.sh
```

Wiederherstellen: neues Supabase-Projekt anlegen, die Variablen in GitHub anpassen und einen Release starten, damit Schema und Funktionen stehen. Dann die Daten zurückspielen. Das ersetzt alle Daten dieser Datenbank, die Passwörter bleiben gültig:

```bash
bash scripts/wiederherstellung.sh ~/Herren-Inter-Sicherung/vollsicherung-JJJJ-MM-TT.sql.gpg
```

Der Ablauf **Vollsicherung Probe** prüft beides monatlich mit Testdaten und meldet sich danach mit dem alten Passwort an.

## Ablauf im Alltag

- **Jeder Push / Pull Request** → alle Tests laufen (Android-, iPhone- und Desktop-Browser) + CodeQL-Sicherheitsscan.
- **Sicherheitspatches gehen automatisch live**: Dependabot prüft täglich die Pakete. Bei einer Sicherheitslücke erstellt er einen Pull Request, die Tests laufen, danach wird **automatisch gemergt und deployt**. Normale Versions-Updates der Pakete sind bei Dependabot abgeschaltet; Updates der GitHub Actions werden gemergt, aber nicht deployt.
- **Komponenten-Updates**: Der Workflow *Komponenten-Updates* prüft täglich `package.json`, die `npm:`-Imports der Edge Functions und die CI-Images (`.github/container-images.json`) auf bekannte Lücken und aktualisiert sie sofort; montags kommen zusätzlich neue Versionen, die mindestens 7 Tage alt sind. Patch/Minor-Updates werden nach grünen Prüfungen automatisch gemergt (und bei App/Functions deployt), Major-Updates bleiben als PR mit dem Label `manuell-pruefen` offen. Regeln: `SECURITY.md`.
- **Visueller Vergleich**: In jedem Pull Request fotografiert der Job *test / visuell* die wichtigsten Ansichten (öffentlich, Login, Spieler und Spielleitung; hell und dunkel; Android und Desktop) zuerst im Stand von `main` und dann im Stand des PRs und vergleicht die Bilder (`tests/visuell.spec.js`). Referenzbilder liegen nicht im Repo. Abweichungen erscheinen als Warnung mit Diff-Bildern (Artefakt `visuell-abweichungen`); bei Abhängigkeits-Updates (`fix/abhaengigkeiten-…`, `dependabot/…`) wird dann nicht automatisch gemergt – nach Sichtung der Bilder von Hand mergen.
- **Alles andere geht nur mit deinem Go live**: Auf GitHub → *Releases → Draft a new release* → Version (z. B. `v1.0.0`) → **Publish**. Dann laufen die Tests nochmals, danach werden App und Edge Function deployt.
- **Wartungsseite während des Updates**: Der Release-Workflow schaltet vor den Migrationen `public.app_status.maintenance` ein. Offene Apps zeigen dann „Update wird eingespielt“ und speichern nichts. Danach schaltet er sie wieder aus, auch wenn ein Schritt fehlschlägt, und die Apps laden die neue Version von selbst. Falls sie doch einmal hängen bleibt: im Supabase SQL Editor `update public.app_status set maintenance = false;`
- **Mailvorlagen**: Die Texte der Supabase-Mails liegen deutsch in `supabase/mail-vorlagen.json`. Der Release-Workflow spielt sie bei jedem Deployment ein. Die App selbst verschickt keine Mails über Supabase Auth; die Vorlagen gelten nur für Mails, die jemand im Supabase-Dashboard auslöst. Den Text der Passwort-Mail aus der App enthält `supabase/functions/passwort/logic.mjs`.

## UI-Test durch einen Agenten

Der Claude-Code-Agent `ui-tester` (`.claude/agents/ui-tester.md`) prüft die App als Black Box: Er hat nur Browser-Werkzeuge, keinen Zugriff auf den Code, und testet anhand der Use Cases in seiner Definition. Vorher die Demo mit Test-Backend starten (`npm run ui-test`, http://localhost:4174). Echte Daten werden dabei nicht berührt. Neue Funktionen bitte dort bei den Use Cases ergänzen.

## Lokal entwickeln

Voraussetzung: [Node.js](https://nodejs.org) 20+.

```bash
npm install
npx playwright install
npm test          # alle Tests (nachgebaute Datenbank)
npm run test:e2e  # E2E gegen lokale Supabase (braucht Docker, siehe playwright.e2e.config.js)
npm run test:ui   # Tests interaktiv
npx playwright test -c playwright.visuell.config.js --update-snapshots=all  # Referenzbilder (visuell-referenz/, nicht im Repo)
VISUELL_MODUS=vergleich npx playwright test -c playwright.visuell.config.js  # nach einer Änderung damit vergleichen
npm start         # App unter http://localhost:4173 (config.js mit Supabase-Werten füllen)
```

Die Tests nutzen eine Supabase-Simulation (`tests/mock-supabase.js`) – es werden nie echte Daten verändert.

## Später: echte App im Store

Die PWA lässt sich mit [Capacitor](https://capacitorjs.com) in eine Android- und iOS-App verpacken; der Code in `app/` bleibt dabei gleich. (iOS braucht einen Mac und das Apple-Developer-Programm, CHF ~99/Jahr.)

## Styleguide

Farben und Schriften folgen dem bisherigen Auftritt (Rot `#B9001B`, Schwarz, Oswald, „Let's Fly“). Sobald der offizielle Styleguide der UHC Flying Penguins vorliegt, werden die Werte im `<style>`-Block von `app/index.html` und in `drawSM()` (Social-Media-Bild) angepasst.
