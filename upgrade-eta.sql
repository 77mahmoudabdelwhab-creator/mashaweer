-- ترقية: مدة وصول السواق (للقاعدة اللي اتعملت قبل كده)

alter table offers add column if not exists eta int not null default 10 check (eta between 1 and 120);

alter table rides add column if not exists eta int;

alter table rides add column if not exists accepted_at timestamptz;

drop function if exists offer_make(uuid,bigint,int);

create or replace function passenger_state(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where token = p_token order by id desc limit 1;
  if r.id is null or not (
       (r.status = 'open' and r.opened_at > now() - interval '20 minutes')
       or r.status in ('accepted','arrived')
       or (r.status = 'done' and r.stars is null)) then
    return jsonb_build_object('ride', null);
  end if;
  return jsonb_build_object(
    'ride', jsonb_build_object('id', r.id,
                               'eta_left', greatest(0, ceil(r.eta - extract(epoch from now() - r.accepted_at) / 60))::int,
                               'vehicle', r.vehicle, 'from', r.from_place, 'to', r.to_place,
                               'seats', r.seats, 'price', r.price, 'status', r.status),
    'driver', (select driver_card(d.id) || jsonb_build_object('phone', d.phone)
               from drivers d where d.id = r.driver_id),
    'complained', exists (select 1 from complaints where ride_id = r.id),
    'offers', coalesce((
      select jsonb_agg(driver_card(o.driver_id) || jsonb_build_object('id', o.id, 'price', o.price, 'eta', o.eta) order by o.price)
      from offers o join drivers d on d.id = o.driver_id and d.approved and coalesce(d.license_expiry >= current_date, true)
      where o.ride_id = r.id and r.status = 'open'
        and not exists (select 1 from rides x where x.driver_id = o.driver_id and x.status in ('accepted','arrived'))
    ), '[]'::jsonb));
end $$;

create or replace function offer_accept(p_token uuid, p_offer bigint) returns void
language plpgsql security definer set search_path = public as $$
declare o offers; r rides;
begin
  select * into o from offers where id = p_offer;
  if o.id is null then raise exception 'العرض مش موجود'; end if;
  -- قفل السواق عشان ما ياخدش رحلتين في نفس اللحظة
  perform 1 from drivers where id = o.driver_id and approved and coalesce(license_expiry >= current_date, true) for update;
  if not found then raise exception 'السواق ده مش متاح'; end if;
  select * into r from rides where id = o.ride_id and token = p_token and status = 'open'
    and opened_at > now() - interval '20 minutes' for update;
  if r.id is null then raise exception 'الطلب مش متاح'; end if;
  if exists (select 1 from rides where driver_id = o.driver_id and status in ('accepted','arrived')) then
    raise exception 'السواق ده بقى مشغول، اختار غيره';
  end if;
  update rides set status = 'accepted', driver_id = o.driver_id, price = o.price,
    eta = o.eta, accepted_at = now() where id = r.id;
  delete from offers where driver_id = o.driver_id and ride_id <> r.id;
end $$;

create or replace function driver_state(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d drivers; cur rides;
begin
  select * into d from drivers where token = p_token;
  if d.id is null then return jsonb_build_object('driver', null); end if;
  select * into cur from rides where driver_id = d.id and status in ('accepted','arrived') limit 1;
  return jsonb_build_object(
    'driver', driver_card(d.id) || jsonb_build_object('phone', d.phone, 'approved', d.approved,
        'expired', coalesce(d.license_expiry < current_date, false), 'national_id', d.national_id,
        'guarantor_name', d.guarantor_name, 'guarantor_phone', d.guarantor_phone,
        'license_no', d.license_no, 'license_expiry', d.license_expiry),
    'current', case when cur.id is null then null else jsonb_build_object(
        'id', cur.id,
        'eta_left', greatest(0, ceil(cur.eta - extract(epoch from now() - cur.accepted_at) / 60))::int,
        'vehicle', cur.vehicle, 'name', cur.name, 'phone', cur.phone, 'from', cur.from_place, 'to', cur.to_place,
        'seats', cur.seats, 'price', cur.price, 'note', cur.note, 'status', cur.status) end,
    'rides', case when cur.id is not null or not d.approved or coalesce(d.license_expiry < current_date, false) then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', r.id, 'vehicle', r.vehicle, 'from', r.from_place, 'to', r.to_place, 'seats', r.seats, 'price', r.price,
          'note', r.note, 'my_offer', o.price, 'my_eta', o.eta) order by r.id desc)
        from rides r left join offers o on o.ride_id = r.id and o.driver_id = d.id
        where r.status = 'open' and r.vehicle = d.vehicle and r.opened_at > now() - interval '20 minutes'), '[]'::jsonb) end);
end $$;

create or replace function offer_make(p_token uuid, p_ride bigint, p_price int, p_eta int default 10) returns void
language plpgsql security definer set search_path = public as $$
declare d drivers;
begin
  select * into d from drivers where token = p_token;
  if d.id is null or not d.approved then raise exception 'حسابك لسه متفعلش'; end if;
  if d.license_expiry < current_date then raise exception 'رخصتك انتهت، جددها وحدّث بياناتك'; end if;
  if exists (select 1 from rides where driver_id = d.id and status in ('accepted','arrived')) then
    raise exception 'خلّص رحلتك الحالية الأول';
  end if;
  if not exists (select 1 from rides where id = p_ride and vehicle = d.vehicle and status = 'open'
                 and opened_at > now() - interval '20 minutes') then
    raise exception 'الطلب ده راح خلاص';
  end if;
  insert into offers (ride_id, driver_id, price, eta) values (p_ride, d.id, p_price, p_eta)
  on conflict (ride_id, driver_id) do update set price = excluded.price, eta = excluded.eta;
end $$;

grant execute on function offer_make(uuid,bigint,int,int) to anon;

notify pgrst, 'reload schema';
