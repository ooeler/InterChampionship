// Prüft die GitHub-Abläufe auf Fehler, die schon einmal ein Release verhindert haben.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const wf = (n) => fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", n), "utf8");

test("Release: Supabase CLI ist auf eine getestete Version fixiert", { tag: "@logik" }, () => {
  expect(wf("release.yml")).toMatch(/supabase\/setup-cli@[0-9a-f]{40} # v\d+\s+with:\s+version: \d+\.\d+\.\d+/);
});

test("Release: Migrations-Abfrage versteht beide JSON-Formate der CLI", { tag: "@logik" }, () => {
  const y = wf("release.yml");
  // v1.1.0 scheiterte an `.rows[0].c`, weil die CLI in GitHub Actions eine Liste liefert
  expect(y).toContain(`jq -r 'if type == "array" then .[0].c else .rows[0].c end'`);
  expect(y).toContain("--agent no");
});

test("Release: Reihenfolge Backup → Migrationen → Functions → App", { tag: "@logik" }, () => {
  const y = wf("release.yml");
  const i = ["name: Backup vor dem Deployment", "name: Datenbank-Migrationen", "name: Edge Functions", "needs: backend"].map((s) => y.indexOf(s));
  expect(i.every((x) => x > 0)).toBe(true);
  expect([...i].sort((a, b) => a - b)).toEqual(i);
});

test("Auto-Merge: keine Entwürfe und keine Forks", { tag: "@logik" }, () => {
  const y = wf("auto-merge.yml");
  expect(y).toContain("github.event.pull_request.draft == false");
  expect(y).toContain("github.event.pull_request.head.repo.full_name == github.repository");
});

test("Tests als Unterablauf brauchen keine Schreibrechte", { tag: "@logik" }, () => {
  // v1.0.0 scheiterte, weil ein Job in ci.yml Schreibrechte verlangte
  expect(wf("ci.yml")).not.toMatch(/:\s*write/);
});

test("Release: Backup per SQL, ohne Abhängigkeit von Edge Functions", { tag: "@logik" }, () => {
  const y = wf("release.yml");
  // v1.1.1 scheiterte, weil das Backup über eine Funktion lief, die selbst einen Fehler hatte
  expect(y).not.toContain("functions/v1/ops");
  expect(y).toContain("insert into public.league_state_history");
  // in Bash muss $$ escaped sein, sonst wird es zur Prozessnummer
  expect(y).not.toMatch(/"do \$\$/);
  expect(y).toContain(String.raw`"do \$\$`);
});

test("Release: Funktionstest der Datenbank nach den Migrationen", { tag: "@logik" }, () => {
  const y = wf("release.yml");
  expect(y.indexOf("name: Funktionstest Datenbank")).toBeGreaterThan(y.indexOf("name: Datenbank-Migrationen"));
  expect(y).toContain("perform public.snapshot_league('Funktionstest')");
});

test("SQL: Parameter, die wie Spalten heissen, sind eindeutig aufgelöst", { tag: "@logik" }, () => {
  const dir = path.join(__dirname, "..", "supabase", "migrations");
  const last = {};
  for (const f of fs.readdirSync(dir).sort()) {
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of sql.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)[\s\S]*?\$\$([\s\S]*?)end \$\$/g)) last[m[1]] = { params: m[2], body: m[3], f };
  }
  // snapshot_league hat den Parameter "reason" wie die Spalte league_state_history.reason
  expect(last.snapshot_league.f).toBe("20261029_04_fix_snapshot.sql");
  expect(last.snapshot_league.body).toContain("#variable_conflict use_column");
});

test("Auto-Merge: Entwurfs-Läufe brechen echte Läufe nicht ab", { tag: "@logik" }, () => {
  // bei #6 brach ein übersprungener Entwurfs-Lauf den echten Lauf nach "ready for review" ab
  expect(wf("auto-merge.yml")).toContain("group: auto-merge-${{ github.event.pull_request.number }}-${{ github.event.pull_request.draft }}");
});

test("Vollsicherung: nur lokal und verschlüsselt, Probe nur mit Testdaten", { tag: "@logik" }, () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "scripts", "vollsicherung.sh"), "utf8");
  expect(s).toContain("--symmetric --cipher-algo AES256");
  expect(s).toContain("--schema=auth");
  expect(s).toContain("trap");
  expect(fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8")).toContain("*.sql.gpg");
  expect(wf("vollsicherung-probe.yml")).not.toMatch(/secrets.|--linked|upload-artifact/); // nie gegen Produktion, keine Daten ins Repository
});

// ---- Release: Tests nur überspringen, wenn der Stand belegt geprüft ist; Deploy nur von main/v* ----
// Kleiner Leser für die Job-Ebene von release.yml (ohne YAML-Bibliothek): Jobs, Schlüssel der Job-Ebene, Blöcke.
function relJobs(datei = "release.yml") {
  const L = wf(datei).replace(/\r/g, "").split("\n");
  const J = {};
  let cur = null;
  for (const l of L.slice(L.indexOf("jobs:") + 1)) {
    const m = l.match(/^  ([\w-]+):\s*$/);
    if (m) { cur = J[m[1]] = []; continue; }
    if (/^\S/.test(l)) break;
    if (cur) cur.push(l);
  }
  return Object.fromEntries(Object.entries(J).map(([k, v]) => [k, v.join("\n")]));
}
const jobKey = (job, k) => ((job.match(new RegExp("^    " + k + ":(.*)$", "m")) || [])[1] || "").trim();
// Zeilen eines Blocks (z. B. "    env:" oder "        run: |") bis zur nächsten Zeile mit gleicher oder kleinerer Einrückung
function block(text, head) {
  const L = text.split("\n"), i = L.findIndex((l) => l.trimEnd() === head);
  if (i < 0) return null;
  const ind = head.length - head.trimStart().length, R = [];
  for (const l of L.slice(i + 1)) {
    if (l.trim() && l.length - l.trimStart().length <= ind) break;
    R.push(l);
  }
  return R;
}
// `if:`-Ausdruck in die mit && verbundenen Teile der obersten Ebene zerlegen (Klammern zählen)
function konjunktionen(expr) {
  const T = [];
  let d = 0, s = "";
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c == "(") d++;
    if (c == ")") d--;
    if (d == 0 && expr.startsWith("&&", i)) { T.push(s.trim()); s = ""; i++; continue; }
    s += c;
  }
  T.push(s.trim());
  return T.map((t) => t.replace(/\s+/g, " "));
}
const NUR_MAIN = "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/v'))";

test("Release: Deploy-Jobs nur von main oder Tags v*, Backend nur nach grünen oder belegt übersprungenen Tests", { tag: "@logik" }, () => {
  const J = relJobs();
  expect(Object.keys(J)).toEqual(["pruefen", "test", "backend", "pages", "wartung-aus"]);
  for (const j of ["backend", "pages", "wartung-aus"]) {
    const k = konjunktionen(jobKey(J[j], "if"));
    expect(k, j).toContain(NUR_MAIN);
    expect(k.filter((t) => !t.startsWith("(")).join(" "), j + ": kein || auf oberster Ebene").not.toContain("||");
  }
  // Tests laufen, ausser pruefen belegt den Stand als geprüft
  expect(jobKey(J.test, "needs")).toBe("pruefen");
  expect(jobKey(J.test, "if")).toBe("needs.pruefen.outputs.tests == 'ja'");
  // Backend: braucht pruefen und test; weiter nur bei grünen Tests oder übersprungenen Tests mit tests=nein
  expect(jobKey(J.backend, "needs")).toBe("[pruefen, test]");
  expect(konjunktionen(jobKey(J.backend, "if")).sort()).toEqual([
    "(needs.test.result == 'success' || (needs.test.result == 'skipped' && needs.pruefen.outputs.tests == 'nein'))",
    NUR_MAIN, "always()", "needs.pruefen.result == 'success'"].sort());
  expect(jobKey(J.pages, "needs")).toBe("backend");
  expect(konjunktionen(jobKey(J.pages, "if"))).toContain("needs.backend.result == 'success'");
  expect(jobKey(J["wartung-aus"], "needs")).toBe("[backend, pages]");
  expect(konjunktionen(jobKey(J["wartung-aus"], "if"))).toContain("needs.backend.result != 'skipped'");
  // Environment production (Branch-Policy auf GitHub) für alles, was Supabase-Secrets braucht
  expect(jobKey(J.backend, "environment")).toBe("production");
  expect(jobKey(J["wartung-aus"], "environment")).toBe("production");
  // Secrets nur in Schritten (env eines Steps), nie im Job-env und nie direkt im Skript
  for (const [n, j] of Object.entries(J)) {
    expect((block(j, "    env:") || []).filter((l) => l.includes("secrets.")), n + ": Secret im Job-env").toEqual([]);
    for (const l of j.split("\n").filter((l) => l.includes("secrets."))) {
      expect(l, n).toMatch(/^ {10}[A-Z_]+: \$\{\{ secrets\.[A-Z_]+ \}\}$/);
    }
  }
});

// Das Skript von "pruefen" läuft mit nachgebauten git/gh/jq: Nur wenn alles belegt ist, steht tests=nein.
// Unabhängig vom Gerät: läuft nur im Projekt logik (bash-Aufrufe sind unter Windows langsam).
test("Release: pruefen setzt tests=nein nur bei gleichem Tree, gemergtem PR und grünen Pflicht-Jobs", { tag: "@logik" }, () => {
  test.setTimeout(180_000);
  const { spawnSync } = require("child_process");
  const os = require("os");
  const run = block(relJobs().pruefen, "        run: |");
  expect(run && run.length).toBeGreaterThan(10);
  const skript = run.map((l) => l.slice(10)).join("\n");
  // Attrappen: git liefert den Tree, gh antwortet je nach API-Pfad aus T_*-Variablen (und protokolliert), jq prüft nur die Job-Liste
  const stubs = [
    'git() { echo "$T_BAUM"; }',
    'gh() {',
    '  echo "gh $*" >> "$T_LOG"',
    '  local p="${2#repos/$GITHUB_REPOSITORY/}"',
    '  case "$p" in',
    '    compare/*) [ "$T_STATUS" = "fehler" ] && return 1; echo "$T_STATUS" ;;',
    '    commits/*/pulls) echo "$T_MC" ;;',
    '    commits/*) echo "$T_MTREE" ;;',
    '    "actions/runs?"*) for r in $T_RUNS; do echo "$r"; done ;;',
    '    actions/runs/*/jobs*) local id="${p#actions/runs/}"; id="${id%%/*}"; local v="T_JOBS_$id"; echo "${!v}" ;;',
    '    *) return 1 ;;',
    '  esac',
    '}',
    'jq() { [ "$1 $2 $3 $5" = \'-e --arg j any(.[]; . == $j)\' ] || return 2; grep -qF "\\"$4\\""; }',
    '',
  ].join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pruefen-"));
  const baum = "a".repeat(40), kopf = "b".repeat(40), merge = "c".repeat(40);
  const PFLICHT = ["test / test", "test / e2e", "test / security", "codeql / analyze (javascript-typescript)"];
  const gut = { GETESTET: baum, KOPF: kopf, T_BAUM: baum, T_STATUS: "identical", T_MC: merge, T_MTREE: baum, T_RUNS: "11", T_JOBS_11: JSON.stringify(PFLICHT) };
  let n = 0;
  const lauf = (anders) => {
    const out = path.join(dir, "out" + ++n), log = path.join(dir, "log" + n);
    fs.writeFileSync(out, "");
    const r = spawnSync("bash", ["-c", stubs + skript], {
      env: { ...process.env, ...gut, ...anders, GITHUB_OUTPUT: out, T_LOG: log, GITHUB_REPOSITORY: "ooeler/InterChampionship", GITHUB_SHA: merge },
      encoding: "utf8",
    });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    expect(r.status, r.stderr).toBe(0);
    const t = fs.readFileSync(out, "utf8").split("\n").filter((l) => l.startsWith("tests="));
    expect(t, "genau eine Ausgabe tests=").toHaveLength(1);
    return { tests: t[0].slice(6), log: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "", stdout: r.stdout };
  };
  try {
    const ok = lauf({});
    expect(ok.tests, ok.stdout).toBe("nein");
    // die API-Abfragen prüfen den richtigen PR und den richtigen Workflow
    expect(ok.log).toContain("compare/main..." + merge);
    expect(ok.log).toContain(`select(.merged_at != null and .base.ref == "main" and .head.sha == "${kopf}")`);
    expect(ok.log).toContain(`actions/runs?head_sha=${kopf}&event=pull_request`);
    expect(ok.log).toContain(`select(.path == ".github/workflows/auto-merge.yml" and .head_repository.full_name == "ooeler/InterChampionship")`);
    expect(lauf({ T_STATUS: "behind" }).tests).toBe("nein");
    expect(lauf({ T_RUNS: "10 11", T_JOBS_10: JSON.stringify(PFLICHT.slice(1)) }).tests).toBe("nein"); // ein anderer Lauf war ganz grün
    const faelle = {
      "kein Tree": { GETESTET: "" },
      "Tree kein Hash": { GETESTET: "x" + baum.slice(1) },
      "anderer Tree": { GETESTET: "d".repeat(40) },
      "kein Kopf": { KOPF: "" },
      "Kopf kein Hash": { KOPF: kopf + "0" },
      "Vergleich fehlgeschlagen": { T_STATUS: "fehler" },
      "nicht auf main": { T_STATUS: "ahead" },
      "abgezweigt": { T_STATUS: "diverged" },
      "kein gemergter PR": { T_MC: "" },
      "Merge mit anderem Tree": { T_MTREE: "e".repeat(40) },
      "kein Lauf": { T_RUNS: "" },
      "Lauf ohne Jobs": { T_JOBS_11: "" },
      ...Object.fromEntries(PFLICHT.map((j) => ["rot: " + j, { T_JOBS_11: JSON.stringify(PFLICHT.filter((x) => x != j)) }])),
    };
    for (const [name, a] of Object.entries(faelle)) expect(lauf(a).tests, name).toBe("ja");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Auto-Merge: Dependabot-Updates von GitHub Actions nur nach der Regelprüfung ----
// Schritte eines Jobs (Zeilen ab "      - " bis zum nächsten Schritt)
function schritte(job) {
  const S = [];
  for (const l of job.split("\n")) {
    if (/^ {6}- /.test(l)) S.push([l]);
    else if (S.length && (l.startsWith("        ") || !l.trim())) S[S.length - 1].push(l);
    else if (S.length && /^ {0,5}\S/.test(l)) break;
  }
  return S.map((z) => z.join("\n"));
}
const schrittName = (s) => (s.match(/name: (.*)/) || [])[1] || (s.match(/uses: (\S+)/) || [])[1];

test("Auto-Merge: Regelprüfung mit Leserechten, Skript vom Basis-Stand, GH_TOKEN nur in schreibenden Schritten", { tag: "@logik" }, () => {
  const y = wf("auto-merge.yml");
  expect(y).toMatch(/^permissions:\n  contents: read\n\n/m);
  const J = relJobs("auto-merge.yml");
  expect(Object.keys(J)).toEqual(["test", "codeql", "meta", "regeln", "merge"]);
  // regeln: nur lesen, nach grünen Tests und CodeQL
  expect(jobKey(J.regeln, "needs")).toBe("[test, codeql, meta]");
  expect(block(J.regeln, "    permissions:").filter((l) => l.trim())).toEqual(["      contents: read", "      pull-requests: read", "      actions: read"]);
  expect(J.regeln).not.toContain("secrets.");
  const R = schritte(J.regeln);
  expect(R).toHaveLength(5);
  for (const s of R.slice(0, 2)) expect(s).toContain("if: needs.meta.outputs.eco == 'github_actions'");
  // Komponenten-Updates: eigene Schritte nur für fix/abhaengigkeiten-…, Skript von main, Major nie freigegeben
  const K = R.slice(2);
  for (const s of K) expect(s).toContain("if: startsWith(github.event.pull_request.head.ref, 'fix/abhaengigkeiten-')");
  expect(K[0]).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v\d+/);
  expect(K[0]).toContain("ref: main");
  expect(K[0]).toContain("fetch-depth: 0");
  expect(K[0]).toContain("persist-credentials: false");
  expect(K[1]).toMatch(/uses: actions\/setup-node@[0-9a-f]{40} # v\d+/);
  expect(K[2]).toContain("id: komponenten");
  expect(K[2]).toContain("run: node scripts/komponenten-updates.mjs regeln");
  for (const k of ["GH_TOKEN: ${{ github.token }}", "PR: ${{ github.event.pull_request.number }}", "KOPF: ${{ github.event.pull_request.head.sha }}", "REF: ${{ github.event.pull_request.head.ref }}", 'FREIGABE: "false"']) expect(K[2]).toContain(k);
  expect(K[2]).not.toContain("AUSLOESER");
  const aus = block(J.regeln, "    outputs:").join("\n");
  expect(aus).toContain("komponenten: ${{ steps.komponenten.outputs.ergebnis }}");
  expect(aus).toContain("komponenten_release: ${{ steps.komponenten.outputs.release }}");
  expect(R[0]).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v\d+/);
  expect(R[0]).toContain("ref: ${{ github.event.pull_request.base.sha }}"); // nicht der Stand aus dem PR
  expect(R[0]).toContain("persist-credentials: false");
  expect(R[1]).toContain("run: node scripts/actions-update-pruefen.mjs");
  expect(R[1]).toContain("GH_TOKEN: ${{ github.token }}");
  for (const k of ["AKTEUR: ${{ github.actor }}", "OEKOSYSTEM: ${{ needs.meta.outputs.eco }}", "UPDATE_TYP: ${{ needs.meta.outputs.upd }}", "KOPF: ${{ github.event.pull_request.head.sha }}"]) expect(R[1]).toContain(k);
  expect(jobKey(J.regeln, "outputs") + block(J.regeln, "    outputs:").join("\n")).toContain("ergebnis: ${{ steps.pruefen.outputs.ergebnis }}");
  // merge wartet auf regeln; GH_TOKEN nur in den Schritten, die schreiben, nie im Job-env
  expect(jobKey(J.merge, "needs").replace(/ #.*/, "")).toBe("[test, codeql, meta, regeln]");
  expect(block(J.merge, "    env:").join("\n")).not.toContain("GH_TOKEN");
  const M = schritte(J.merge);
  expect(M.map(schrittName)).toEqual(["Art der Änderung bestimmen", "Mergen", "Hinweis bei Actions-Update hinter main", "Release erstellen und deployen"]);
  expect(M.filter((s) => s.includes("GH_TOKEN")).map(schrittName)).toEqual(["Mergen", "Hinweis bei Actions-Update hinter main", "Release erstellen und deployen"]);
  expect(M[1]).toContain(`gh pr merge "$PR" --repo "$GITHUB_REPOSITORY" --rebase --delete-branch --match-head-commit "$KOPF"`);
  expect(M[1]).toContain("if: steps.kind.outputs.merge == 'true'");
  expect(M[2]).toContain("if: steps.kind.outputs.hinter == 'true'");
  expect(M[3]).toContain("if: steps.kind.outputs.merge == 'true' && steps.kind.outputs.bump != 'none'");
});

// Erwarteter Autor je Branch (für Tests, die nicht den Autor prüfen)
const BESITZER = "ooeler";
const erwarteterAutor = (b) => (b.startsWith("dependabot/") ? "dependabot[bot]" : b.startsWith("fix/abhaengigkeiten-") ? "github-actions[bot]" : BESITZER);

// Das Skript "Art der Änderung bestimmen" mit verschiedenen Branches und Ergebnissen der Regelprüfung
test("Auto-Merge: Actions-Updates nur bei Regelprüfung ok, ohne Release; hinter main kein Merge", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const run = block(schritte(relJobs("auto-merge.yml").merge)[0], "        run: |");
  const skript = run.map((l) => l.slice(10)).join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kind-"));
  let n = 0;
  const art = (BRANCH, ECO = "", REGELN = "", K = {}) => {
    const out = path.join(dir, "o" + ++n);
    fs.writeFileSync(out, "");
    const env = { ...process.env, BRANCH, ECO, REGELN, KOMPONENTEN: K.ergebnis || "", KOMPONENTEN_RELEASE: K.release || "", MANUELL: K.manuell ?? "false", AUTOR: erwarteterAutor(BRANCH), BESITZER, APP_SLUG: "", GITHUB_OUTPUT: out };
    const r = spawnSync("bash", ["-c", skript], { env, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    expect(r.status, r.stderr).toBe(0);
    return Object.fromEntries(fs.readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=")));
  };
  try {
    const A = "dependabot/github_actions/actions-abc";
    expect(art(A, "github_actions", "ok")).toEqual({ bump: "none", merge: "true", hinter: "false" });
    expect(art(A, "github_actions", "hinter-main")).toEqual({ bump: "none", merge: "false", hinter: "true" });
    for (const r of ["abgelehnt", "", "OK", "ok "]) expect(art(A, "github_actions", r).merge, r).toBe("false");
    expect(art(A, "", "ok").merge).toBe("false"); // keine Metadaten (z. B. jemand anderes hat gepusht)
    expect(art("dependabot/npm_and_yarn/x", "npm_and_yarn")).toEqual({ bump: "patch", merge: "true", hinter: "false" });
    expect(art("dependabot/docker/x", "docker", "ok").merge).toBe("false");
    expect(art("feature/x")).toEqual({ bump: "minor", merge: "true", hinter: "false" });
    expect(art("ci/x", "", "abgelehnt")).toEqual({ bump: "none", merge: "true", hinter: "false" });
    // Ein von einer Person erstellter fix/-PR wie bisher: Merge mit Patch-Release, Komponenten-Ergebnis spielt keine Rolle
    expect(art("fix/tippfehler")).toEqual({ bump: "patch", merge: "true", hinter: "false" });
    expect(art("fix/abhaengigkeit-anzeige", "", "", { ergebnis: "abgelehnt" })).toEqual({ bump: "patch", merge: "true", hinter: "false" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Komponenten-Updates (fix/abhaengigkeiten-…) laufen nur über auto-merge.yml und nur mit Regelprüfung ok; Major nie
test("Auto-Merge: Komponenten-Updates nur bei Regelprüfung ok, Release nur bei App/Functions, Major nie", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const M = schritte(relJobs("auto-merge.yml").merge);
  const env = block(M[0], "        env:").join("\n");
  expect(env).toContain("KOMPONENTEN: ${{ needs.regeln.outputs.komponenten }}");
  expect(env).toContain("KOMPONENTEN_RELEASE: ${{ needs.regeln.outputs.komponenten_release }}");
  expect(env).toContain("MANUELL: ${{ contains(github.event.pull_request.labels.*.name, 'manuell-pruefen') }}");
  const skript = block(M[0], "        run: |").map((l) => l.slice(10)).join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "komp-"));
  let n = 0;
  const art = (BRANCH, KOMPONENTEN = "", KOMPONENTEN_RELEASE = "", MANUELL = "false", REGELN = "") => {
    const out = path.join(dir, "o" + ++n);
    fs.writeFileSync(out, "");
    const e = { ...process.env, BRANCH, ECO: "", REGELN, KOMPONENTEN, KOMPONENTEN_RELEASE, AUTOR: erwarteterAutor(BRANCH), BESITZER, APP_SLUG: "", GITHUB_OUTPUT: out };
    if (MANUELL !== null) e.MANUELL = MANUELL; else delete e.MANUELL;
    const r = spawnSync("bash", ["-c", skript], { env: e, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    expect(r.status, r.stderr).toBe(0);
    return Object.fromEntries(fs.readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=")));
  };
  try {
    const P = "fix/abhaengigkeiten-2026-11-16", MAJ = "fix/abhaengigkeiten-major-2026-11-16";
    expect(art(P, "ok", "ja")).toEqual({ bump: "patch", merge: "true", hinter: "false" });
    expect(art(P, "ok", "nein")).toEqual({ bump: "none", merge: "true", hinter: "false" }); // nur Entwicklungswerkzeuge
    expect(art(P, "ok", "")).toEqual({ bump: "none", merge: "true", hinter: "false" });
    for (const k of ["abgelehnt", "hinter-main", "", "OK", "ok "]) expect(art(P, k, "ja").merge, k).toBe("false");
    expect(art(P, "", "", "false", "ok").merge).toBe("false"); // Ergebnis der Actions-Prüfung zählt hier nicht
    // Major: weder über den Branch noch mit Label manuell-pruefen, auch nicht bei (unmöglichem) ok
    expect(art(MAJ, "ok", "ja")).toEqual({ bump: "none", merge: "false", hinter: "false" });
    expect(art(P, "ok", "ja", "true")).toEqual({ bump: "none", merge: "false", hinter: "false" });
    expect(art(P, "ok", "ja", null).merge).toBe("false"); // Label-Angabe fehlt → kein Merge
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Dependabot: Actions-Updates mit 7 Tagen Wartezeit", { tag: "@logik" }, () => {
  const d = fs.readFileSync(path.join(__dirname, "..", ".github", "dependabot.yml"), "utf8").replace(/\r/g, "");
  expect(d).toMatch(/- package-ecosystem: github-actions\n(    .*\n)*    cooldown:\n      default-days: 7\n/);
});

// Die Testteile in ci.yml decken jedes Playwright-Projekt genau einmal und vollständig ab
test("Tests: jedes Projekt läuft in genau einer Gruppe, jede Gruppe vollständig aufgeteilt", { tag: "@logik" }, () => {
  const ci = wf("ci.yml").replace(/\r/g, "");
  const teile = [...ci.matchAll(/- \{ teil: (\d+), projekte: "([^"]*)", shard: (\d+)\/(\d+) \}/g)]
    .map(([, teil, p, n, von]) => ({ teil: +teil, projekte: [...p.matchAll(/--project=(\S+)/g)].map((x) => x[1]).sort().join(" "), n: +n, von: +von }));
  expect(teile.length).toBeGreaterThan(1);
  expect(ci).toContain(`name: test (Teil \${{ matrix.teil }}/${teile.length})`);
  expect(teile.map((t) => t.teil)).toEqual(teile.map((_, i) => i + 1));
  expect(ci).toMatch(/PROJEKTE: \$\{\{ matrix\.projekte \}\}\n\s+SHARD: \$\{\{ matrix\.shard \}\}\n\s+run: npx playwright test \$PROJEKTE --shard="\$SHARD"\n/);
  const gruppen = {};
  for (const t of teile) (gruppen[t.projekte] ??= []).push(t);
  for (const [g, L] of Object.entries(gruppen)) {
    expect(L.map((t) => `${t.n}/${t.von}`), g).toEqual(L.map((_, i) => `${i + 1}/${L.length}`));
  }
  const inCi = Object.keys(gruppen).flatMap((g) => g.split(" ")).sort();
  const konfiguriert = require("../playwright.config.js").projects.map((p) => p.name).sort();
  expect(inCi).toEqual(konfiguriert); // jedes Projekt genau einmal, keines vergessen
  // Der Pflicht-Check heisst weiterhin "test" und sammelt alle Teile ein
  expect(ci).toMatch(/\n  test:\n    # Sammelt die \d+ Teile[^\n]*\n    needs: shard\n    if: always\(\)\n/);
});

// ---- Komponenten-Updates: npm-Pakete, Function-Imports und CI-Images ausserhalb von Dependabot ----
const usesShas = (y) => [...y.matchAll(/uses: ([^\s.][^\s@]*)@([0-9a-f]{40}) # (v\d+)/g)].map((m) => `${m[1]}@${m[2]} # ${m[3]}`);

test("Komponenten-Updates: Zeitplan, Rechte je Job, gleiche Action-SHAs, GH_TOKEN nur in einzelnen Schritten", { tag: "@logik" }, () => {
  const y = wf("komponenten-updates.yml").replace(/\r/g, "");
  expect(y).toMatch(/^on:\n  schedule:\n    - cron: "\d+ \d+ \* \* \*"\n  workflow_dispatch:\n/m); // täglich; montags wöchentlich (im Skript)
  expect(y).toMatch(/^permissions:\n  contents: read\n\n/m);
  expect(y).toMatch(/^concurrency:\n  group: komponenten-updates\n  cancel-in-progress: false\n/m);
  expect(y).not.toMatch(/^ {2}pull_request/m);
  // Secrets nur für das optionale Token der GitHub App: Prüfung, ob gesetzt (ohne Wert), und Eingabe der gepinnten Action
  const APP_SECRETS = ["HAT_ID: ${{ secrets.KOMPONENTEN_APP_CLIENT_ID != '' }}", "HAT_KEY: ${{ secrets.KOMPONENTEN_APP_KEY != '' }}", "client-id: ${{ secrets.KOMPONENTEN_APP_CLIENT_ID }}", "private-key: ${{ secrets.KOMPONENTEN_APP_KEY }}"];
  expect(y.split("\n").filter((l) => l.includes("secrets.")).map((l) => l.trim())).toEqual([...APP_SECRETS, ...APP_SECRETS]);
  const J = relJobs("komponenten-updates.yml");
  expect(Object.keys(J)).toEqual(["planen", "branch", "pr"]);
  expect(J.planen).not.toContain("secrets.");
  const rechte = (j) => block(J[j], "    permissions:").filter((l) => l.trim()).map((l) => l.trim());
  expect(rechte("planen")).toEqual(["contents: read", "pull-requests: read"]);
  expect(rechte("branch")).toEqual(["contents: write"]);
  expect(rechte("pr")).toEqual(["contents: read", "pull-requests: write", "issues: write", "actions: read"]); // startet nichts, beobachtet nur den Prüflauf
  expect(jobKey(J.planen, "if")).toBe("github.ref == 'refs/heads/main'");
  expect(jobKey(J.branch, "needs")).toBe("planen");
  expect(jobKey(J.branch, "if")).toBe("needs.planen.outputs.aenderung == 'ja'");
  expect(jobKey(J.pr, "needs")).toBe("[planen, branch]");
  // Fremde Actions: nur SHAs, die schon in den anderen Workflows stehen; Checkout ohne gespeichertes Token
  const andere = new Set(fs.readdirSync(path.join(__dirname, "..", ".github", "workflows")).filter((f) => !f.startsWith("komponenten-")).flatMap((f) => usesShas(wf(f))));
  // Ausnahme: actions/create-github-app-token (nur hier), per SHA gepinnt (SHA hält Dependabot aktuell), überall derselbe
  const appAction = y.split("\n").filter((l) => l.includes("create-github-app-token")).map((l) => l.trim());
  expect(appAction).toHaveLength(2);
  expect(appAction[0]).toMatch(/^uses: actions\/create-github-app-token@[0-9a-f]{40} # v\d+$/);
  expect(appAction[1]).toBe(appAction[0]);
  for (const d of ["komponenten-updates.yml", "komponenten-pruefen.yml"]) {
    const u = usesShas(wf(d));
    expect(u.length, d).toBeGreaterThanOrEqual(2);
    for (const x of u) if (d !== "komponenten-updates.yml" || !x.startsWith("actions/create-github-app-token@")) expect(andere.has(x), `${d}: ${x}`).toBe(true);
  }
  for (const [n, j] of Object.entries(J)) {
    for (const s of schritte(j).filter((s) => s.includes("actions/checkout@"))) expect(s, n).toContain("persist-credentials: false");
    expect(block(j, "    env:"), n).toBeNull();
  }
  const S = Object.fromEntries(Object.entries(J).map(([n, j]) => [n, schritte(j)]));
  // App-Token: nur bei vollständiger Konfiguration, Fehler → GITHUB_TOKEN; nur dieses Repository, nur das nötige Recht
  for (const [job, recht, vorher] of [["branch", "permission-contents: write", "steps.bauen.outputs.push != '' && "], ["pr", "permission-pull-requests: write", ""]]) {
    const konfig = S[job].find((x) => x.includes("id: app_konfig"));
    const app = S[job].find((x) => x.includes("id: app\n"));
    expect(konfig, job).toContain("SLUG: ${{ vars.KOMPONENTEN_APP_SLUG }}");
    expect(app, job).toContain(`if: ${vorher}steps.app_konfig.outputs.app == 'ja'`);
    expect(app, job).toContain("continue-on-error: true");
    expect(app, job).toContain("repositories: ${{ github.event.repository.name }}");
    expect(app.split("\n").filter((l) => l.includes("permission-")).map((l) => l.trim().replace(/ #.*/, "")), job).toEqual([recht]);
    expect(S[job].indexOf(app), job).toBe(S[job].indexOf(konfig) + 1);
  }
  const APP_TOKEN = (sonst) => "${{ steps.app.outputs.app-slug == vars.KOMPONENTEN_APP_SLUG && steps.app.outputs.token || " + sonst + " }}";
  expect(S.branch.find((x) => x.includes("Branches pushen"))).toContain(`GH_TOKEN: ${APP_TOKEN("github.token")}`);
  expect(S.pr.find((x) => x.includes("Pull Requests und Prüfung"))).toContain(`PR_TOKEN: ${APP_TOKEN("''")}`);
  expect(S.planen.find((x) => x.includes("run:"))).toContain("APP_SLUG: ${{ vars.KOMPONENTEN_APP_SLUG }}");
  const mitToken = Object.entries(S).flatMap(([n, L]) => L.filter((s) => s.includes("GH_TOKEN")).map((s) => `${n}: ${schrittName(s)}`));
  expect(mitToken).toEqual(["planen: Versionen und bekannte Lücken ermitteln", "branch: Branches pushen", "pr: Pull Requests und Prüfung"]);
  for (const L of [S.planen, S.pr]) for (const s of L.filter((s) => s.includes("GH_TOKEN"))) expect(s).toContain("GH_TOKEN: ${{ github.token }}");
  // Registry-Antworten nur übers Skript (Prüfung per Regex) und über env, nie als ${{ }} im Skript
  expect(S.planen.find((s) => s.includes("run:"))).toContain("run: node scripts/komponenten-updates.mjs planen");
  expect(S.branch.find((s) => s.includes("Branches bauen"))).toContain("run: node scripts/komponenten-updates.mjs bauen");
  expect(S.pr.find((s) => s.includes("Pull Requests und Prüfung"))).toContain("run: node scripts/komponenten-updates.mjs veroeffentlichen");
  for (const L of Object.values(S)) for (const s of L) expect((block(s, "        run: |") || []).join("\n")).not.toContain("${{");
  // Branch-Job holt main vollständig (Vergleich mit vorhandenen Branches), npm nur ohne Skripte (im Skript)
  expect(S.branch[0]).toContain("ref: main");
  expect(S.branch[0]).toContain("fetch-depth: 0");
  expect(fs.readFileSync(path.join(__dirname, "..", "scripts", "komponenten-updates.mjs"), "utf8")).toContain(`["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"]`);
});

// Der Push-Schritt prüft jeden Eintrag, bevor er git aufruft, und überschreibt nur den erwarteten Stand
test("Komponenten-Updates: Push nur für gültige Branches und Commits, mit --force-with-lease", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const s = schritte(relJobs("komponenten-updates.yml").branch).find((x) => x.includes("Branches pushen"));
  expect(s).toContain("if: steps.bauen.outputs.push != ''");
  const skript = block(s, "        run: |").map((l) => l.slice(10)).join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-"));
  const a = "a".repeat(40), b = "b".repeat(40);
  const lauf = (PUSH) => {
    const log = path.join(dir, "log");
    fs.writeFileSync(log, "");
    const stubs = 'gh() { echo "gh $*" >> "$T_LOG"; }\ngit() { echo "git $*" >> "$T_LOG"; }\n';
    const r = spawnSync("bash", ["-c", stubs + skript], { env: { ...process.env, PUSH, T_LOG: log }, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    return { status: r.status, log: fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
  };
  try {
    expect(lauf(`fix/abhaengigkeiten-2026-11-16=${a}= fix/abhaengigkeiten-major-2026-11-09=${b}=${a}`)).toEqual({ status: 0, log: [
      "gh auth setup-git",
      `git push --force-with-lease=refs/heads/fix/abhaengigkeiten-2026-11-16: origin ${a}:refs/heads/fix/abhaengigkeiten-2026-11-16`,
      `git push --force-with-lease=refs/heads/fix/abhaengigkeiten-major-2026-11-09:${a} origin ${b}:refs/heads/fix/abhaengigkeiten-major-2026-11-09`,
    ] });
    const boese = [`main=${a}=`, `fix/abhaengigkeiten-2026-11-16;id=${a}=`, `fix/abhaengigkeiten-2026-11-16=HEAD=`, `fix/abhaengigkeiten-2026-11-16=${a}=x`, `fix/abhaengigkeiten-2026-11-16=${a}$(id)=`];
    for (const e of boese) {
      const r = lauf(e);
      expect(r.status, e).not.toBe(0);
      expect(r.log.filter((l) => l.startsWith("git")), e).toEqual([]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Automatischer Merge nur, wenn der PR-Autor zum Branch passt; sonst kein Merge und kein Release
test("Auto-Merge: nur erwartete PR-Autoren je Branch", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const M = schritte(relJobs("auto-merge.yml").merge);
  const env = block(M[0], "        env:").join("\n");
  expect(env).toContain("AUTOR: \${{ github.event.pull_request.user.login }}");
  expect(env).toContain("BESITZER: \${{ github.repository_owner }}");
  expect(env).toContain("APP_SLUG: \${{ vars.KOMPONENTEN_APP_SLUG }}");
  const run = block(M[0], "        run: |");
  // Werte aus dem Ereignis nur über env, nie direkt im Skript
  expect(run.join("\n")).not.toContain("\${{");
  const skript = run.map((l) => l.slice(10)).join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autor-"));
  let n = 0;
  const art = (BRANCH, AUTOR, x = {}) => {
    const out = path.join(dir, "o" + ++n);
    fs.writeFileSync(out, "");
    const e = { ...process.env, BRANCH, AUTOR, BESITZER, APP_SLUG: "", ECO: "", REGELN: "", KOMPONENTEN: "", KOMPONENTEN_RELEASE: "", MANUELL: "false", GITHUB_OUTPUT: out, ...x };
    // bash -e wie in GitHub Actions
    const r = spawnSync("bash", ["-e", "-c", skript], { env: e, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    expect(r.status, r.stderr).toBe(0);
    const o = Object.fromEntries(fs.readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=")));
    return { ...o, hinweis: r.stdout.includes("::notice::PR-Autor ") };
  };
  const nein = { bump: "none", merge: "false", hinter: "false", hinweis: true };
  const K = { KOMPONENTEN: "ok", KOMPONENTEN_RELEASE: "ja" };
  const NPM = { ECO: "npm_and_yarn" }, ACT = { ECO: "github_actions", REGELN: "ok" };
  try {
    // Besitzer: feature/, fix/, ci/, docs/ und sonstige Branches
    expect(art("feature/x", BESITZER)).toEqual({ bump: "minor", merge: "true", hinter: "false", hinweis: false });
    expect(art("fix/x", BESITZER)).toEqual({ bump: "patch", merge: "true", hinter: "false", hinweis: false });
    for (const b of ["ci/x", "docs/x", "sonstwas", "release-x"]) expect(art(b, BESITZER), b).toEqual({ bump: "none", merge: "true", hinter: "false", hinweis: false });
    for (const b of ["feature/x", "fix/x", "ci/x", "docs/x", "sonstwas"]) {
      for (const a of ["jemand", "OOELER", "ooeler ", "github-actions[bot]", "dependabot[bot]", "komponenten-app[bot]", ""]) expect(art(b, a, { APP_SLUG: "komponenten-app" }), `${b} ${a}`).toEqual(nein);
    }
    expect(art("feature/x", "", { BESITZER: "" })).toEqual(nein); // ohne Besitzer nie
    // Komponenten-Updates: Workflow oder genau der Bot der App, zusätzlich Regelprüfung
    const P = "fix/abhaengigkeiten-2026-11-16";
    expect(art(P, "github-actions[bot]", K)).toEqual({ bump: "patch", merge: "true", hinter: "false", hinweis: false });
    expect(art(P, "komponenten-app[bot]", { ...K, APP_SLUG: "komponenten-app" })).toEqual({ bump: "patch", merge: "true", hinter: "false", hinweis: false });
    expect(art(P, "github-actions[bot]", { KOMPONENTEN: "abgelehnt" }).merge).toBe("false"); // Regelprüfung gilt weiter
    expect(art(P, "komponenten-app[bot]", { ...K, APP_SLUG: "andere-app" })).toEqual(nein);
    expect(art(P, "[bot]", { ...K, APP_SLUG: "" })).toEqual(nein); // leerer Slug
    for (const s of ["Evil App", "a[bot]", "-x", "x-", "a".repeat(36)]) expect(art(P, `${s}[bot]`, { ...K, APP_SLUG: s }), s).toEqual(nein);
    for (const a of [BESITZER, "dependabot[bot]", "jemand", ""]) expect(art(P, a, { ...K, APP_SLUG: "komponenten-app" }), a).toEqual(nein);
    expect(art("fix/abhaengigkeiten-major-2026-11-16", BESITZER, K)).toEqual(nein);
    // Dependabot: nur dependabot[bot]
    expect(art("dependabot/npm_and_yarn/x", "dependabot[bot]", NPM)).toEqual({ bump: "patch", merge: "true", hinter: "false", hinweis: false });
    expect(art("dependabot/github_actions/x", "dependabot[bot]", ACT)).toEqual({ bump: "none", merge: "true", hinter: "false", hinweis: false });
    for (const a of [BESITZER, "github-actions[bot]", "jemand", ""]) {
      expect(art("dependabot/npm_and_yarn/x", a, NPM), a).toEqual(nein);
      expect(art("dependabot/github_actions/x", a, { ...ACT, REGELN: "hinter-main" }), a).toEqual(nein); // auch kein Hinweis-Kommentar
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Ohne vollständige App-Konfiguration bleibt alles beim GITHUB_TOKEN; der Schritt scheitert nie
test("Komponenten-Updates: GitHub App nur mit beiden Secrets und gültigem Slug, sonst GITHUB_TOKEN", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const J = relJobs("komponenten-updates.yml");
  const skripte = ["branch", "pr"].map((j) => block(schritte(J[j]).find((x) => x.includes("id: app_konfig")), "        run: |").map((l) => l.slice(10)).join("\n"));
  expect(skripte[0]).toBe(skripte[1]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-"));
  const lauf = (HAT_ID, HAT_KEY, SLUG) => {
    const out = path.join(dir, "out");
    fs.writeFileSync(out, "");
    const r = spawnSync("bash", ["-eo", "pipefail", "-c", skripte[0]], { env: { ...process.env, HAT_ID, HAT_KEY, SLUG, GITHUB_OUTPUT: out }, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    return { status: r.status, app: fs.readFileSync(out, "utf8").trim(), warnung: r.stdout.includes("::warning::") };
  };
  try {
    expect(lauf("true", "true", "komponenten-app")).toEqual({ status: 0, app: "app=ja", warnung: false });
    expect(lauf("false", "false", "")).toEqual({ status: 0, app: "app=nein", warnung: false }); // wie bisher, ohne Meldung
    for (const [id, key, slug] of [["true", "false", "komponenten-app"], ["false", "true", "komponenten-app"], ["true", "true", ""], ["true", "true", "Evil App"], ["true", "true", "a[bot]"], ["true", "true", "x\ny"], ["false", "false", "komponenten-app"]]) {
      expect(lauf(id, key, slug), `${id} ${key} ${slug}`).toEqual({ status: 0, app: "app=nein", warnung: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Komponenten prüfen: nur Major mit Freigabe, Regeln mit Leserechten vom main-Stand, Merge nur bei ok", { tag: "@logik" }, () => {
  const y = wf("komponenten-pruefen.yml").replace(/\r/g, "");
  expect(y).toMatch(/^on:\n  workflow_dispatch:\n/m);
  expect(y).not.toMatch(/^  (push|pull_request|schedule)/m);
  expect(y).toMatch(/^permissions:\n  contents: read\n\n/m);
  expect(y).toContain("group: komponenten-pruefen-${{ inputs.pr }}");
  const J = relJobs("komponenten-pruefen.yml");
  // Keine eigenen Tests: Check-Runs aus workflow_dispatch zählen nicht für die Pflicht-Prüfungen (#169).
  // Der Merge verlässt sich auf den pull_request-Lauf von auto-merge.yml und den Branch-Schutz.
  expect(Object.keys(J)).toEqual(["regeln", "merge"]);
  // regeln: nur mit Freigabe auf einem Major-Branch, nur lesen, Skript von main
  expect(jobKey(J.regeln, "if")).toBe("inputs.major_freigeben && startsWith(github.ref, 'refs/heads/fix/abhaengigkeiten-major-')");
  expect(jobKey(J.regeln, "needs")).toBe("");
  expect(block(J.regeln, "    permissions:").filter((l) => l.trim()).map((l) => l.trim())).toEqual(["contents: read", "pull-requests: read", "actions: read"]); // actions: Regel 7 (visuell)
  const R = schritte(J.regeln);
  expect(R[0]).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v\d+/);
  expect(R[0]).toContain("ref: main");
  expect(R[0]).toContain("persist-credentials: false");
  expect(R[2]).toContain("run: node scripts/komponenten-updates.mjs regeln");
  for (const k of ["GH_TOKEN: ${{ github.token }}", "PR: ${{ inputs.pr }}", "KOPF: ${{ github.sha }}", "REF: ${{ github.ref_name }}", "FREIGABE: ${{ inputs.major_freigeben }}", "AUSLOESER: ${{ github.triggering_actor }}"]) expect(R[2]).toContain(k);
  // merge: nur bei ok; genau der geprüfte Stand; Release nur bei App/Functions
  expect(jobKey(J.merge, "needs").replace(/ #.*/, "")).toBe("regeln");
  expect(jobKey(J.merge, "if")).toBe("needs.regeln.outputs.ergebnis == 'ok'");
  expect(block(J.merge, "    env:").join("\n")).not.toContain("GH_TOKEN");
  expect(block(J.merge, "    env:").join("\n")).toContain("KOPF: ${{ github.sha }}");
  const M = schritte(J.merge);
  expect(M.map(schrittName)).toEqual(["Mergen", "Release erstellen und deployen"]);
  expect(M[0]).toContain(`gh pr merge "$PR" --repo "$GITHUB_REPOSITORY" --rebase --delete-branch --match-head-commit "$KOPF" || {`);
  expect(M[0]).toContain("exit 1");
  expect(M[0]).not.toContain("--admin");
  expect(M[1]).toContain("if: needs.regeln.outputs.release == 'ja'");
  expect(M[1]).toContain("gh workflow run release.yml");
  for (const [n, j] of Object.entries(J)) for (const l of j.split("\n").filter((l) => l.includes("secrets."))) expect(l, n).toMatch(/^ {10}GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}$/);
  // Kein anderer Workflow startet diesen Ablauf (sonst gäbe es zwei Merge-Wege); nirgends --admin
  const alle = fs.readdirSync(path.join(__dirname, "..", ".github", "workflows"));
  for (const f of alle) expect(wf(f), f).not.toContain("--admin");
  expect(fs.readFileSync(path.join(__dirname, "..", "scripts", "komponenten-updates.mjs"), "utf8")).not.toContain("komponenten-pruefen.yml/dispatches");
});

test("Tests: Container-Images aus .github/container-images.json, nicht aus der Workflow-Datei", { tag: "@logik" }, () => {
  // Der Workflow Komponenten-Updates darf mit dem GITHUB_TOKEN keine Workflow-Dateien ändern – darum stehen Tag und Digest daneben
  const J = relJobs("ci.yml");
  expect(Object.keys(J)).toEqual(["bilder", "shard", "test", "e2e", "security", "visuell"]);
  expect(jobKey(J.visuell, "needs")).toBe("bilder");
  expect(jobKey(J.shard, "needs")).toBe("bilder");
  expect(jobKey(J.security, "needs")).toBe("bilder");
  expect(schritte(J.bilder)[0]).toContain("persist-credentials: false");
});

test("Passwort-Mails laufen über die Edge Function passwort, nicht über den Mailversand von Supabase Auth", { tag: "@logik" }, () => {
  const s = wf("release.yml");
  // keine Prüfung des Auth-SMTP mehr: die App braucht ihn nicht
  expect(s).not.toContain("Mailversand für Passwort-Mails eingerichtet?");
  // die Function wird wie die anderen deployt (ohne JWT-Prüfung durch Supabase, sie ist ohne Login aufrufbar)
  expect(s).toContain("for d in supabase/functions/[!_]*/; do");
  expect(s).toContain('case "$fn" in feedback) flags="" ;; *) flags="--no-verify-jwt" ;; esac');
  expect(fs.existsSync(path.join(__dirname, "..", "supabase", "functions", "passwort", "index.ts"))).toBe(true);
  // im e2e-Test wie in Produktion
  expect(wf("ci.yml")).toMatch(/for fn in [^;]*\bpasswort\b[^;]*; do printf .*verify_jwt = false/);
});

// ---- Visueller Vergleich (Job visuell in ci.yml): Basis-Stand als Referenz, PR-Stand dagegen; sperrt nur Abhängigkeits-Updates ----
test("Visuell: nur in Pull Requests, Referenz vom Basis-Stand, Spec aus dem PR, nicht im Pflicht-Check test", { tag: "@logik" }, () => {
  const J = relJobs("ci.yml");
  const v = J.visuell;
  expect(jobKey(v, "if")).toBe("github.event_name == 'pull_request'"); // in release.yml und auf main übersprungen
  expect(v).toContain("image: ${{ needs.bilder.outputs.playwright }}"); // gleiches Image wie die Testteile
  expect(v).not.toContain("secrets.");
  // Der Pflicht-Check test sammelt nur die Testteile; der visuelle Vergleich blockiert über den Lauf, nicht über test / test
  expect(jobKey(J.test, "needs")).toBe("shard");
  const S = schritte(v);
  for (const s of S.filter((s) => s.includes("actions/checkout@"))) expect(s).toContain("persist-credentials: false");
  const basis = S.find((s) => s.includes("path: basis"));
  expect(basis).toContain("ref: ${{ github.event.pull_request.base.sha }}");
  const ref = S.find((s) => s.includes("id: referenz"));
  expect(ref).toContain("npm ci --ignore-scripts");
  expect(ref).toContain("mv app app-pr && cp -r basis/app app");
  expect(ref).toContain("VISUELL_MODUS=referenz npx playwright test -c playwright.visuell.config.js --update-snapshots=all");
  expect(ref).toContain("rm -rf app && mv app-pr app"); // PR-Stand zurück, auch wenn der Basis-Lauf scheitert (set +e)
  expect(ref.indexOf("set +e")).toBeLessThan(ref.indexOf("VISUELL_MODUS=referenz"));
  const vgl = S.find((s) => s.includes("id: vergleich"));
  expect(vgl).toContain("continue-on-error: true");
  expect(vgl).toContain("VISUELL_MODUS: vergleich");
  expect(vgl).toMatch(/run: npx playwright test -c playwright\.visuell\.config\.js$/m);
  expect(vgl).not.toContain("update-snapshots");
  const art = S.find((s) => s.includes("actions/upload-artifact@"));
  expect(art).toContain("if: steps.vergleich.outcome == 'failure'");
  expect(art).toContain("visuell-ergebnis");
  // Referenzbilder nie im Repo; normale Läufe ohne die visuelle Spec
  expect(v).toContain("VISUELL_REFERENZ: /tmp/");
  expect(String(require("../playwright.config.js").testIgnore)).toContain("visuell");
  expect(fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8")).toContain("visuell-referenz/");
});

test("Visuell: Abweichung sperrt nur fix/abhaengigkeiten-… und dependabot/…, sonst nur Warnung", { tag: "@logik" }, () => {
  const { spawnSync } = require("child_process");
  const os = require("os");
  const s = schritte(relJobs("ci.yml").visuell).find((x) => x.includes("name: Ergebnis"));
  expect(s).toContain("if: always()");
  for (const k of ["VERGLEICH: ${{ steps.vergleich.outcome }}", "ANZAHL: ${{ steps.referenz.outputs.anzahl }}", "BRANCH: ${{ github.head_ref }}"]) expect(s).toContain(k);
  const skript = block(s, "        run: |").map((l) => l.slice(10)).join("\n");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visuell-"));
  const lauf = (BRANCH, VERGLEICH, ANZAHL = "64") => {
    const sum = path.join(dir, "s");
    fs.writeFileSync(sum, "");
    const r = spawnSync("bash", ["-c", skript], { env: { ...process.env, BRANCH, VERGLEICH, ANZAHL, GITHUB_STEP_SUMMARY: sum }, encoding: "utf8" });
    if (r.error && r.error.code == "ENOENT" && !process.env.CI) test.skip(true, "bash fehlt");
    return { status: r.status, out: r.stdout };
  };
  try {
    const sperren = ["fix/abhaengigkeiten-2026-11-16", "fix/abhaengigkeiten-major-2026-11-16", "dependabot/npm_and_yarn/x", "dependabot/github_actions/y"];
    const frei = ["ci/x", "feature/x", "fix/tippfehler", "fix/abhaengigkeit-anzeige", "docs/x", ""];
    for (const b of [...sperren, ...frei]) expect(lauf(b, "success").status, b).toBe(0);
    for (const b of sperren) {
      expect(lauf(b, "failure").status, b).toBe(1);
      expect(lauf(b, "success", "0").status, b + " ohne Referenz").toBe(1);
      expect(lauf(b, "success", "").status, b + " Referenz-Schritt gescheitert").toBe(1);
    }
    for (const b of frei) {
      const r = lauf(b, "failure");
      expect(r.status, b).toBe(0);
      expect(r.out, b).toContain("::warning::");
      expect(lauf(b, "success", "0").status, b).toBe(0);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
