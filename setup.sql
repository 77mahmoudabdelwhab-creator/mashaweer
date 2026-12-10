-- مشاوير الكفر الشرقي: قاعدة البيانات
-- انسخ الملف كله في Supabase > SQL Editor واضغط Run
--
-- الجداول مقفولة تماماً على الزوار. كل التعامل من خلال الدوال اللي تحت،
-- وكل موبايل ليه كود سري (token) فمحدش يشوف رقم حد غير بعد قبول العرض.

create table if not exists drivers (
  id bigint generated always as identity primary key,
  token uuid not null unique,
  name text not null check (char_length(name) between 2 and 40),
  phone text not null unique check (phone ~ '^01[0125][0-9]{8}$'),
  plate text not null check (char_length(plate) between 1 and 20),
  vehicle text not null check (vehicle in ('tuktuk','car','tricycle','tractor')),
  national_id text not null unique check (national_id ~ '^[23][0-9]{13}$'),
  licensed boolean not null,
  license_no text check (char_length(license_no) between 3 and 30),
  license_expiry date,
  guarantor_name text check (char_length(guarantor_name) between 2 and 40),   -- للي من غير رخصة
  guarantor_phone text check (guarantor_phone ~ '^01[0125][0-9]{8}$'),
  agreed_at timestamptz not null default now(),   -- وقت موافقته على القواعد
  approved boolean not null default false,   -- إنت اللي بتفعّل السواق
  created_at timestamptz not null default now(),
  -- يا رخصة كاملة، يا توكتوك من غير رخصة ومعاه ضامن
  check (
    (licensed and license_no is not null and license_expiry is not null)
    or (not licensed and vehicle = 'tuktuk' and license_expiry is null
        and guarantor_name is not null and guarantor_phone is not null and guarantor_phone <> phone))
);

create table if not exists rides (
  id bigint generated always as identity primary key,
  token uuid not null,
  name text not null check (char_length(name) between 2 and 40),
  phone text not null check (phone ~ '^01[0125][0-9]{8}$'),
  from_place text not null check (char_length(from_place) between 2 and 60),
  to_place text not null check (char_length(to_place) between 2 and 60),
  vehicle text not null check (vehicle in ('tuktuk','car','tricycle','tractor')),
  seats int not null check (seats between 1 and 7),
  price int not null check (price between 5 and 5000),
  note text not null default '' check (char_length(note) <= 120),
  status text not null default 'open' check (status in ('open','accepted','arrived','done','cancelled')),
  driver_id bigint references drivers(id),
  stars int check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  opened_at timestamptz not null default now(),
  eta int,
  accepted_at timestamptz
);
create index if not exists rides_token on rides(token);
create index if not exists rides_status on rides(status, opened_at);

create table if not exists offers (
  id bigint generated always as identity primary key,
  ride_id bigint not null references rides(id) on delete cascade,
  driver_id bigint not null references drivers(id) on delete cascade,
  price int not null check (price between 5 and 5000),
  eta int not null default 10 check (eta between 1 and 120),   -- يوصل خلال كام دقيقة
  unique (ride_id, driver_id)
);

create table if not exists complaints (
  id bigint generated always as identity primary key,
  ride_id bigint not null unique references rides(id) on delete cascade,
  driver_id bigint not null references drivers(id) on delete cascade,
  reason text not null check (char_length(reason) between 2 and 60),
  details text not null default '' check (char_length(details) <= 300),
  created_at timestamptz not null default now()
);

alter table drivers enable row level security;
alter table rides enable row level security;
alter table offers enable row level security;
alter table complaints enable row level security;
revoke all on drivers, rides, offers, complaints from anon, authenticated;

create or replace function driver_card(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', d.name, 'plate', d.plate, 'vehicle', d.vehicle, 'licensed', d.licensed,
    'rating', (select round(avg(stars), 1) from rides where driver_id = d.id and stars is not null),
    'trips', (select count(*) from rides where driver_id = d.id and status = 'done'))
  from drivers d where d.id = p_id
$$;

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

create or replace function ride_create(p_token uuid, p_name text, p_phone text, p_from text, p_to text,
                                       p_seats int, p_price int, p_note text, p_vehicle text) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- يمنع ضغطتين ورا بعض من نفس الموبايل
  perform pg_advisory_xact_lock(hashtext(p_phone));
  if exists (select 1 from rides where (token = p_token or phone = p_phone)
             and (status in ('accepted','arrived')
                  or (status = 'open' and opened_at > now() - interval '20 minutes'))) then
    raise exception 'عندك طلب شغال بالفعل';
  end if;
  if (select count(*) from rides where phone = p_phone and created_at > now() - interval '1 hour') >= 8 then
    raise exception 'طلبات كتير، استنى شوية';
  end if;
  insert into rides (token, name, phone, from_place, to_place, seats, price, note, vehicle)
  values (p_token, trim(p_name), p_phone, trim(p_from), trim(p_to), p_seats, p_price, coalesce(trim(p_note), ''), p_vehicle);
end $$;

create or replace function ride_raise(p_token uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rides set price = least(price + case vehicle when 'car' then 10 when 'tractor' then 25 else 5 end, 5000)
  where token = p_token and status = 'open' and opened_at > now() - interval '20 minutes';
  if not found then raise exception 'الطلب مش متاح'; end if;
end $$;

create or replace function ride_cancel(p_token uuid) returns void
language sql security definer set search_path = public as $$
  update rides set status = 'cancelled' where token = p_token and status in ('open','accepted','arrived')
$$;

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

create or replace function ride_rate(p_token uuid, p_ride bigint, p_stars int) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rides set stars = p_stars where id = p_ride and token = p_token and status = 'done' and stars is null;
  if not found then raise exception 'الرحلة مش موجودة'; end if;
end $$;

create or replace function driver_register(p_token uuid, p_name text, p_phone text, p_plate text, p_vehicle text,
    p_national_id text, p_license_no text, p_license_expiry date, p_agreed boolean,
    p_licensed boolean, p_guarantor_name text, p_guarantor_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_agreed is not true then raise exception 'لازم توافق على القواعد'; end if;
  -- السن من الرقم القومي
  if p_national_id !~ '^[23][0-9]{13}$' then raise exception 'الرقم القومي مش صح'; end if;
  if to_date((case left(p_national_id, 1) when '2' then '19' else '20' end) || substr(p_national_id, 2, 6), 'YYYYMMDD')
     > current_date - interval '18 years' then
    raise exception 'لازم يكون سنك 18 سنة أو أكتر';
  end if;
  if p_licensed then
    if p_license_expiry is null or p_license_expiry < current_date then raise exception 'الرخصة منتهية، جددها الأول'; end if;
  else
    if p_vehicle <> 'tuktuk' then raise exception 'المركبة دي لازم لها رخصة'; end if;
    if p_guarantor_phone = p_phone then raise exception 'رقم الضامن لازم يكون غير رقمك'; end if;
  end if;
  if exists (select 1 from drivers where phone = p_phone and token <> p_token) then
    raise exception 'الرقم ده متسجل قبل كده';
  end if;
  if exists (select 1 from drivers where national_id = p_national_id and token <> p_token) then
    raise exception 'الرقم القومي ده متسجل قبل كده';
  end if;
  insert into drivers (token, name, phone, plate, vehicle, national_id, licensed, license_no, license_expiry,
                       guarantor_name, guarantor_phone)
  values (p_token, trim(p_name), p_phone, trim(p_plate), p_vehicle, p_national_id, p_licensed,
          case when p_licensed then trim(p_license_no) end, case when p_licensed then p_license_expiry end,
          case when not p_licensed then trim(p_guarantor_name) end, case when not p_licensed then p_guarantor_phone end)
  on conflict (token) do update
    set name = excluded.name, phone = excluded.phone, plate = excluded.plate, vehicle = excluded.vehicle,
        national_id = excluded.national_id, license_no = excluded.license_no,
        license_expiry = excluded.license_expiry, licensed = excluded.licensed,
        guarantor_name = excluded.guarantor_name, guarantor_phone = excluded.guarantor_phone, agreed_at = now(),
        -- أي تغيير في البيانات لازم يتراجع تاني
        approved = drivers.approved
          and (drivers.name, drivers.phone, drivers.plate, drivers.vehicle, drivers.national_id, drivers.licensed,
               drivers.license_no, drivers.license_expiry, drivers.guarantor_name, drivers.guarantor_phone)
            is not distinct from
              (excluded.name, excluded.phone, excluded.plate, excluded.vehicle, excluded.national_id, excluded.licensed,
               excluded.license_no, excluded.license_expiry, excluded.guarantor_name, excluded.guarantor_phone);
end $$;

create or replace function complaint_add(p_token uuid, p_ride bigint, p_reason text, p_details text) returns void
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride and token = p_token and driver_id is not null;
  if r.id is null then raise exception 'الرحلة مش موجودة'; end if;
  insert into complaints (ride_id, driver_id, reason, details)
  values (r.id, r.driver_id, p_reason, coalesce(trim(p_details), ''))
  on conflict (ride_id) do nothing;
  if not found then raise exception 'بعت شكوى على الرحلة دي قبل كده'; end if;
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

create or replace function ride_progress(p_token uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare d drivers; r rides;
begin
  select * into d from drivers where token = p_token;
  if d.id is null then raise exception 'سجّل الأول'; end if;
  select * into r from rides where driver_id = d.id and status in ('accepted','arrived') limit 1 for update;
  if r.id is null then raise exception 'مفيش رحلة شغالة'; end if;
  if p_status = 'release' then
    delete from offers where ride_id = r.id and driver_id = d.id;
    update rides set status = 'open', driver_id = null, opened_at = now() where id = r.id;
  elsif p_status in ('arrived','done') then
    update rides set status = p_status where id = r.id;
  else
    raise exception 'حالة غير معروفة';
  end if;
end $$;

revoke execute on function driver_card(bigint) from public, anon, authenticated;
grant execute on function
  passenger_state(uuid), ride_create(uuid,text,text,text,text,int,int,text,text), ride_raise(uuid),
  ride_cancel(uuid), offer_accept(uuid,bigint), ride_rate(uuid,bigint,int),
  driver_register(uuid,text,text,text,text,text,text,date,boolean,boolean,text,text), driver_state(uuid), offer_make(uuid,bigint,int,int),
  ride_progress(uuid,text), complaint_add(uuid,bigint,text,text)
to anon;
