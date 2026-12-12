-- ドパ基本情報のクラウド同期で使うテーブル(Supabase の SQL Editor で1回だけ実行する)
-- 前のアプリ(classic.html)の progress テーブルとは別にしている。
-- 同じ行を使うと、前のアプリの同期がドパの記録を上書きして消してしまうため。

-- ドパ基本情報の記録(1人1行)
create table public.dopa_progress (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- RLS:ログインした本人の行しか読み書きできないようにする
alter table public.dopa_progress enable row level security;

create policy "dopa: 自分の行を読む" on public.dopa_progress
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "dopa: 自分の行を作る" on public.dopa_progress
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "dopa: 自分の行を更新する" on public.dopa_progress
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ログインした人だけに、読む・作る・更新するを許可(消すのは許可しない)
grant select, insert, update on public.dopa_progress to authenticated;
