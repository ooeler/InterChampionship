// Test-Ersatz für Supabase. Wird in den Tests anstelle von app/config.js ausgeliefert.
// Simuliert Login (Passwort + OAuth), Einladung, Passwort-Reset, Rollen, die Tabelle league_state
// inkl. Schutzregel für Teams, Realtime (über localStorage-Events zwischen Tabs), Push-Abos und
// die Edge Function "notify".
(function () {
  var USERS = {
    "captain@flyingpenguins.test": { pw: "geheim123", role: "captain" },
    "admin@flyingpenguins.test": { pw: "admin123", role: "admin" },
    "spieler@flyingpenguins.test": { pw: "spieler123", role: "player", name: "Silvan Frey" },
  };
  var DB = "__mock_db", SESS = "__mock_session", LOG = "__mock_log", HIST = "__mock_hist";
  function get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } }
  function set(k, v) { localStorage.setItem(k, JSON.stringify(v)) }
  function log(x) { var l = get(LOG) || []; l.push(x); set(LOG, l) }
  function ok(d) { return Promise.resolve({ data: d === undefined ? null : d, error: null }) }
  function fail(m) { return Promise.resolve({ data: null, error: { message: m } }) }
  function user(email) {
    var u = USERS[email] || {};
    return { id: "u-" + email, email: email, user_metadata: u.name ? { full_name: u.name } : {} };
  }
  function session(email) { return { access_token: "t", user: user(email) } }
  var PEN = "__mock_pen", CAT = "__mock_cat", CASH = "__mock_cash";
  // Strafenkatalog pflegen: Spielleitung oder Strafenchef (spiegelt can_edit_catalog)
  function canCat() { var s = get(SESS); return !!s && (role() == "admin" || !!(USERS[s.user.email] || {}).strafen || localStorage.getItem("__mock_strafen") == "1") }
  // Kasse führen (Strafen als bezahlt markieren, Kassenbuch): Spielleitung oder Strafenchef (spiegelt can_cash)
  function canCash() { return canCat() }
  // Spiegelt den Trigger guard_penalty: Bezahl-Datum (heute, Zeitzone des Geräts) setzt der Server, Captains erfassen nur offene Strafen
  function heute() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") }
  function guardPenalty(neu, alt) {
    if (!alt) { if (!canCash()) neu.paid = false; neu.paid = !!neu.paid; neu.paid_on = neu.paid ? heute() : null; neu.created_by = uid(); return neu }
    if (!!neu.paid !== !!alt.paid) neu.paid_on = neu.paid ? heute() : null; else neu.paid_on = alt.paid_on || null;
    return neu;
  }
  // Spiegelt die Regeln von cash_entries (Migration 20261218_42_strafenkasse): Art, Betrag, Bemerkung; erfasst von/am setzt der Server
  function cashCheck(row) {
    if (["ein", "aus"].indexOf(row.kind) < 0) return "cash_entries_art";
    var a = row.amount; if (typeof a != "number" || !(a > 0) || a > 10000 || Math.round(a * 100) / 100 !== a) return "cash_entries_betrag";
    var n = typeof row.note == "string" ? row.note.trim() : ""; if (!n || row.note.length > 200) return "cash_entries_bemerkung";
    return null;
  }
  function canFine() { var s = get(SESS); return !!s && (["admin", "captain"].indexOf(role()) >= 0 || !!(USERS[s.user.email] || {}).strafen || localStorage.getItem("__mock_strafen") == "1") }
  var ABS = "__mock_abs", HSE = "__mock_hall", HPH = "__mock_hallph";
  var RLS = function (t) { return fail("new row violates row-level security policy for table \"" + t + "\"") };
  function myPlayer() { var s = get(SESS); return s && (localStorage.getItem("__mock_player") || (USERS[s.user.email] || {}).player) }
  function canAbs(x) { return ["admin", "captain"].indexOf(role()) >= 0 || x.player == myPlayer() }
  // Spiegelt keep_leads: Änderung von tr[].lead bleibt nur, wenn die neue Leitung man selbst ist, man sich selbst austrägt
  // oder (Captain) die bisherige Leitung kein Spieler der Teams mehr ist (umbenannt/entfernt); bisherige Leitung über das Datum, sonst die Stelle
  function keepLeads(alt, neu, ich, cap) {
    var sp = [].concat.apply([], (neu.t || []).map(function (t) { return t.p || [] }));
    var ok = function (a, n) { return n == a || (!!ich && n == ich) || (!!ich && a == ich && !n) || (cap && !!a && sp.indexOf(a) < 0 && (!n || sp.indexOf(n) >= 0)) };
    var put = function (x, a) { if (a) x.lead = a; else delete x.lead };
    var all = [].concat.apply([], (alt.m || []).map(function (m) { return m.tr || [] }));
    (neu.m || []).forEach(function (m, i) {
      (m.tr || []).forEach(function (x, j) {
        var o = all.filter(function (y) { return y.d == x.d })[0] || ((alt.m[i] || {}).tr || [])[j] || {};
        var a = o.lead || null, n = x.lead || null;
        if (!ok(a, n)) put(x, a);
      });
    });
    if (neu.evt && typeof neu.evt == "object") { var a = (alt.evt || {}).lead || null; if (!ok(a, neu.evt.lead || null)) put(neu.evt, a) }
  }
  function role() { var s = get(SESS); return s && (USERS[s.user.email] || { role: "player" }).role }
  // Angemeldete Person (wie auth.uid()). Vorschläge und Einladungen merken sich, wer sie erstellt hat (user_id bzw. by),
  // daraus ergibt sich "mine" pro Person; Einträge ohne Urheber (von Tests vorgegeben) behalten ihr "mine" (Standard: eigene)
  function uid() { var s = get(SESS); return s ? s.user.id : null }
  function mineOf(x, by) { return by ? by == uid() : x.mine !== false }
  // Zusatzrolle Trainer: aus USERS (über set_trainer gesetzt) oder für Tests über __mock_trainer
  function isTrainer() { var s = get(SESS); return !!s && (!!(USERS[s.user.email] || {}).trainer || localStorage.getItem("__mock_trainer") == "1") }

  function createClient() {
    var subs = [], chans = [];
    function emit(ev, s) { subs.forEach(function (cb) { cb(ev, s) }) }

    // Rücksprung von Einladung / Reset / OAuth: #access_token=…[&type=invite|recovery]&email=…
    var h = location.hash;
    if (/access_token=/.test(h)) {
      var em = decodeURIComponent((h.match(/email=([^&]+)/) || [])[1] || "neu@flyingpenguins.test");
      if (em === "__proto__" || em === "constructor" || em === "prototype") em = "neu@flyingpenguins.test"; // keine Objekt-Eigenschaften über die Adresse überschreiben
      var ty = (h.match(/type=(\w+)/) || [])[1];
      if (!USERS[em]) USERS[em] = { pw: null, role: "player" };
      set(SESS, session(em));
      history.replaceState(null, "", location.pathname + location.search + (ty ? "#type=" + ty : ""));
    }

    addEventListener("storage", function (e) {
      if (e.key != DB || !e.newValue) return;
      var row = JSON.parse(e.newValue);
      // Leicht verzögert wie ein echter Server; Tabs teilen sich localStorage (inkl. "ic_dirty"),
      // echte Geräte nicht – so ist der Speichervorgang des anderen Tabs abgeschlossen.
      setTimeout(function () { chans.forEach(function (c) { c.cb({ eventType: "UPDATE", new: row }) }) }, 100);
    });

    var auth = {
      onAuthStateChange: function (cb) {
        subs.push(cb);
        setTimeout(function () {
          var s = get(SESS);
          cb("INITIAL_SESSION", s);
          if (s && /type=recovery/.test(location.hash)) cb("PASSWORD_RECOVERY", s);
        }, 0);
        return { data: { subscription: { unsubscribe: function () {} } } };
      },
      signInWithPassword: function (c) {
        if (!USERS[c.email] || USERS[c.email].pw !== c.password) return fail("Invalid login credentials");
        var s = session(c.email); set(SESS, s); setTimeout(function () { emit("SIGNED_IN", s) }, 0); return ok({ session: s });
      },
      signInWithOAuth: function (o) {
        var em = localStorage.getItem("__mock_oauth_email") || "captain@flyingpenguins.test";
        log({ op: "oauth", provider: o.provider, redirectTo: o.options.redirectTo });
        // Echte Anbieter kommen von einer fremden Domain zurück → kompletter Seiten-Neuladen.
        // Ein reiner #-Wechsel lädt nicht neu, darum explizit reload().
        setTimeout(function () {
          location.href = o.options.redirectTo + (USERS[em]
            ? "#access_token=x&email=" + encodeURIComponent(em)
            : "#error=access_denied&error_description=Signups+not+allowed+for+this+instance");
          location.reload();
        }, 0);
        return ok({});
      },
      updateUser: function (u) {
        var s = get(SESS); if (!s) return fail("Not logged in");
        USERS[s.user.email].pw = u.password; log({ op: "updateUser", email: s.user.email });
        setTimeout(function () { emit("USER_UPDATED", s) }, 0); return ok({ user: s.user });
      },
      signOut: function () { localStorage.removeItem(SESS); setTimeout(function () { emit("SIGNED_OUT", null) }, 0); return ok() }
    };

    function canHall() { return role() == "admin" || role() == "captain" }

    function from(table) {
      return {
        select: function () {
          return {
            eq: function (col, val) {
              if (table == "hall_photos") return { order: function () { return ok((get(HPH) || []).filter(function (x) { return x[col] == val })) } }; // öffentlich lesbar
              if (table == "app_status") return { maybeSingle: function () { return ok({ maintenance: localStorage.getItem("__mock_maint") == "1" }) } };
              return { maybeSingle: function () { var r = get(SESS) ? get(DB) : null; return ok(r && r[col] == val ? { data: r.data, updated_at: r.updated_at } : null) } };
            },
            order: function () {
              var res;
              if (table == "feedback") res = (get("__mock_feedback") || []).filter(function (x) { return mineOf(x, x.user_id) }).reverse(); // eigene Vorschläge (RLS)
              else if (table == "penalties") res = get(SESS) ? (get(PEN) || []) : []; // alle Mitglieder lesen
              else if (table == "hall_seasons") res = (get(HSE) || []).slice().sort(function (a, b) { return a.season < b.season ? 1 : -1 }); // öffentlich lesbar
              else if (table == "absence_reasons") res = get(SESS) ? (get(ABS) || []).filter(canAbs) : []; // RLS: Person selbst, Captains, Spielleitung
              else if (table == "player_profiles") res = get(SESS) ? (get("__mock_prof") || []) : []; // alle Mitglieder lesen
              else if (table == "player_seasons") res = get(SESS) ? (get("__mock_pse") || []).slice().sort(function (a, b) { return a.season < b.season ? -1 : 1 }) : [];
              else if (table == "cash_entries") res = get(SESS) && canCash() ? (get(CASH) || []) : []; // RLS: nur Strafenchef und Spielleitung
              else if (table == "penalty_catalog") res = get(SESS) ? (get(CAT) || []).slice().sort(function (a, b) { return a.reason.localeCompare(b.reason, "de") }) : [];
              else if (role() != "admin") res = []; // RLS: Mitgliederliste und Verlauf nur für die Spielleitung
              else if (table == "league_state_history") res = (get(HIST) || []).slice().reverse().map(function (h) { return { id: h.id, saved_at: h.saved_at, reason: h.reason } });
              else res = Object.keys(USERS).sort().map(function (e) { return { user_id: "u-" + e, email: e, role: USERS[e].role, player: USERS[e].player || null, resto: !!USERS[e].resto, strafen: !!USERS[e].strafen, trainer: !!USERS[e].trainer } });
              var p = ok(res); p.limit = function (n) { return ok(res.slice(0, n)) }; return p;
            }
          };
        },
        upsert: function (row) {
          if (!get(SESS)) return fail("JWT expired");
          if (table == "hall_seasons") {
            if (!canHall()) return RLS(table);
            var H = (get(HSE) || []).filter(function (x) { return x.season != row.season }); H.push(row); set(HSE, H); log({ op: "upsert", table: table, row: row }); return ok();
          }
          if (table == "player_profiles") { // RLS: nur das eigene Profil
            if (row.player != myPlayer()) return RLS(table);
            if (row.pos == "g" && row.stick) return fail("new row for relation \"player_profiles\" violates check constraint \"player_profiles_gk_no_stick\"");
            var PF = (get("__mock_prof") || []).filter(function (x) { return x.player != row.player }); PF.push(row); set("__mock_prof", PF); log({ op: "upsert", table: table, row: row }); return ok();
          }
          if (table == "player_seasons") { // RLS: nur die Spielleitung schreibt
            if (role() != "admin") return RLS(table);
            var rows = [].concat(row), PS = (get("__mock_pse") || []).filter(function (x) { return !rows.some(function (r) { return r.season == x.season && r.player == x.player }) });
            set("__mock_pse", PS.concat(rows)); log({ op: "upsert", table: table, n: rows.length }); return ok();
          }
          if (table == "absence_reasons") {
            if (!canAbs(row)) return fail("new row violates row-level security policy for table \"absence_reasons\"");
            var R = (get(ABS) || []).filter(function (x) { return !(x.d == row.d && x.player == row.player) }); R.push(row); set(ABS, R); log({ op: "upsert", table: table, row: row }); return ok();
          }
          if (table == "league_state") {
            var old = get(DB);
            // Spiegelt den Trigger guard_league_state aus supabase/setup.sql
            if (role() == "player" && (!old || ["t", "sn", "logo", "sp"].some(function (k) { return JSON.stringify(old.data[k]) != JSON.stringify(row.data[k]) })))
              return fail("Nur Admins und Captains dürfen Teams und Einstellungen ändern");
            if (old && role() != "admin") { if (old.data.info === undefined) delete row.data.info; else row.data.info = old.data.info }
            // Event-Daten (20261110_38_event_daten): ungültig → abgelehnt; nur Spielleitung und Captains ändern sie, sonst still verworfen
            if (["wev", "sev"].some(function (k) { return row.data[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(row.data[k]) })) return fail("Ungültige Daten: Event-Datum");
            if (old && ["admin", "captain"].indexOf(role()) < 0) ["wev", "sev"].forEach(function (k) { if (old.data[k] === undefined) delete row.data[k]; else row.data[k] = old.data[k] });
            // Trainingsleitung (20261112_39_leitung_nur_spielleitung, keep_leads): nur die Spielleitung teilt ein, alle anderen still verworfen
            if (old && role() != "admin") keepLeads(old.data, row.data, myPlayer(), role() == "captain");
            if (old) hist(old.data, "Änderung"); // spiegelt den Trigger keep_league_history
            set(DB, JSON.parse(JSON.stringify(row)));
          }
          log({ op: "upsert", table: table, row: table == "league_state" ? undefined : row });
          return ok();
        },
        // Strafen: spiegelt die RLS-Policies (Strafenchef, Captains, Spielleitung)
        insert: function (row) {
          if (table == "hall_photos") {
            if (!canHall()) return RLS(table);
            var Q = get(HPH) || [];
            if (row.kind && Q.some(function (x) { return x.season == row.season && x.kind == row.kind })) return fail("duplicate key value violates unique constraint \"hall_photos_kind\"");
            Q.push(Object.assign({ id: Q.length ? Math.max.apply(null, Q.map(function (x) { return x.id })) + 1 : 1 }, row)); set(HPH, Q); log({ op: "insert", table: table, season: row.season, caption: row.caption }); return ok();
          }
          if (table == "penalty_catalog") {
            if (!canCat()) return fail("new row violates row-level security policy for table \"penalty_catalog\"");
            var C = get(CAT) || [];
            if (C.some(function (x) { return x.reason == row.reason })) return fail("duplicate key value violates unique constraint \"penalty_catalog_reason_key\"");
            C.push(Object.assign({ id: C.length ? Math.max.apply(null, C.map(function (x) { return x.id })) + 1 : 1 }, row)); set(CAT, C); log({ op: "insert", table: table, row: row }); return ok();
          }
          if (table == "cash_entries") {
            if (!get(SESS) || !canCash()) return RLS(table);
            var ce = cashCheck(row); if (ce) return fail("new row for relation \"cash_entries\" violates check constraint \"" + ce + "\"");
            var K = get(CASH) || [];
            K.push({ id: K.length ? Math.max.apply(null, K.map(function (x) { return x.id })) + 1 : 1, kind: row.kind, amount: row.amount, note: row.note.trim(),
              by_name: myPlayer() || (role() == "admin" ? "Spielleitung" : "Mitglied"), created_by: uid(), created_at: new Date().toISOString() });
            set(CASH, K); log({ op: "insert", table: table, row: row }); return ok();
          }
          if (table != "penalties") return ok();
          if (!canFine()) return fail("new row violates row-level security policy for table \"penalties\"");
          var L = get(PEN) || []; L.push(guardPenalty(Object.assign({ id: L.length ? Math.max.apply(null, L.map(function (x) { return x.id })) + 1 : 1, paid: false }, row))); set(PEN, L); log({ op: "insert", table: table, row: row }); return ok();
        },
        update: function (patch) {
          if (table == "league_state") { // bedingtes Speichern: nur wenn der Stand noch derselbe ist
            var w = {}, q = { eq: function (k, v) { w[k] = v; return q }, select: function () {
              var old = get(DB);
              if (!old || old.updated_at != w.updated_at) return ok([]);
              return from(table).upsert(Object.assign({ id: "main" }, patch)).then(function (r) { return r.error ? r : { data: [{ id: "main" }], error: null } });
            } };
            return q;
          }
          return { eq: function (c, v) {
            if (table == "absence_reasons") { var A = get(ABS) || []; A.forEach(function (x) { if (x[c] == v && canAbs(x)) Object.assign(x, patch) }); set(ABS, A); return ok(); }
            if (table == "penalties" && !canCash()) return ok(); // RLS: nur die Kasse ändert (bezahlt/offen), sonst still keine Zeile geändert
            if (table == "cash_entries") return ok(); // keine Update-Policy: Buchungen werden nicht geändert
            if (table == "penalty_catalog") { if (canCat()) { var C = get(CAT) || []; C.forEach(function (x) { if (x[c] == v) Object.assign(x, patch) }); set(CAT, C) } return ok(); }
            var L = get(PEN) || []; L.forEach(function (x, i) { if (x[c] == v) L[i] = guardPenalty(Object.assign({}, x, patch), x) }); set(PEN, L); log({ op: "update", table: table, patch: patch, value: v }); return ok();
          } };
        },
        delete: function () { return { match: function (q) {
          set(ABS, (get(ABS) || []).filter(function (x) { return !(x.d == q.d && x.player == q.player && canAbs(x)) })); return ok();
        }, eq: function (c, v) {
          log({ op: "delete", table: table, value: v });
          if (table == "hall_seasons" && canHall()) { set(HSE, (get(HSE) || []).filter(function (x) { return x[c] != v })); set(HPH, (get(HPH) || []).filter(function (x) { return x.season != v })) } // on delete cascade
          if (table == "hall_photos" && canHall()) set(HPH, (get(HPH) || []).filter(function (x) { return x[c] != v }));
          if (table == "penalties") set(PEN, (get(PEN) || []).filter(function (x) { return x[c] != v || !(canCash() || canFine() && !x.paid) })); // Kasse jede, Captains nur offene
          if (table == "cash_entries" && canCash()) set(CASH, (get(CASH) || []).filter(function (x) { return x[c] != v }));
          if (table == "penalty_catalog" && canCat()) set(CAT, (get(CAT) || []).filter(function (x) { return x[c] != v }));
          return ok();
        } } }
      };
    }

    function hist(data, reason) {
      var h = get(HIST) || []; h.push({ id: h.length + 1, data: data, reason: reason, saved_at: new Date().toISOString() }); set(HIST, h); return h.length;
    }

    // Spiegelt public_league() aus supabase/migrations
    function only(o, K) { var r = {}; K.forEach(function (k) { if (o && o[k] !== undefined) r[k] = o[k] }); return r }
    // (20261109_37_serie_nur_mitglieder, dazu wev/sev aus 20261110_38_event_daten): pro Training nur d, t und n; pro Monat anw, kp, gs. Keine Namenslisten, keine Restaurants, keine Trainingsserie.
    function isO(x) { return !!x && typeof x == "object" && !Array.isArray(x) }
    function strL(a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x == "string" }) : [] }
    function num(v) { return typeof v == "number" ? v : typeof v == "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? +v.trim() : 0 }
    function publicLeague() {
      var r = get(DB); if (!r) return null; var d = r.data, n = new Date(),
        heute = n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0"),
        T = Array.isArray(d.t) ? d.t : [], M = Array.isArray(d.m) ? d.m : [], sp = [];
      T.forEach(function (t) { strL(t && t.p).forEach(function (p) { if (sp.indexOf(p) < 0) sp.push(p) }) });
      var TR = M.map(function (m) { return (m && Array.isArray(m.tr) ? m.tr : []).filter(function (x) { return isO(x) && typeof x.d == "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.d) }) });
      return Object.assign(only(d, ["v", "sn", "t", "logo", "sp", "info", "wev", "sev"]), { evt: isO(d.evt) ? only(d.evt, ["d", "t"]) : null, m: M.map(function (m, i) {
        var L = TR[i], gs = Array.isArray(m.gs) ? m.gs : [], base = isO(m.base) ? m.base : {}, anw = {};
        sp.forEach(function (p) { anw[p] = num(base[p]) + L.filter(function (x) { return x.d <= heute && strL(x.p).indexOf(p) >= 0 }).length });
        var kp = [0, 1].map(function (t) {
          if (Array.isArray(m.kp) && m.kp[t] != null) return strL(m.kp[t]);
          var G = strL(T[t] && T[t].gk).concat(gs.filter(function (g) { return isO(g) && typeof g.n == "string" && typeof g.k == "string" && g.t === t && !!g.gk }).map(function (g) { return g.k }));
          if (G.length < 2) return G;
          var x = L[L.length - 1], P = x ? G.filter(function (p) { return strL(x.p).indexOf(p) >= 0 }) : [];
          return P.length == 1 ? P : [];
        });
        return Object.assign(only(m, ["res", "pre", "g", "a", "base", "ff"]), {
          gs: gs.filter(isO).map(function (g) { return only(g, ["n", "k", "t", "gk"]) }), kp: kp, anw: anw,
          tr: L.map(function (x) { return Object.assign(only(x, ["d", "t"]), { n: strL(x.p).length }) }),
        });
      }) });
    }

    function rpc(fn, a) {
      if (fn == "public_league") return ok(publicLeague());
      if (fn == "recent_feedback") return ok(get(SESS) ? (get("__mock_feedback") || []).slice().reverse().slice(0, 10).map(function (x) { var o = Object.assign({}, x, { mine: mineOf(x, x.user_id) }); delete o.user_id; return o }) : []);
      if (fn == "public_app_points") return ok(get("__mock_act") || []);
      var s = get(SESS);
      if (!s) return fail("JWT expired");
      if (fn == "me") {
        var me = USERS[s.user.email] || {};
        return ok({ role: role(), player: localStorage.getItem("__mock_player") || me.player || null, prev_seen: localStorage.getItem("__mock_prev_seen"), notify_changes: localStorage.getItem("__mock_notify") == "1", lead_cc: localStorage.getItem("__mock_leadcc") != "0", resto: !!me.resto || localStorage.getItem("__mock_resto") == "1", strafen: !!me.strafen || localStorage.getItem("__mock_strafen") == "1", trainer: isTrainer() });
      }
      log({ op: "rpc", fn: fn, args: a });
      if (fn == "cash_balance") { // spiegelt 20261218_43_kassenstand_fuer_alle: nur Mitglieder, nur Summen (Sachstrafen zählen nicht)
        if (!USERS[s.user.email]) return fail("Nur für Mitglieder");
        var rr = function (v) { return Math.round(+v * 100) }, kb = 0, ke = 0, ka = 0;
        (get(PEN) || []).forEach(function (p) { if (p.paid && !p.item) kb += rr(p.amount) });
        (get(CASH) || []).forEach(function (c) { if (c.kind == "aus") ka += rr(c.amount); else ke += rr(c.amount) });
        return ok({ bezahlt: kb / 100, ein: ke / 100, aus: ka / 100, stand: (kb + ke - ka) / 100 });
      }
      if (fn == "log_activity") return ok(null);
      if (fn == "activity_points") return ok(get("__mock_act") || []); // spiegelt die Funktion: Rohdaten bleiben auf dem Server
      if (fn == "set_resto") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Rollen vergeben");
        USERS[a.uid.slice(2)].resto = a.on_resto; return ok(null);
      }
      if (fn == "set_strafen") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Rollen vergeben");
        USERS[a.uid.slice(2)].strafen = a.on_strafen; return ok(null);
      }
      if (fn == "set_trainer") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Rollen vergeben");
        var tu = USERS[a.uid.slice(2)]; if (a.on_trainer && !tu.trainer && s.user.email == a.uid.slice(2)) localStorage.removeItem("__mock_leadcc"); // beim Vergeben: Kopie ein
        tu.trainer = a.on_trainer; return ok(null);
      }
      if (fn == "set_lead_cc") { if (!isTrainer()) return fail("Nur für Trainer"); localStorage.setItem("__mock_leadcc", a.on_cc ? "1" : "0"); return ok(null) }
      if (fn == "set_notify") { localStorage.setItem("__mock_notify", a.on_changes ? "1" : "0"); return ok(null) }
      if (fn == "snapshot_league") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Backups anlegen");
        return ok(hist(get(DB).data, a.reason));
      }
      if (fn == "restore_league_state") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Daten wiederherstellen");
        var e = (get(HIST) || []).filter(function (h) { return h.id == a.hid })[0];
        if (!e) return fail("Version nicht gefunden");
        var cur = get(DB); hist(cur.data, "vor Wiederherstellung");
        cur.data = e.data; cur.client = "restore"; set(DB, cur); return ok(null);
      }
      if (fn == "delete_member") { // spiegelt supabase/migrations/20261030_15_benutzer_loeschen.sql
        if (role() != "admin") return fail("Nur die Spielleitung darf Benutzer löschen");
        if (a.uid == "u-" + s.user.email) return fail("Du kannst dich nicht selbst löschen");
        delete USERS[a.uid.slice(2)]; return ok(null);
      }
      if (fn == "set_member") {
        if (role() != "admin") return fail("Nur die Spielleitung darf Benutzer verwalten");
        if (a.uid == "u-" + s.user.email && a.new_role != "admin") return fail("Du kannst dir die Admin-Rolle nicht selbst entziehen");
        var u = USERS[a.uid.slice(2)]; u.role = a.new_role; u.player = a.new_player;
      }
      return ok(null);
    }

    var functions = {
      invoke: function (name, o) {
        log({ op: "invoke", name: name, body: o.body });
        if (name == "notify" && o.body.type == "testpush") { // spiegelt supabase/functions/notify (testpush)
          if (role() != "admin") return Promise.resolve({ data: null, error: { message: "non-2xx", context: { json: function () { return Promise.resolve({ error: "Nur die Spielleitung darf Test-Benachrichtigungen verschicken" }) } } } });
          var n = +(localStorage.getItem("__mock_pushdevs") || 0);
          if (!n) return Promise.resolve({ data: null, error: { message: "non-2xx", context: { json: function () { return Promise.resolve({ error: "Auf keinem Gerät aktiviert. Zuerst unter Training „Benachrichtigungen aktivieren“ tippen." }) } } } });
          return Promise.resolve({ data: { sent: n, devices: n, errors: [] }, error: null });
        }
        if (name == "notify" && o.body.type == "testmail") { // spiegelt supabase/functions/notify (testmail)
          if (role() != "admin") return Promise.resolve({ data: null, error: { message: "Edge Function returned a non-2xx status code", context: { json: function () { return Promise.resolve({ error: "Nur die Spielleitung darf Test-Mails verschicken" }) } } } });
          if (localStorage.getItem("__mock_brevo") != "1") return Promise.resolve({ data: null, error: { message: "Edge Function returned a non-2xx status code", context: { json: function () { return Promise.resolve({ error: "BREVO_API_KEY oder MAIL_FROM fehlt (Supabase → Edge Functions → Secrets)" }) } } } });
          return Promise.resolve({ data: { ok: true, to: get(SESS).user.email }, error: null });
        }
        if (name == "passwort") { // spiegelt supabase/functions/passwort: gleiche Antwort für jede gültige Adresse; __mock_reset_err: Fehler (z. B. Sperre) simulieren
          var pe = function (m) { return Promise.resolve({ data: null, error: { message: "Edge Function returned a non-2xx status code", context: { json: function () { return Promise.resolve({ error: m }) } } } }) };
          var fe = localStorage.getItem("__mock_reset_err"), pm = String(o.body.email || "").trim().toLowerCase();
          if (fe) return pe(fe);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(pm)) return pe("Bitte eine gültige Mail-Adresse eingeben.");
          if (USERS[pm]) log({ op: "mail", to: pm, kind: "recovery" }); // nur sichtbar im Test, nie in der Antwort
          return ok({ ok: true });
        }
        if (name == "invite") { // spiegelt supabase/functions/invite (vereinfacht), Einladungen in localStorage
          var b = o.body, r = role(), L = get("__mock_invites") || [], sv = function () { set("__mock_invites", L) };
          var err = function (m) { return Promise.resolve({ data: null, error: { message: "non-2xx", context: { json: function () { return Promise.resolve({ error: m }) } } } }) };
          var open = function (t) { return L.filter(function (x) { return x.token == t && !x.used && x.expires_at > new Date().toISOString() })[0] };
          if (b.action == "check") { var c = open(b.token); return c ? ok({ ok: true, player: c.player, role: c.role }) : err("Dieser Einladungslink ist ungültig, abgelaufen oder wurde schon verwendet.") }
          if (b.action == "join") {
            var j = open(b.token), em = String(b.email || "").trim().toLowerCase();
            if (!j) return err("Dieser Einladungslink ist ungültig, abgelaufen oder wurde schon verwendet.");
            if (String(b.password || "").length < 8) return err("Das Passwort braucht mindestens 8 Zeichen.");
            if (USERS[em]) return err("Diese Adresse hat bereits ein Konto. Bitte normal anmelden.");
            USERS[em] = { pw: b.password, role: j.role, player: j.player, name: j.player }; j.used = true; sv(); return ok({ ok: true, email: em });
          }
          if (r != "admin" && r != "captain") return err("Nur Spielleitung und Captains dürfen einladen.");
          if (b.action == "create") {
            if (b.role != "player" && r != "admin") return err("Nur die Spielleitung darf Captains oder Spielleitung einladen.");
            var t = "T" + String(L.length + 1).padStart(42, "x"), exp = new Date(Date.now() + 7 * 864e5).toISOString();
            L.push({ id: L.length + 1, token: t, role: b.role, player: b.player, by: uid(), expires_at: exp }); sv(); return ok({ ok: true, token: t, expires_at: exp });
          }
          if (b.action == "list") return ok({ ok: true, items: L.filter(function (x) { return !x.used }).map(function (x) { return { id: x.id, player: x.player, role: x.role, expires_at: x.expires_at, mine: mineOf(x, x.by) } }).reverse() });
          if (b.action == "revoke") { L = L.filter(function (x) { return x.id != b.id || (r != "admin" && !mineOf(x, x.by)) }); sv(); return ok({ ok: true }) } // Captains nur eigene
        }
        if (name == "feedback") {
          // wie supabase-js bei HTTP-Fehlern: data = null, Server-Antwort steckt in error.context (Response)
          if (o.body.title == "zu viele") return Promise.resolve({ data: null, error: { message: "Edge Function returned a non-2xx status code",
            context: { json: function () { return Promise.resolve({ error: "Maximal 5 Vorschläge pro Tag." }) } } } });
          var fb = get("__mock_feedback") || []; fb.push({ title: o.body.title, status: "neu", created_at: new Date().toISOString(), user_id: uid() }); set("__mock_feedback", fb);
          return ok({ queued: true, id: fb.length });
        }
        return ok({ sent: 1 });
      }
    };

    function channel() {
      var c = { on: function (t, f, cb) { c.cb = cb; return c }, subscribe: function () { chans.push(c); return c } };
      return c;
    }

    return { auth: auth, from: from, rpc: rpc, functions: functions, channel: channel,
      removeChannel: function (c) { chans = chans.filter(function (x) { return x !== c }) } };
  }

  // Nicht überschreibbar, damit die echte Bibliothek (falls sie doch lädt) den Mock nicht ersetzt.
  Object.defineProperty(window, "supabase", { value: { createClient: createClient }, writable: false, configurable: false });
  window.IM_CONFIG = {
    url: "https://mock.supabase.test", key: "mock-anon-key", providers: JSON.parse(localStorage.getItem("__mock_providers") || '["google","azure"]'),
    vapidPublicKey: localStorage.getItem("__mock_vapid") || ""
  };
})();
