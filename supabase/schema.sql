-- Bolão TGA 2026 — esquema do banco (Supabase / Postgres)
-- Rode este arquivo inteiro no SQL Editor do Supabase, uma única vez.
-- Todas as escritas passam por funções (RPC) que aplicam as regras do PLANO.md.
-- As tabelas são só leitura para o público; escrita direta é bloqueada por RLS.

create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── Tabelas ─────────────────────────

create table public.settings (
  id int primary key default 1 check (id = 1),
  locked boolean not null default false,
  finished boolean not null default false,
  locked_at timestamptz
);
insert into public.settings default values;

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 30),          -- login (usado com o PIN)
  display_name text check (char_length(btrim(display_name)) between 1 and 30),  -- nome que aparece no site
  avatar_url text,
  is_admin boolean not null default false,
  unlocked boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index profiles_name_key on public.profiles (lower(btrim(name)));
-- Avatar = um personagem da galeria (site/chars/). Cada personagem só pode ter um dono.
alter table public.profiles add constraint profiles_avatar_check check (avatar_url is null or avatar_url ~ '^chars/[a-z0-9_]+\.jpg$');
create unique index profiles_avatar_key on public.profiles (avatar_url) where avatar_url is not null;

-- Cada aparelho (sessão anônima) aponta para um participante. Uma pessoa pode ter vários aparelhos.
create table public.devices (
  user_id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- PIN fica numa tabela sem nenhuma política de leitura: ninguém lê pelo site.
create table public.profile_secrets (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  pin_hash text not null,
  failed_attempts int not null default 0
);

create table public.category_results (
  category_id text primary key,
  nominee_id text not null,
  updated_at timestamptz not null default now()
);

create table public.category_votes (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  category_id text not null check (char_length(category_id) <= 60),
  nominee_id text not null check (char_length(nominee_id) <= 60),
  updated_at timestamptz not null default now(),
  adjusted boolean not null default false,
  primary key (profile_id, category_id)
);

create table public.predictions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 3 and 200),
  created_at timestamptz not null default now(),
  removed boolean not null default false,
  removed_reason text,
  merged_into uuid references public.predictions(id) on delete set null,
  happened boolean not null default false,
  annulled boolean not null default false,
  adjusted boolean not null default false
);

create table public.prediction_votes (
  prediction_id uuid not null references public.predictions(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  vote boolean not null,
  updated_at timestamptz not null default now(),
  adjusted boolean not null default false,
  primary key (prediction_id, profile_id)
);

create table public.reports (
  prediction_id uuid not null references public.predictions(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (reason in ('obvious', 'duplicate', 'other')),
  duplicate_of uuid references public.predictions(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (prediction_id, profile_id)
);

-- Texto da denúncia "Outros": só o admin lê (veja a política abaixo).
create table public.report_notes (
  prediction_id uuid not null,
  profile_id uuid not null,
  note text not null check (char_length(btrim(note)) between 3 and 300),
  primary key (prediction_id, profile_id),
  foreign key (prediction_id, profile_id) references public.reports(prediction_id, profile_id) on delete cascade
);

create table public.flags (
  prediction_id uuid not null references public.predictions(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  claim boolean not null,           -- true = "Aconteceu!", false = "Isso não aconteceu"
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  primary key (prediction_id, profile_id)
);

-- ───────────────────────── Leitura pública (RLS) ─────────────────────────

alter table public.settings         enable row level security;
alter table public.profiles         enable row level security;
alter table public.profile_secrets  enable row level security;
alter table public.devices          enable row level security;
alter table public.category_results enable row level security;
alter table public.category_votes   enable row level security;
alter table public.predictions      enable row level security;
alter table public.prediction_votes enable row level security;
alter table public.reports          enable row level security;
alter table public.flags            enable row level security;
alter table public.report_notes     enable row level security;

create policy read_all on public.settings         for select using (true);
create policy read_all on public.profiles         for select using (true);
create policy read_all on public.category_results for select using (true);
create policy read_all on public.category_votes   for select using (true);
create policy read_all on public.predictions      for select using (true);
create policy read_all on public.prediction_votes for select using (true);
create policy read_all on public.reports          for select using (true);
create policy read_all on public.flags            for select using (true);
create policy read_own on public.devices for select using (user_id = auth.uid());
-- profile_secrets: sem política nenhuma = inacessível pelo site.

-- ───────────────────────── Funções auxiliares ─────────────────────────

create function public.me() returns uuid
language sql stable security definer set search_path = public as $$
  select profile_id from devices where user_id = auth.uid()
$$;

create function public.am_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_admin from devices d join profiles p on p.id = d.profile_id where d.user_id = auth.uid()), false)
$$;

-- Texto das denúncias "Outros": só o admin lê.
create policy admin_only on public.report_notes for select using (am_admin());

-- Decide em nome de quem a ação é feita e se ela é permitida.
-- Retorna o profile alvo; marca "adjusted" quando é ajuste do admin ou pós-trancamento.
create function public._actor(p_target uuid, out target uuid, out adjusted boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := me();
  v_locked boolean;
  v_unlocked boolean;
begin
  if v_me is null then raise exception 'Entre no bolão primeiro.'; end if;
  select locked into v_locked from settings where id = 1;
  target := coalesce(p_target, v_me);
  if target <> v_me then
    if not am_admin() then raise exception 'Só o admin pode agir por outra pessoa.'; end if;
    adjusted := true;
    return;
  end if;
  if am_admin() then
    adjusted := v_locked;
    return;
  end if;
  select unlocked into v_unlocked from profiles where id = v_me;
  if v_locked and not v_unlocked then raise exception 'A votação está trancada.'; end if;
  adjusted := v_locked;
end $$;

create function public._require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not am_admin() then raise exception 'Apenas o admin pode fazer isso.'; end if;
end $$;

-- ───────────────────────── Cadastro e login ─────────────────────────

create function public._check_avatar(p_avatar text, p_self uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_avatar is null then return; end if;
  if p_avatar !~ '^chars/[a-z0-9_]+\.jpg$' then raise exception 'Personagem inválido.'; end if;
  if exists (select 1 from profiles where avatar_url = p_avatar and id is distinct from p_self) then
    raise exception 'Esse personagem já foi escolhido por outra pessoa.';
  end if;
end $$;

-- Primeira pessoa a se cadastrar vira admin.
create function public.join_pool(p_name text, p_pin text, p_avatar text default null) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sessão inválida.'; end if;
  if me() is not null then raise exception 'Você já está cadastrado.'; end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'O PIN deve ter de 4 a 8 números.'; end if;
  if exists (select 1 from profiles where lower(btrim(name)) = lower(btrim(p_name))) then
    raise exception 'Esse nome já existe. Use "Já tenho cadastro".';
  end if;
  if exists (select 1 from profiles where lower(btrim(display_name)) = lower(btrim(p_name))) then
    raise exception 'Esse nome já está sendo usado por outra pessoa no bolão.';
  end if;
  perform _check_avatar(p_avatar, null);
  insert into profiles (name, avatar_url, is_admin)
  values (btrim(p_name), p_avatar, not exists (select 1 from profiles))
  returning id into v_id;
  insert into devices (user_id, profile_id) values (auth.uid(), v_id);
  insert into profile_secrets (profile_id, pin_hash) values (v_id, crypt(p_pin, gen_salt('bf')));
  return v_id;
end $$;

-- Entrar em outro aparelho com nome + PIN. Retorna null se o PIN estiver errado.
create function public.login_pool(p_name text, p_pin text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_hash text; v_fail int;
begin
  if auth.uid() is null then raise exception 'Sessão inválida.'; end if;
  select p.id, s.pin_hash, s.failed_attempts into v_id, v_hash, v_fail
  from profiles p join profile_secrets s on s.profile_id = p.id
  where lower(btrim(p.name)) = lower(btrim(p_name));
  if v_id is null then raise exception 'Nome não encontrado.'; end if;
  if v_fail >= 10 then raise exception 'Muitas tentativas. Peça ao admin para redefinir seu PIN.'; end if;
  if crypt(p_pin, v_hash) <> v_hash then
    -- Não lança erro aqui: um erro desfaria o contador de tentativas.
    update profile_secrets set failed_attempts = failed_attempts + 1 where profile_id = v_id;
    return null;
  end if;
  update profile_secrets set failed_attempts = 0 where profile_id = v_id;
  insert into devices (user_id, profile_id) values (auth.uid(), v_id)
  on conflict (user_id) do update set profile_id = excluded.profile_id, created_at = now();
  return v_id;
end $$;

-- Nome de exibição: vazio volta a mostrar o login. Não pode repetir o nome visível de outra pessoa.
create function public.set_display_name(p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if me() is null then raise exception 'Entre no bolão primeiro.'; end if;
  if v_name is not null and char_length(v_name) > 30 then raise exception 'Use no máximo 30 caracteres.'; end if;
  if v_name is not null and exists (
    select 1 from profiles
    where id <> me() and lower(btrim(coalesce(display_name, name))) = lower(v_name)
  ) then
    raise exception 'Esse nome já está sendo usado por outra pessoa no bolão.';
  end if;
  update profiles set display_name = v_name where id = me();
end $$;

create function public.set_avatar(p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if me() is null then raise exception 'Entre no bolão primeiro.'; end if;
  perform _check_avatar(p_url, me());
  update profiles set avatar_url = p_url where id = me();
end $$;

-- ───────────────────────── Votos nas categorias ─────────────────────────

create function public.vote_category(p_category text, p_nominee text, p_target uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare a record;
begin
  select * into a from _actor(p_target);
  if exists (select 1 from category_results where category_id = p_category) then
    raise exception 'Essa categoria já tem vencedor: não dá mais para votar nela.';
  end if;
  if p_nominee is null then
    delete from category_votes where profile_id = a.target and category_id = p_category;
  else
    insert into category_votes (profile_id, category_id, nominee_id, updated_at, adjusted)
    values (a.target, p_category, p_nominee, now(), a.adjusted)
    on conflict (profile_id, category_id) do update
      set nominee_id = excluded.nominee_id, updated_at = now(),
          adjusted = category_votes.adjusted or excluded.adjusted;
  end if;
end $$;

-- ───────────────────────── Previsões ─────────────────────────

create function public.create_prediction(p_text text, p_bet boolean, p_target uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a record; v_id uuid;
begin
  select * into a from _actor(p_target);
  if p_bet is null then raise exception 'Escolha sua aposta (Sim ou Não).'; end if;
  insert into predictions (author_id, text, adjusted) values (a.target, btrim(p_text), a.adjusted) returning id into v_id;
  insert into prediction_votes (prediction_id, profile_id, vote, adjusted) values (v_id, a.target, p_bet, a.adjusted);
  return v_id;
end $$;

create function public.vote_prediction(p_prediction uuid, p_vote boolean, p_target uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare a record; v_author uuid; v_closed boolean;
begin
  select * into a from _actor(p_target);
  select author_id, (happened or annulled) into v_author, v_closed from predictions where id = p_prediction and not removed;
  if v_author is null then raise exception 'Previsão não encontrada.'; end if;
  if v_closed then raise exception 'Essa previsão já foi decidida: não dá mais para votar nela.'; end if;
  if p_vote is null then
    if v_author = a.target then raise exception 'O autor precisa manter uma aposta.'; end if;
    delete from prediction_votes where prediction_id = p_prediction and profile_id = a.target;
  else
    insert into prediction_votes (prediction_id, profile_id, vote, updated_at, adjusted)
    values (p_prediction, a.target, p_vote, now(), a.adjusted)
    on conflict (prediction_id, profile_id) do update
      set vote = excluded.vote, updated_at = now(),
          adjusted = prediction_votes.adjusted or excluded.adjusted;
  end if;
end $$;

-- Denúncia: só enquanto a votação estiver aberta (para quem denuncia).
create function public.report_prediction(p_prediction uuid, p_reason text, p_duplicate_of uuid default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a record; v_author uuid;
begin
  select * into a from _actor(null);
  select author_id into v_author from predictions where id = p_prediction and not removed;
  if v_author is null then raise exception 'Previsão não encontrada.'; end if;
  if v_author = a.target then raise exception 'Você não pode denunciar sua própria previsão.'; end if;
  if p_reason is null then
    delete from reports where prediction_id = p_prediction and profile_id = a.target;
    return;
  end if;
  if p_reason = 'duplicate' then
    if p_duplicate_of is null or p_duplicate_of = p_prediction
       or not exists (select 1 from predictions where id = p_duplicate_of and not removed) then
      raise exception 'Escolha a previsão repetida.';
    end if;
  else
    p_duplicate_of := null;
  end if;
  if p_reason = 'other' and char_length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'Explique o motivo da denúncia.';
  end if;
  insert into reports (prediction_id, profile_id, reason, duplicate_of)
  values (p_prediction, a.target, p_reason, p_duplicate_of)
  on conflict (prediction_id, profile_id) do update
    set reason = excluded.reason, duplicate_of = excluded.duplicate_of, created_at = now();
  delete from report_notes where prediction_id = p_prediction and profile_id = a.target;
  if p_reason = 'other' then
    insert into report_notes (prediction_id, profile_id, note) values (p_prediction, a.target, btrim(p_note));
  end if;
end $$;

-- Aviso "Aconteceu!" / "Isso não aconteceu": só depois de trancar e antes de encerrar.
create function public.flag_prediction(p_prediction uuid, p_claim boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid := me(); s record;
begin
  if v_me is null then raise exception 'Entre no bolão primeiro.'; end if;
  select * into s from settings where id = 1;
  if not s.locked or s.finished then raise exception 'Avisos só durante o show.'; end if;
  if not exists (select 1 from predictions where id = p_prediction and not removed) then
    raise exception 'Previsão não encontrada.';
  end if;
  if p_claim is null then
    delete from flags where prediction_id = p_prediction and profile_id = v_me;
  else
    insert into flags (prediction_id, profile_id, claim, note)
    values (p_prediction, v_me, p_claim, nullif(btrim(p_note), ''))
    on conflict (prediction_id, profile_id) do update
      set claim = excluded.claim, note = excluded.note, created_at = now();
  end if;
end $$;

-- ───────────────────────── Admin ─────────────────────────

create function public.admin_set_locked(p_locked boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update settings set locked = p_locked, locked_at = case when p_locked then now() else null end where id = 1;
  if p_locked then update profiles set unlocked = false where unlocked; end if;
end $$;

create function public.admin_set_finished(p_finished boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update settings set finished = p_finished where id = 1;
end $$;

create function public.admin_set_unlocked(p_profile uuid, p_unlocked boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update profiles set unlocked = p_unlocked where id = p_profile;
end $$;

create function public.admin_set_winner(p_category text, p_nominee text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  if p_nominee is null then
    delete from category_results where category_id = p_category;
  else
    insert into category_results (category_id, nominee_id) values (p_category, p_nominee)
    on conflict (category_id) do update set nominee_id = excluded.nominee_id, updated_at = now();
  end if;
end $$;

create function public.admin_set_happened(p_prediction uuid, p_happened boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update predictions set happened = p_happened where id = p_prediction;
end $$;

create function public.admin_set_annulled(p_prediction uuid, p_annulled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update predictions set annulled = p_annulled where id = p_prediction;
end $$;

create function public.admin_remove_prediction(p_prediction uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update predictions set removed = true, removed_reason = p_reason where id = p_prediction;
end $$;

create function public.admin_restore_prediction(p_prediction uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  update predictions set removed = false, removed_reason = null, merged_into = null where id = p_prediction;
end $$;

-- Repetida: remove p_remove e move os votos para p_keep (só de quem ainda não votou lá).
-- p_invert = true inverte os votos movidos (Sim vira Não e vice-versa).
create function public.admin_merge_prediction(p_remove uuid, p_keep uuid, p_invert boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  if p_remove = p_keep then raise exception 'Escolha previsões diferentes.'; end if;
  if not exists (select 1 from predictions where id = p_keep and not removed) then
    raise exception 'A previsão que vai ficar não existe mais.';
  end if;
  insert into prediction_votes (prediction_id, profile_id, vote, updated_at, adjusted)
  select p_keep, profile_id, case when p_invert then not vote else vote end, now(), (select locked from settings where id = 1)
  from prediction_votes where prediction_id = p_remove
  on conflict (prediction_id, profile_id) do nothing;
  update predictions set removed = true, removed_reason = 'duplicate', merged_into = p_keep where id = p_remove;
end $$;

create function public.admin_clear_reports(p_prediction uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  delete from reports where prediction_id = p_prediction;
end $$;

create function public.admin_clear_flags(p_prediction uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  delete from flags where prediction_id = p_prediction;
end $$;

create function public.admin_reset_pin(p_profile uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _require_admin();
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'O PIN deve ter de 4 a 8 números.'; end if;
  update profile_secrets set pin_hash = crypt(p_pin, gen_salt('bf')), failed_attempts = 0 where profile_id = p_profile;
end $$;

create function public.admin_delete_profile(p_profile uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin();
  if p_profile = me() then raise exception 'Você não pode apagar a si mesmo.'; end if;
  delete from profiles where id = p_profile;
end $$;

-- Só usuários logados (inclusive anônimos) chamam as funções.
revoke all on public.profile_secrets from anon, authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- ───────────────────────── Tempo real ─────────────────────────

alter publication supabase_realtime add table
  public.settings, public.profiles, public.category_results, public.category_votes,
  public.predictions, public.prediction_votes, public.reports, public.flags, public.report_notes;
