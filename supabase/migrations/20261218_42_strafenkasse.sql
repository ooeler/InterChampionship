-- Strafenkasse (#203): Strafen als bezahlt markieren (mit Datum) und ein einfaches Kassenbuch (Ein- und Auszahlungen). Idempotent.
--
-- Kassenstand = bezahlte Geldstrafen + Einzahlungen − Auszahlungen.
-- „Als bezahlt markieren“ bucht bewusst nichts ins Kassenbuch: Die Strafe selbst ist der Beleg. So gibt es keine doppelten
-- Buchungen, und „wieder offen“ macht die Bezahlung vollständig rückgängig. Das Kassenbuch ist für alles andere da
-- (z. B. Anfangsbestand, Spenden, Auszahlung für den Winterevent).
--
-- Kasse führen (Strafen als bezahlt markieren, Buchungen erfassen und löschen, Kassenbuch lesen): Strafenchef und Spielleitung.
-- Strafen erfassen dürfen weiterhin auch Captains (can_fine), offene Strafen löschen ebenfalls; bezahlte nur die Kasse.
-- Strafen lesen weiterhin alle Mitglieder (inkl. bezahlt und Datum der Bezahlung).

-- Darf die angemeldete Person die Kasse führen? (Spielleitung oder Zusatzrolle Strafenchef)
create or replace function public.can_cash() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' or strafen from public.members where user_id = auth.uid()), false)
$$;
revoke execute on function public.can_cash() from public, anon;
grant execute on function public.can_cash() to authenticated, service_role;

-- ── Strafen: Datum der Bezahlung und wer sie markiert hat ──
alter table public.penalties add column if not exists paid_on date;
alter table public.penalties add column if not exists paid_by uuid references auth.users(id) on delete set null;
do $$ begin
  -- bisher bezahlte Strafen behalten paid_on = null (Datum unbekannt); offene Strafen haben nie ein Bezahl-Datum
  if not exists (select 1 from pg_constraint where conname = 'penalties_paid_on_nur_bezahlt') then
    alter table public.penalties add constraint penalties_paid_on_nur_bezahlt check (paid or (paid_on is null and paid_by is null));
  end if;
end $$;

-- Erfasst von, Erfasst am und Bezahl-Datum setzt der Server, nicht das Gerät.
-- Ohne Login (Service-Rolle, Wiederherstellung) bleibt alles, wie es kommt.
create or replace function public.guard_penalty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    if not public.can_cash() then new.paid := false; end if; -- Captains erfassen nur offene Strafen
    if new.paid then
      new.paid_on := (now() at time zone 'Europe/Zurich')::date;
      new.paid_by := auth.uid();
    else
      new.paid_on := null;
      new.paid_by := null;
    end if;
    return new;
  end if;
  -- Beim Löschen eines Kontos setzt der Fremdschlüssel (on delete set null) created_by/paid_by auf null; das darf der
  -- Trigger nicht rückgängig machen, sonst scheitert das Löschen. Geleert wird darum nur, wenn das Konto nicht mehr existiert.
  if new.created_by is not null or exists (select 1 from auth.users where id = old.created_by) then
    new.created_by := old.created_by;
  end if;
  new.created_at := old.created_at;
  if new.paid is distinct from old.paid then
    if new.paid then
      new.paid_on := (now() at time zone 'Europe/Zurich')::date;
      new.paid_by := auth.uid();
    else
      new.paid_on := null;
      new.paid_by := null;
    end if;
  else
    new.paid_on := old.paid_on;
    if new.paid_by is not null or exists (select 1 from auth.users where id = old.paid_by) then
      new.paid_by := old.paid_by;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_penalty() from public, anon;
drop trigger if exists guard_penalty on public.penalties;
create trigger guard_penalty before insert or update on public.penalties for each row execute function public.guard_penalty();

-- Ändern (= bezahlt/offen) nur noch die Kasse; löschen: Kasse jede Strafe, Captains nur offene
drop policy if exists "Strafen ändern" on public.penalties;
drop policy if exists "Strafen löschen" on public.penalties;
create policy "Strafen ändern" on public.penalties for update to authenticated using (public.can_cash()) with check (public.can_cash());
create policy "Strafen löschen" on public.penalties for delete to authenticated using (public.can_cash() or (public.can_fine() and not paid));

-- ── Kassenbuch: Einzahlungen und Auszahlungen ──
create table if not exists public.cash_entries (
  id         bigint generated always as identity primary key,
  kind       text not null constraint cash_entries_art check (kind in ('ein', 'aus')),
  -- CHF, positiv, höchstens 2 Nachkommastellen, höchstens 10'000 pro Buchung
  amount     numeric not null constraint cash_entries_betrag check (amount > 0 and amount <= 10000 and amount = round(amount, 2)),
  note       text not null constraint cash_entries_bemerkung check (length(btrim(note)) between 1 and 200 and length(note) <= 200),
  by_name    text constraint cash_entries_von check (by_name is null or length(by_name) between 1 and 80),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cash_entries_created_at on public.cash_entries (created_at);
alter table public.cash_entries enable row level security;
revoke all on table public.cash_entries from anon, public;
revoke update, truncate, references, trigger on table public.cash_entries from authenticated;
grant select, insert, delete on table public.cash_entries to authenticated;

-- Erfasst von (Konto und angezeigter Name) und Zeitpunkt setzt der Server
create or replace function public.guard_cash_entry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  new.created_by := auth.uid();
  new.created_at := now();
  new.note := btrim(new.note);
  new.by_name := coalesce((select coalesce(nullif(btrim(player), ''), case when role = 'admin' then 'Spielleitung' else 'Mitglied' end)
                             from public.members where user_id = auth.uid()), 'Mitglied');
  return new;
end $$;
revoke execute on function public.guard_cash_entry() from public, anon;
drop trigger if exists guard_cash_entry on public.cash_entries;
create trigger guard_cash_entry before insert on public.cash_entries for each row execute function public.guard_cash_entry();

-- Lesen, buchen und löschen (= korrigieren) nur die Kasse; Ändern gibt es nicht (falsche Buchung löschen und neu buchen)
drop policy if exists "Kassenbuch lesen" on public.cash_entries;
drop policy if exists "Kassenbuch buchen" on public.cash_entries;
drop policy if exists "Kassenbuch löschen" on public.cash_entries;
create policy "Kassenbuch lesen" on public.cash_entries for select to authenticated using (public.can_cash());
create policy "Kassenbuch buchen" on public.cash_entries for insert to authenticated with check (public.can_cash());
create policy "Kassenbuch löschen" on public.cash_entries for delete to authenticated using (public.can_cash());
