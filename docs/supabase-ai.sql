-- 用語カードのAI判定で使う「1日の回数」の記録(Supabase の SQL Editor で実行する)
-- Edge Function(supabase/functions/judge-term)が、AIを呼ぶ前に use_ai_quota を呼んで数える
-- 何度実行しても大丈夫な書き方にしてある(表がすでにあれば作らない・関数は作り直す)

-- 1人1日1行。何回AIを呼んだか
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);

-- RLS はオンにして、ポリシーは作らない = 誰も直接は読み書きできない
-- (数えるのは下の関数だけ。勝手に count を0に戻されないように)
alter table public.ai_usage enable row level security;

-- 前の版(上限を受け取って true/false を返していた)を消してから作り直す
drop function if exists public.use_ai_quota(int);
drop function if exists public.use_ai_quota();
drop function if exists public.ai_usage_today();

-- 今日の回数を1つ増やして、増やしたあとの回数を返す(上限を超えたかの判断は Edge Function でする)
-- security definer = この関数だけは表を書き換えてよい。誰の分かは auth.uid()(ログインしている本人)で決まる
create function public.use_ai_quota()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if auth.uid() is null then
    return null;   -- ログインしていない
  end if;
  insert into public.ai_usage (user_id, day, count)
  values (auth.uid(), (now() at time zone 'Asia/Tokyo')::date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  returning count into n;
  return n;
end;
$$;

-- 今日すでに何回使ったか(増やさずに見るだけ。「のこり○回」の表示に使う)
create function public.ai_usage_today()
returns int
language sql
security definer
set search_path = ''
as $$
  select coalesce(
    (select count from public.ai_usage
      where user_id = auth.uid() and day = (now() at time zone 'Asia/Tokyo')::date),
    0);
$$;

-- 呼べるのはログインした人だけ
revoke all on function public.use_ai_quota() from public, anon;
revoke all on function public.ai_usage_today() from public, anon;
grant execute on function public.use_ai_quota() to authenticated;
grant execute on function public.ai_usage_today() to authenticated;
