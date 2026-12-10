// طبقة البيانات: يا إما Supabase (أونلاين) يا إما localStorage (تجربة)
// الاتنين ليهم نفس أسماء الدوال الموجودة في setup.sql
(function () {
  const C = window.CONFIG;
  const online = !!(C.SUPABASE_URL && C.SUPABASE_KEY);

  async function remote(fn, args) {
    const headers = { apikey: C.SUPABASE_KEY, "Content-Type": "application/json" };
    // المفاتيح القديمة (JWT) لازم تتبعت كمان في Authorization
    if (C.SUPABASE_KEY.startsWith("eyJ")) headers.Authorization = "Bearer " + C.SUPABASE_KEY;
    let res;
    try {
      res = await fetch(C.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + fn, {
        method: "POST", headers, body: JSON.stringify(args)
      });
    } catch (e) {
      throw new Error("مفيش اتصال بالإنترنت");
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* رد مش JSON */ }
    if (!res.ok) {
      // P0001 = رسالة إحنا كاتبينها في setup.sql
      throw new Error(data && data.code === "P0001" ? data.message : "حصلت مشكلة، حاول تاني");
    }
    return data;
  }

  // ---------- وضع التجربة ----------
  const KEY = "tuktuk_demo_db_v4";
  const OPEN_MINUTES = 20;
  const load = () => JSON.parse(localStorage.getItem(KEY) || '{"drivers":[],"rides":[],"offers":[],"complaints":[],"seq":0}');
  const today = () => new Date().toLocaleDateString("en-CA"); // بالشكل 2026-01-31
  const expired = (d) => d.licensed && d.license_expiry < today();
  // السن من الرقم القومي: أول رقم القرن، وبعده سنة وشهر ويوم الميلاد
  const adult = (id) => {
    const born = (id[0] === "2" ? "19" : "20") + id.slice(1, 3) + "-" + id.slice(3, 5) + "-" + id.slice(5, 7);
    const limit = new Date();
    limit.setFullYear(limit.getFullYear() - 18);
    return born <= limit.toLocaleDateString("en-CA");
  };
  const allowed = (d) => d.approved && !expired(d);
  const fail = (m) => { throw new Error(m); };
  const active = (r) => r.status === "accepted" || r.status === "arrived";
  const fresh = (r) => r.status === "open" && Date.now() - r.created < OPEN_MINUTES * 60000;

  // فاضل كام دقيقة على المعاد اللي السواق قاله
  const etaLeft = (r) => r.accepted_at ? Math.max(0, Math.ceil(r.eta - (Date.now() - r.accepted_at) / 60000)) : null;

  function driverCard(db, d) {
    const rated = db.rides.filter(r => r.driver_id === d.id && r.stars);
    return {
      name: d.name, plate: d.plate, vehicle: d.vehicle, licensed: d.licensed,
      rating: rated.length ? +(rated.reduce((s, r) => s + r.stars, 0) / rated.length).toFixed(1) : null,
      trips: db.rides.filter(r => r.driver_id === d.id && r.status === "done").length
    };
  }
  const myDriver = (db, token) => db.drivers.find(d => d.token === token);

  const local = {
    passenger_state(db, { p_token }) {
      const mine = db.rides.filter(r => r.token === p_token).pop();
      if (!mine) return { ride: null };
      const show = fresh(mine) || active(mine) || (mine.status === "done" && !mine.stars);
      if (!show) return { ride: null };
      const d = db.drivers.find(x => x.id === mine.driver_id);
      return {
        ride: { id: mine.id, eta_left: etaLeft(mine), vehicle: mine.vehicle, from: mine.from, to: mine.to, seats: mine.seats, price: mine.price, status: mine.status },
        driver: d ? { ...driverCard(db, d), phone: d.phone } : null,
        complained: db.complaints.some(c => c.ride_id === mine.id),
        offers: mine.status !== "open" ? [] : db.offers
          .filter(o => o.ride_id === mine.id && allowed(db.drivers.find(x => x.id === o.driver_id)))
          .filter(o => !db.rides.some(r => r.driver_id === o.driver_id && active(r)))
          .map(o => ({ id: o.id, price: o.price, eta: o.eta, ...driverCard(db, db.drivers.find(x => x.id === o.driver_id)) }))
          .sort((a, b) => a.price - b.price)
      };
    },
    ride_create(db, a) {
      if (db.rides.some(r => r.token === a.p_token && (fresh(r) || active(r)))) fail("عندك طلب شغال بالفعل");
      db.rides.push({
        id: ++db.seq, token: a.p_token, name: a.p_name, phone: a.p_phone, from: a.p_from, to: a.p_to,
        vehicle: a.p_vehicle, seats: a.p_seats, price: a.p_price, note: a.p_note, status: "open", created: Date.now()
      });
    },
    ride_raise(db, a) {
      const r = db.rides.find(r => r.token === a.p_token && fresh(r)) || fail("الطلب مش متاح");
      r.price = Math.min(r.price + C.VEHICLES[r.vehicle].step, 5000);
    },
    ride_cancel(db, { p_token }) {
      db.rides.filter(r => r.token === p_token && (r.status === "open" || active(r)))
        .forEach(r => r.status = "cancelled");
    },
    offer_accept(db, a) {
      const o = db.offers.find(o => o.id === a.p_offer) || fail("العرض مش موجود");
      const r = db.rides.find(r => r.id === o.ride_id && r.token === a.p_token && fresh(r)) || fail("الطلب مش متاح");
      if (!allowed(db.drivers.find(x => x.id === o.driver_id))) fail("السواق ده مش متاح");
      if (db.rides.some(x => x.driver_id === o.driver_id && active(x))) fail("السواق ده بقى مشغول، اختار غيره");
      Object.assign(r, { status: "accepted", driver_id: o.driver_id, price: o.price, eta: o.eta, accepted_at: Date.now() });
      db.offers = db.offers.filter(x => x.driver_id !== o.driver_id || x.ride_id === r.id);
    },
    ride_rate(db, a) {
      const r = db.rides.find(r => r.id === a.p_ride && r.token === a.p_token && r.status === "done") || fail("الرحلة مش موجودة");
      r.stars = a.p_stars;
    },
    driver_register(db, a) {
      if (db.drivers.some(d => d.phone === a.p_phone && d.token !== a.p_token)) fail("الرقم ده متسجل قبل كده");
      if (db.drivers.some(d => d.national_id === a.p_national_id && d.token !== a.p_token)) fail("الرقم القومي ده متسجل قبل كده");
      if (!a.p_agreed) fail("لازم توافق على القواعد");
      if (!adult(a.p_national_id)) fail("لازم يكون سنك 18 سنة أو أكتر");
      if (a.p_licensed) {
        if (a.p_license_expiry < today()) fail("الرخصة منتهية، جددها الأول");
      } else {
        if (!C.VEHICLES[a.p_vehicle].noLicense) fail("المركبة دي لازم لها رخصة");
        if (a.p_guarantor_phone === a.p_phone) fail("رقم الضامن لازم يكون غير رقمك");
      }
      const data = {
        name: a.p_name, phone: a.p_phone, plate: a.p_plate, vehicle: a.p_vehicle,
        national_id: a.p_national_id, licensed: a.p_licensed,
        license_no: a.p_license_no, license_expiry: a.p_license_expiry,
        guarantor_name: a.p_guarantor_name, guarantor_phone: a.p_guarantor_phone
      };
      const d = myDriver(db, a.p_token);
      if (d) Object.assign(d, data);
      // في التجربة بس السواق بيتفعّل لوحده
      else db.drivers.push({ id: ++db.seq, token: a.p_token, ...data, approved: true });
    },
    complaint_add(db, a) {
      const r = db.rides.find(r => r.id === a.p_ride && r.token === a.p_token && r.driver_id) || fail("الرحلة مش موجودة");
      if (db.complaints.some(c => c.ride_id === r.id)) fail("بعت شكوى على الرحلة دي قبل كده");
      db.complaints.push({ id: ++db.seq, ride_id: r.id, driver_id: r.driver_id, reason: a.p_reason, details: a.p_details });
    },
    driver_state(db, { p_token }) {
      const d = myDriver(db, p_token);
      if (!d) return { driver: null };
      const cur = db.rides.find(r => r.driver_id === d.id && active(r));
      return {
        driver: {
          ...driverCard(db, d), phone: d.phone, approved: d.approved, expired: expired(d),
          national_id: d.national_id, license_no: d.license_no, license_expiry: d.license_expiry,
          guarantor_name: d.guarantor_name, guarantor_phone: d.guarantor_phone
        },
        current: cur ? { id: cur.id, eta_left: etaLeft(cur), vehicle: cur.vehicle, name: cur.name, phone: cur.phone, from: cur.from, to: cur.to, seats: cur.seats, price: cur.price, note: cur.note, status: cur.status } : null,
        rides: cur || !allowed(d) ? [] : db.rides.filter(r => fresh(r) && r.vehicle === d.vehicle).map(r => {
          const o = db.offers.find(o => o.ride_id === r.id && o.driver_id === d.id);
          return { id: r.id, vehicle: r.vehicle, from: r.from, to: r.to, seats: r.seats, price: r.price, note: r.note, my_offer: o ? o.price : null, my_eta: o ? o.eta : null };
        }).reverse()
      };
    },
    offer_make(db, a) {
      const d = myDriver(db, a.p_token);
      if (!d || !d.approved) fail("حسابك لسه متفعلش");
      if (expired(d)) fail("رخصتك انتهت، جددها وحدّث بياناتك");
      if (db.rides.some(r => r.driver_id === d.id && active(r))) fail("خلّص رحلتك الحالية الأول");
      if (!db.rides.some(r => r.id === a.p_ride && r.vehicle === d.vehicle && fresh(r))) fail("الطلب ده راح خلاص");
      const o = db.offers.find(o => o.ride_id === a.p_ride && o.driver_id === d.id);
      if (o) Object.assign(o, { price: a.p_price, eta: a.p_eta });
      else db.offers.push({ id: ++db.seq, ride_id: a.p_ride, driver_id: d.id, price: a.p_price, eta: a.p_eta });
    },
    ride_progress(db, a) {
      const d = myDriver(db, a.p_token) || fail("سجّل الأول");
      const r = db.rides.find(r => r.driver_id === d.id && active(r)) || fail("مفيش رحلة شغالة");
      if (a.p_status === "release") {
        // السواق اعتذر: الطلب يرجع مفتوح لباقي السواقين
        db.offers = db.offers.filter(o => !(o.ride_id === r.id && o.driver_id === d.id));
        Object.assign(r, { status: "open", driver_id: null, created: Date.now() });
      } else r.status = a.p_status;
    }
  };

  window.api = {
    online,
    async call(fn, args) {
      if (online) return remote(fn, args);
      const db = load();
      const out = local[fn](db, args);
      localStorage.setItem(KEY, JSON.stringify(db));
      return out === undefined ? null : out;
    }
  };
})();
