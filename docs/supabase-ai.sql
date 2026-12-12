-- 用語カードのAI判定で使う「1日の回数」の記録(Supabase の SQL Editor で1回だけ実行する)
-- Edge Function(supabase/functions/judge-term)が、AIを呼ぶ前に use_ai_quota を呼んで数える

-- 1人1日1行。何回AIを呼んだか
create table public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);

-- RLS はオンにして、ポリシーは作らない = 誰も直接は読み書きできない
-- (数えるのは下の関数だけ。勝手に count を0に戻されないように)
alter table public.ai_usage enable row level security;

-- 今日の回数を1つ増やし、上限以内なら true を返す
-- security definer = この関数だけは表を書き換えてよい。誰の分かは auth.uid()(ログインしている本人)で決まる
create function public.use_ai_quota(max_per_day int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if auth.uid() is null then
    return false;   -- ログインしていない
  end if;
  insert into public.ai_usage (user_id, day, count)
  values (auth.uid(), (now() at time zone 'Asia/Tokyo')::date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  returning count into n;
  return n <= max_per_day;
end;
$$;

-- 呼べるのはログインした人だけ
revoke all on function public.use_ai_quota(int) from public, anon;
grant execute on function public.use_ai_quota(int) to authenticated;
