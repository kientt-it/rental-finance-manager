-- Support per-participant custom share weights (e.g., 1, 0.5, 0.25, 1.5, 2) on household expenses.
alter table public.expense_member_participants
  add column if not exists share_weight numeric(6, 2) not null default 1 check (share_weight > 0);

drop function if exists public.save_household_expense(uuid, uuid, uuid, text, numeric, date, uuid, uuid[], text, text, text);
drop function if exists public.save_household_expense(uuid, uuid, uuid, text, numeric, date, uuid, uuid[], text, text, text, jsonb);

create or replace function public.save_household_expense(
  target_expense_id uuid,
  target_property_id uuid,
  target_financial_period_id uuid,
  target_category text,
  target_amount numeric,
  target_expense_date date,
  target_payer_member_id uuid,
  target_participant_ids uuid[],
  target_status text,
  target_reference_code text default null,
  target_note text default null,
  target_participant_weights jsonb default null
)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  target_organization_id uuid;
  selected_period_start date;
  selected_period_status text;
  saved_expense_id uuid;
  participant_id uuid;
  unique_participant_ids uuid[];
  participant_count integer;
  raw_weight text;
  participant_weight numeric(6, 2);
  total_weight numeric := 0;
begin
  select organization_id into target_organization_id
  from public.members where user_id = auth.uid() order by created_at limit 1;
  if target_organization_id is null then raise exception 'Membership required'; end if;
  if target_status not in ('pending', 'completed') then raise exception 'Invalid status'; end if;

  select coalesce(array_agg(distinct item), '{}'::uuid[])
  into unique_participant_ids
  from unnest(coalesce(target_participant_ids, '{}'::uuid[])) as item;

  participant_count := coalesce(array_length(unique_participant_ids, 1), 0);
  if target_amount <= 0 or participant_count = 0 then raise exception 'Invalid expense'; end if;

  select period_start, status into selected_period_start, selected_period_status
  from public.financial_periods
  where id = target_financial_period_id
    and property_id = target_property_id
    and organization_id = target_organization_id;
  if selected_period_start is null then raise exception 'Financial period not found'; end if;
  if selected_period_status <> 'open' then raise exception 'Financial period is closed'; end if;
  if target_expense_date < selected_period_start or target_expense_date >= (selected_period_start + interval '1 month')::date then
    raise exception 'Expense date must be inside the financial period';
  end if;

  if not exists (
    select 1 from public.household_members profile
    where profile.id = target_payer_member_id
      and profile.organization_id = target_organization_id
      and profile.is_active
      and not exists (
        select 1 from public.members access
        where access.organization_id = profile.organization_id
          and access.user_id = profile.auth_user_id
          and access.role::text = 'admin'
      )
  ) then raise exception 'Payer is not a chargeable member'; end if;

  foreach participant_id in array unique_participant_ids loop
    if not exists (
      select 1 from public.household_members profile
      where profile.id = participant_id
        and profile.organization_id = target_organization_id
        and profile.is_active
        and not exists (
          select 1 from public.members access
          where access.organization_id = profile.organization_id
            and access.user_id = profile.auth_user_id
            and access.role::text = 'admin'
        )
    ) then raise exception 'Participant is not a chargeable member'; end if;

    raw_weight := nullif(trim(coalesce(target_participant_weights ->> participant_id::text, '')), '');
    if raw_weight is null then
      participant_weight := 1;
    else
      participant_weight := round(raw_weight::numeric, 2);
    end if;
    if participant_weight <= 0 or participant_weight > 999 then
      raise exception 'Invalid participant weight';
    end if;
    total_weight := total_weight + participant_weight;
  end loop;

  if total_weight <= 0 then raise exception 'Invalid total weight'; end if;

  if target_expense_id is null then
    insert into public.expenses (
      organization_id, property_id, financial_period_id, category, amount, expense_date,
      note, payer_member_id, status, reference_code
    ) values (
      target_organization_id, target_property_id, target_financial_period_id,
      trim(target_category), target_amount, target_expense_date, nullif(trim(target_note), ''),
      target_payer_member_id, target_status, nullif(trim(target_reference_code), '')
    ) returning id into saved_expense_id;
  else
    update public.expenses set
      financial_period_id = target_financial_period_id,
      category = trim(target_category), amount = target_amount,
      expense_date = target_expense_date, note = nullif(trim(target_note), ''),
      payer_member_id = target_payer_member_id, status = target_status,
      reference_code = nullif(trim(target_reference_code), '')
    where id = target_expense_id and organization_id = target_organization_id
    returning id into saved_expense_id;
    if saved_expense_id is null then raise exception 'Expense not found'; end if;
    delete from public.expense_member_participants where expense_id = saved_expense_id;
  end if;

  foreach participant_id in array unique_participant_ids loop
    raw_weight := nullif(trim(coalesce(target_participant_weights ->> participant_id::text, '')), '');
    participant_weight := case when raw_weight is null then 1 else round(raw_weight::numeric, 2) end;

    insert into public.expense_member_participants (
      expense_id, organization_id, member_id, share_weight, allocated_amount
    ) values (
      saved_expense_id,
      target_organization_id,
      participant_id,
      participant_weight,
      round((target_amount * participant_weight) / total_weight, 2)
    );
  end loop;

  update public.financial_periods set exported_at = null, updated_at = now() where id = target_financial_period_id;
  return saved_expense_id;
end;
$$;

revoke execute on function public.save_household_expense(uuid, uuid, uuid, text, numeric, date, uuid, uuid[], text, text, text, jsonb) from public, anon;
grant execute on function public.save_household_expense(uuid, uuid, uuid, text, numeric, date, uuid, uuid[], text, text, text, jsonb) to authenticated;
