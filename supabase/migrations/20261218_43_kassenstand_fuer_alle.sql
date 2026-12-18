-- Kassenstand für alle Mitglieder (#203, Folge). Idempotent.
--
-- Den Kassenstand (bezahlte Geldstrafen + Einzahlungen − Auszahlungen) und die Summen der Ein- und Auszahlungen sehen alle
-- angemeldeten Mitglieder. Die einzelnen Buchungen (Kassenbuch: Bemerkung, Betrag, wer gebucht hat) bleiben nur für
-- Strafenchef und Spielleitung: Die RLS von cash_entries bleibt unverändert, diese Funktion liefert nur die Summen.
-- Sachstrafen (item) zählen nicht. Ohne Login nicht ausführbar; angemeldet ohne Mitgliedschaft: Fehler.
create or replace function public.cash_balance() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  b numeric; e numeric; a numeric;
begin
  if auth.uid() is null or not exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'Nur für Mitglieder';
  end if;
  select coalesce(sum(amount), 0) into b from public.penalties where paid and item is null;
  select coalesce(sum(amount) filter (where kind = 'ein'), 0), coalesce(sum(amount) filter (where kind = 'aus'), 0) into e, a from public.cash_entries;
  return json_build_object('bezahlt', b, 'ein', e, 'aus', a, 'stand', b + e - a);
end $$;
revoke execute on function public.cash_balance() from public, anon;
grant execute on function public.cash_balance() to authenticated, service_role;
