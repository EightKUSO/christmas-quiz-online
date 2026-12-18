-- Holly Jolly Quiz Night: run this entire file in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.quiz_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  status text not null default 'lobby' check (status in ('lobby','playing','finished')),
  current_question integer not null default -1,
  host_token text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.quiz_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  nickname text not null,
  token text not null,
  score integer not null default 0,
  created_at timestamptz not null default now(),
  unique(room_id,nickname)
);
create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  position integer not null,
  kind text not null check (kind in ('choice','text')),
  prompt text not null,
  options jsonb not null default '[]'::jsonb,
  correct_answers jsonb not null default '[]'::jsonb,
  image_url text,
  option_images jsonb not null default '[]'::jsonb,
  time_limit integer not null default 20,
  points integer not null default 1000,
  created_at timestamptz not null default now(),
  unique(room_id,position)
);
create table if not exists public.quiz_answers (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  question_id uuid not null references public.quiz_questions(id) on delete cascade,
  participant_id uuid not null references public.quiz_participants(id) on delete cascade,
  answer text not null,
  is_correct boolean,
  points_awarded integer not null default 0,
  created_at timestamptz not null default now(),
  unique(question_id,participant_id)
);

alter table public.quiz_rooms enable row level security;
alter table public.quiz_participants enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_answers enable row level security;
-- No direct table policies: all access is mediated by the SECURITY DEFINER RPCs below.

create or replace function public.quiz_create_room(p_title text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_code text;
begin
  loop
    v_code := upper(substr(encode(gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from quiz_rooms where code=v_code);
  end loop;
  insert into quiz_rooms(code,title,host_token) values(v_code,left(coalesce(nullif(trim(p_title),''),'クリスマス・クイズ大会'),80),encode(gen_random_bytes(24),'hex')) returning * into v_room;
  return jsonb_build_object('id',v_room.id,'code',v_room.code,'title',v_room.title,'status',v_room.status,'current_question',v_room.current_question,'host_token',v_room.host_token);
end $$;

create or replace function public.quiz_join_room(p_code text,p_nickname text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_player public.quiz_participants; v_name text;
begin
  v_name:=left(trim(coalesce(p_nickname,'')),20);
  if v_name='' then raise exception 'ニックネームを入力してください'; end if;
  select * into v_room from quiz_rooms where code=upper(trim(p_code));
  if not found then raise exception '参加コードが見つかりません'; end if;
  if v_room.status='finished' then raise exception 'この大会は終了しています'; end if;
  if exists(select 1 from quiz_participants where room_id=v_room.id and nickname=v_name) then raise exception 'そのニックネームは使用されています'; end if;
  insert into quiz_participants(room_id,nickname,token) values(v_room.id,v_name,encode(gen_random_bytes(24),'hex')) returning * into v_player;
  return jsonb_build_object('room',jsonb_build_object('id',v_room.id,'code',v_room.code,'title',v_room.title,'status',v_room.status,'current_question',v_room.current_question),'player',jsonb_build_object('id',v_player.id,'nickname',v_player.nickname,'score',v_player.score,'token',v_player.token));
end $$;

create or replace function public.quiz_get_state(p_room_id uuid,p_host_token text default null,p_player_token text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_is_host boolean; v_player_id uuid; v_questions jsonb; v_answers jsonb;
begin
  select * into v_room from quiz_rooms where id=p_room_id;
  if not found then raise exception 'ルームがありません'; end if;
  v_is_host := p_host_token is not null and p_host_token=v_room.host_token;
  if not v_is_host and p_player_token is not null then
    select id into v_player_id from quiz_participants where room_id=p_room_id and token=p_player_token;
  end if;
  if not v_is_host and v_player_id is null then raise exception 'アクセス権がありません'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'position',q.position,'kind',q.kind,'prompt',q.prompt,'options',q.options,
    'image_url',q.image_url,'option_images',q.option_images,'time_limit',q.time_limit,'points',q.points,
    'correct_answers',case when v_is_host then q.correct_answers else '[]'::jsonb end
  ) order by q.position),'[]'::jsonb) into v_questions from quiz_questions q where q.room_id=p_room_id;

  select coalesce(jsonb_agg(jsonb_build_object('participant_id',a.participant_id,'answer',a.answer,'is_correct',a.is_correct,'points_awarded',a.points_awarded)),'[]'::jsonb)
  into v_answers from quiz_answers a join quiz_questions q on q.id=a.question_id
  where a.room_id=p_room_id and q.position=v_room.current_question;

  return jsonb_build_object(
    'room',jsonb_build_object('id',v_room.id,'code',v_room.code,'title',v_room.title,'status',v_room.status,'current_question',v_room.current_question),
    'players',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'nickname',p.nickname,'score',p.score) order by p.score desc,p.created_at),'[]'::jsonb) from quiz_participants p where p.room_id=p_room_id),
    'questions',v_questions,'answers',v_answers
  );
end $$;

create or replace function public.quiz_add_question(p_room_id uuid,p_host_token text,p_kind text,p_prompt text,p_options jsonb,p_correct_answers jsonb,p_image_url text,p_option_images jsonb,p_time_limit integer,p_points integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_pos integer; v_q public.quiz_questions;
begin
  select * into v_room from quiz_rooms where id=p_room_id for update;
  if not found or v_room.host_token<>p_host_token then raise exception '司会者認証に失敗しました'; end if;
  if v_room.status<>'lobby' then raise exception '開始後は問題を追加できません'; end if;
  if p_kind not in ('choice','text') or trim(coalesce(p_prompt,''))='' then raise exception '問題の入力が不正です'; end if;
  if p_kind='choice' and jsonb_array_length(p_options)<>4 then raise exception '四択は4つの選択肢が必要です'; end if;
  if jsonb_array_length(coalesce(p_correct_answers,'[]'::jsonb))=0 then raise exception '正解を設定してください'; end if;
  select coalesce(max(position)+1,0) into v_pos from quiz_questions where room_id=p_room_id;
  insert into quiz_questions(room_id,position,kind,prompt,options,correct_answers,image_url,option_images,time_limit,points)
  values(p_room_id,v_pos,p_kind,left(p_prompt,1000),coalesce(p_options,'[]'),p_correct_answers,p_image_url,coalesce(p_option_images,'[]'),greatest(5,least(p_time_limit,180)),greatest(0,least(p_points,100000))) returning * into v_q;
  return jsonb_build_object('id',v_q.id,'position',v_q.position);
end $$;

create or replace function public.quiz_host_start(p_room_id uuid,p_host_token text)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.quiz_rooms;
begin
  select * into v from quiz_rooms where id=p_room_id for update;
  if not found or v.host_token<>p_host_token then raise exception '司会者認証に失敗しました'; end if;
  if not exists(select 1 from quiz_questions where room_id=p_room_id) then raise exception '先に問題を登録してください'; end if;
  update quiz_rooms set status='playing',current_question=0 where id=p_room_id;
  return true;
end $$;

create or replace function public.quiz_host_next(p_room_id uuid,p_host_token text)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.quiz_rooms; v_count integer;
begin
  select * into v from quiz_rooms where id=p_room_id for update;
  if not found or v.host_token<>p_host_token then raise exception '司会者認証に失敗しました'; end if;
  select count(*) into v_count from quiz_questions where room_id=p_room_id;
  if v.status<>'playing' then raise exception '大会は進行中ではありません'; end if;
  if v.current_question+1>=v_count then update quiz_rooms set status='finished' where id=p_room_id;
  else update quiz_rooms set current_question=current_question+1 where id=p_room_id; end if;
  return true;
end $$;

create or replace function public.quiz_submit_answer(p_room_id uuid,p_player_token text,p_answer text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_player public.quiz_participants; v_q public.quiz_questions; v_correct boolean; v_points integer; v_clean text;
begin
  select * into v_room from quiz_rooms where id=p_room_id;
  if not found or v_room.status<>'playing' then raise exception '現在回答できません'; end if;
  select * into v_player from quiz_participants where room_id=p_room_id and token=p_player_token;
  if not found then raise exception '参加者認証に失敗しました'; end if;
  select * into v_q from quiz_questions where room_id=p_room_id and position=v_room.current_question;
  if not found then raise exception '問題がありません'; end if;
  if exists(select 1 from quiz_answers where question_id=v_q.id and participant_id=v_player.id) then raise exception '回答済みです'; end if;
  v_clean:=lower(regexp_replace(trim(normalize(coalesce(p_answer,''),NFKC)),'\s+','','g'));
  if v_q.kind='choice' then v_correct:=coalesce(v_q.correct_answers @> jsonb_build_array(p_answer),false);
  else
    v_correct:=exists(select 1 from jsonb_array_elements_text(v_q.correct_answers) x where lower(regexp_replace(trim(normalize(x,NFKC)),'\s+','','g'))=v_clean);
  end if;
  v_points:=case when v_correct then v_q.points else 0 end;
  insert into quiz_answers(room_id,question_id,participant_id,answer,is_correct,points_awarded)
  values(p_room_id,v_q.id,v_player.id,left(p_answer,1000),case when v_q.kind='choice' then v_correct else null end,v_points);
  update quiz_participants set score=score+v_points where id=v_player.id;
  return jsonb_build_object('accepted',true,'is_correct',case when v_q.kind='choice' then v_correct else null end,'points',v_points);
end $$;

create or replace function public.quiz_host_grade(p_room_id uuid,p_host_token text,p_participant_id uuid,p_points integer)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_room public.quiz_rooms; v_q public.quiz_questions; v_a public.quiz_answers; v_delta integer;
begin
  select * into v_room from quiz_rooms where id=p_room_id;
  if not found or v_room.host_token<>p_host_token then raise exception '司会者認証に失敗しました'; end if;
  select * into v_q from quiz_questions where room_id=p_room_id and position=v_room.current_question and kind='text';
  if not found then raise exception '筆記問題ではありません'; end if;
  select * into v_a from quiz_answers where question_id=v_q.id and participant_id=p_participant_id;
  if not found then raise exception '回答がありません'; end if;
  v_delta:=greatest(0,least(p_points,v_q.points))-v_a.points_awarded;
  update quiz_answers set points_awarded=greatest(0,least(p_points,v_q.points)),is_correct=(p_points>0) where id=v_a.id;
  update quiz_participants set score=score+v_delta where id=p_participant_id;
  return true;
end $$;

revoke all on all tables in schema public from anon, authenticated;
grant execute on function public.quiz_create_room(text) to anon, authenticated;
grant execute on function public.quiz_join_room(text,text) to anon, authenticated;
grant execute on function public.quiz_get_state(uuid,text,text) to anon, authenticated;
grant execute on function public.quiz_add_question(uuid,text,text,text,jsonb,jsonb,text,jsonb,integer,integer) to anon, authenticated;
grant execute on function public.quiz_host_start(uuid,text) to anon, authenticated;
grant execute on function public.quiz_host_next(uuid,text) to anon, authenticated;
grant execute on function public.quiz_submit_answer(uuid,text,text) to anon, authenticated;
grant execute on function public.quiz_host_grade(uuid,text,uuid,integer) to anon, authenticated;

-- Realtime: enable these tables in Database > Replication if the dashboard does not enable them automatically.
alter publication supabase_realtime add table public.quiz_rooms;
alter publication supabase_realtime add table public.quiz_participants;
alter publication supabase_realtime add table public.quiz_questions;
alter publication supabase_realtime add table public.quiz_answers;

-- Public image bucket. Uploaded images are publicly readable; only inserts are allowed for anon users.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('quiz-images','quiz-images',true,5242880,array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do update set public=true;
create policy "quiz images upload" on storage.objects for insert to anon, authenticated with check (bucket_id='quiz-images');
create policy "quiz images public read" on storage.objects for select to anon, authenticated using (bucket_id='quiz-images');
