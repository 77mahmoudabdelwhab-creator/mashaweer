(function () {
  const C = window.CONFIG;
  const app = document.getElementById("app");
  const back = document.getElementById("back");
  const toastBox = document.getElementById("toast");

  document.getElementById("village").textContent = C.VILLAGE;
  document.getElementById("demo").hidden = api.online;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // يحوّل الأرقام العربي لإنجليزي
  const digits = (s) => String(s).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\s/g, "");
  const validPhone = (p) => /^01[0125]\d{8}$/.test(p);

  function token(role) {
    const k = "tuktuk_token_" + role;
    let t = localStorage.getItem(k);
    if (!t) {
      t = "10000000-1000-4000-8000-100000000000".replace(/[018]/g,
        c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
      localStorage.setItem(k, t);
    }
    return t;
  }
  const saved = (k) => JSON.parse(localStorage.getItem("tuktuk_" + k) || "{}");
  const save = (k, v) => localStorage.setItem("tuktuk_" + k, JSON.stringify(v));

  // كل تاب ليه دوره، عشان التجربة في تابين
  let role = sessionStorage.getItem("tuktuk_role");
  let view = "";       // آخر شاشة اترسمت، عشان ما نمسحش الفورم وهو بيكتب
  let timer = null;
  let version = 0;     // يلغي أي رد قديم وصل متأخر
  let lastCount = 0;
  let lastStatus = "";
  let editing = false; // السواق بيعدّل بياناته
  let myEta = 5;       // آخر مدة وصول السواق اختارها

  function toast(msg) {
    toastBox.textContent = msg;
    toastBox.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastBox.hidden = true, 3500);
  }
  function alertUser() {
    if (navigator.vibrate) navigator.vibrate(200);
  }
  function draw(key, html) {
    if (view === key) return false;
    view = key;
    app.innerHTML = html;
    return true;
  }

  async function act(fn, args, btn) {
    if (btn) btn.disabled = true;
    try {
      await api.call(fn, { p_token: token(role), ...args });
      view = "";
      await refresh();
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function refresh() {
    clearTimeout(timer);
    const mine = ++version;
    back.hidden = !role;
    installBox.hidden = installed || !!role; // يظهر في الصفحة الأولى بس
    if (!role) return home();
    try {
      const state = await api.call(role + "_state", { p_token: token(role) });
      if (mine !== version) return;
      role === "passenger" ? passenger(state) : driver(state);
    } catch (e) {
      if (mine !== version) return;
      toast(e.message);
      draw("error", `<div class="card center">مش قادرين نوصل للسيرفر. بنحاول تاني...</div>`);
    }
    timer = setTimeout(refresh, 3000);
  }

  function setRole(r) {
    role = r;
    view = "";
    lastCount = 0;
    editing = false;
    r ?sessionStorage.setItem("tuktuk_role", r) : sessionStorage.removeItem("tuktuk_role");
    refresh();
  }
  back.onclick = () => setRole(null);
  // في وضع التجربة: أول ما التاب التاني يغيّر حاجة نحدّث على طول
  window.addEventListener("storage", (e) => { if (e.key === "tuktuk_demo_db_v4" && role) refresh(); });

  // ---------- تنزيل التطبيق ----------
  const installBox = document.getElementById("install");
  const installHelp = document.getElementById("installHelp");
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  let installPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });
  window.addEventListener("appinstalled", () => installBox.hidden = true);
  // الآيفون (والآيباد الجديد بيقول إنه ماك بس بيشتغل باللمس)
  const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (ios()) document.getElementById("installBtn").textContent = "📲 إزاي تنزله على الآيفون";
  document.getElementById("installBtn").onclick = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      return;
    }
    // المتصفح مش بيدعم الزرار: نشرحله يعملها بإيده
    installHelp.hidden = false;
    if (ios()) {
      installHelp.innerHTML = `الآيفون مش بينزله بضغطة واحدة، اعمل كده:
        <ol>
          <li>افتح الرابط في <b>Safari</b> (البوصلة الزرقا). لو فاتحه من واتساب، انسخ الرابط والصقه في Safari.</li>
          <li>دوس زرار <b>المشاركة</b>: مربع طالع منه سهم لفوق، تحت في نص الشاشة. لو مش ظاهر دوس على <b>•••</b> الأول.</li>
          <li>انزل لتحت في القايمة واختار <b>«إضافة إلى الشاشة الرئيسية»</b> (Add to Home Screen).</li>
          <li>دوس <b>«إضافة»</b> فوق. هتلاقي أيقونة «وصّلني» على الشاشة.</li>
        </ol>`;
      return;
    }
    installHelp.textContent = "افتح الرابط في Chrome (مش جوه واتساب أو فيسبوك)، دوس على التلات نقط ⋮ فوق، واختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».";
  };
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");

  function home() {
    if (!draw("home", `
      <button class="choice" data-role="passenger"><b>🙋 عايز مشوار</b><span>توكتوك، عربية، تروسيكل أو جرار</span></button>
      <button class="choice alt" data-role="driver"><b>🔑 أنا سواق</b><span>شوف الطلبات واختار اللي يناسبك</span></button>
      <details class="card"><summary>📋 قواعد الخدمة</summary>
        <h2>على السواق</h2>${rules(C.DRIVER_RULES)}
        <h2>ولو من غير رخصة</h2>${rules(C.NO_LICENSE_RULES)}
        <h2>على الراكب</h2>${rules(C.PASSENGER_RULES)}
      </details>`)) return;
    app.querySelectorAll("[data-role]").forEach(b => b.onclick = () => setRole(b.dataset.role));
  }

  // ---------- الراكب ----------
  function passenger(s) {
    const r = s.ride;
    if (!r) return requestForm();

    if (r.status === "open") {
      if (s.offers.length > lastCount) alertUser();
      lastCount = s.offers.length;
      const key = "wait" + r.price + JSON.stringify(s.offers);
      if (!draw(key, `
        ${tripCard(r)}
        <h2>${s.offers.length ? "عروض السواقين" : "<span class='spin'></span> بندور على سواق..."}</h2>
        ${s.offers.map(o => `
          <div class="card row">
            <div><b>${esc(o.name)}</b><small>${kind(o)} ${esc(o.plate)} · ${stars(o)}</small>${badge(o)}<div class="eta">⏱ يوصلك خلال ${minutes(o.eta)}</div></div>
            <div class="price">${o.price} ج</div>
            <button class="btn" data-offer="${o.id}">موافق</button>
          </div>`).join("")}
        <button class="btn light" id="raise">زوّد السعر ${C.VEHICLES[r.vehicle].step} جنيه</button>
        <button class="btn danger" id="cancel">إلغاء الطلب</button>`)) return;
      app.querySelectorAll("[data-offer]").forEach(b => b.onclick = () => act("offer_accept", { p_offer: +b.dataset.offer }, b));
      app.querySelector("#raise").onclick = (e) => act("ride_raise", {}, e.target);
      app.querySelector("#cancel").onclick = (e) => act("ride_cancel", {}, e.target);
      return;
    }

    if (r.status === "done") {
      if (!draw("rate" + r.id + s.complained, `
        <div class="card center">
          <h2>وصلت بالسلامة 👋</h2>
          <p>قيّم السواق ${esc(s.driver.name)}</p>
          <div class="stars">${[1, 2, 3, 4, 5].map(n => `<button data-stars="${n}" aria-label="${n} نجوم">★</button>`).join("")}</div>
        </div>
        ${complaintBox(s.complained)}`)) return;
      bindComplaint(r.id);
      const btns = [...app.querySelectorAll("[data-stars]")];
      btns.forEach(b => b.onclick = () => act("ride_rate", { p_ride: r.id, p_stars: +b.dataset.stars }, b));
      return;
    }

    if (!draw("go" + r.status + r.id + s.complained + r.eta_left, `
      <div class="banner">${r.status === "arrived" ? C.VEHICLES[r.vehicle].icon + " السواق وصل ومستنيك" : "✅ السواق جاي لك"}</div>
      ${r.status === "accepted" ? etaBox(r.eta_left, "السواق") : ""}
      <div class="card center">
        <h2>${esc(s.driver.name)}</h2>
        <p>${kind(s.driver)} رقم ${esc(s.driver.plate)} · ${stars(s.driver)}</p>
        <p>${badge(s.driver)}</p>
        ${contact(s.driver.phone)}
      </div>
      ${tripCard(r)}
      ${complaintBox(s.complained)}
      <button class="btn danger" id="cancel">إلغاء الرحلة</button>`)) return;
    // نهز الموبايل لما الحالة تتغير بس، مش كل دقيقة
    if (lastStatus !== r.status + r.id) alertUser();
    lastStatus = r.status + r.id;
    bindComplaint(r.id);
    app.querySelector("#cancel").onclick = (e) => { if (confirm("متأكد إنك عايز تلغي؟")) act("ride_cancel", {}, e.target); };
  }

  function requestForm() {
    const me = saved("passenger");
    lastCount = 0;
    if (!draw("form", `
      <form class="card" novalidate>
        ${vehiclePicker("محتاج إيه؟", me.vehicle)}
        <label>من فين؟<input name="from" list="places" maxlength="60" placeholder="مثلاً: الموقف"></label>
        <label>رايح فين؟<input name="to" list="places" maxlength="60" placeholder="مثلاً: الوحدة الصحية"></label>
        <datalist id="places">${C.PLACES.map(p => `<option value="${esc(p)}">`).join("")}</datalist>
        <label id="seats">كام راكب؟<select name="seats"></select></label>
        <label>هتدفع كام؟ (جنيه)<input name="price" inputmode="numeric" maxlength="4"></label>
        <div class="chips"></div>
        <label>ملاحظة (اختياري)<input name="note" maxlength="120"></label>
        <label>اسمك<input name="name" maxlength="40" autocomplete="name" value="${esc(me.name)}"></label>
        <label>رقم موبايلك<input name="phone" inputmode="tel" maxlength="11" autocomplete="tel" value="${esc(me.phone)}" placeholder="01xxxxxxxxx"></label>
        <button class="btn big"></button>
      </form>`)) return;
    const f = app.querySelector("form");
    // الخانات بتتغير حسب نوع المركبة
    function pick() {
      const v = C.VEHICLES[f.elements.vehicle.value];
      f.querySelector("#seats").hidden = !v.seats;
      f.seats.innerHTML = Array.from({ length: v.seats || 1 }, (_, i) => `<option>${i + 1}</option>`).join("");
      f.price.value = v.prices[1];
      f.note.placeholder = v.note;
      f.querySelector(".big").textContent = "اطلب " + v.name;
      const chips = f.querySelector(".chips");
      chips.innerHTML = v.prices.map(p => `<button type="button" data-price="${p}">${p} ج</button>`).join("");
      chips.querySelectorAll("button").forEach(b => b.onclick = () => f.price.value = b.dataset.price);
    }
    f.querySelectorAll("[name=vehicle]").forEach(i => i.onchange = pick);
    pick();
    f.onsubmit = (e) => {
      e.preventDefault();
      const from = f.from.value.trim(), to = f.to.value.trim(), name = f.elements.name.value.trim();
      const phone = digits(f.phone.value), price = Number(digits(f.price.value));
      if (from.length < 2 || to.length < 2) return toast("اكتب رايح من فين لفين");
      if (!Number.isInteger(price) || price < 5 || price > 5000) return toast("السعر من 5 لـ 5000 جنيه");
      if (name.length < 2) return toast("اكتب اسمك");
      if (!validPhone(phone)) return toast("رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01");
      const vehicle = f.elements.vehicle.value;
      save("passenger", { name, phone, vehicle });
      act("ride_create", {
        p_vehicle: vehicle, p_name: name, p_phone: phone, p_from: from, p_to: to,
        p_seats: +f.seats.value, p_price: price, p_note: f.note.value.trim()
      }, f.querySelector(".big"));
    };
  }

  function complaintBox(sent) {
    if (sent) return `<p class="sent center">الشكوى وصلت وهنراجعها</p>`;
    return `<details class="card"><summary>⚠️ عندي شكوى من السواق</summary>
      <form class="complaint" novalidate>
        <label>المشكلة<select name="reason">${C.COMPLAINTS.map(x => `<option>${esc(x)}</option>`).join("")}</select></label>
        <label>تفاصيل (اختياري)<input name="details" maxlength="300"></label>
        <button class="btn">ابعت الشكوى</button>
      </form>
    </details>`;
  }
  function bindComplaint(rideId) {
    const f = app.querySelector("form.complaint");
    if (f) f.onsubmit = (e) => {
      e.preventDefault();
      act("complaint_add", { p_ride: rideId, p_reason: f.reason.value, p_details: f.details.value.trim() }, f.querySelector("button"));
    };
  }

  // ---------- السواق ----------
  function driver(s) {
    const d = s.driver;
    if (!d || (editing && !s.current)) return driverForm(d);
    if (!s.current && (d.expired || !d.approved)) {
      if (!draw(d.expired ? "expired" : "pending", `
        <div class="card center">
          ${d.expired
            ? `<h2>⛔ رخصتك انتهت</h2><p>جدد الرخصة وحدّث بياناتك عشان ترجع تستقبل طلبات.</p>`
            : `<h2>⏳ حسابك مستني المراجعة</h2><p>هنقابلك ونشوف ${d.licensed ? "البطاقة والرخصة" : "البطاقة ونكلم الضامن"}، وبعدها نفعّل حسابك.</p>`}
          <button class="btn light" id="edit">عدّل بياناتي</button>
        </div>`)) return;
      app.querySelector("#edit").onclick = () => { editing = true; refresh(); };
      return;
    }
    const c = s.current;
    if (c) {
      lastCount = 0;
      if (!draw("cur" + c.status + c.id + c.eta_left, `
        <div class="banner">✅ الراكب وافق، روح له</div>
        ${c.status === "accepted" ? etaBox(c.eta_left, "إنت") : ""}
        <div class="card center">
          <h2>${esc(c.name)}</h2>
          ${contact(c.phone)}
        </div>
        ${tripCard(c)}
        ${c.status === "accepted"
          ? `<button class="btn big" data-status="arrived">أنا وصلت للراكب</button>`
          : `<button class="btn big" data-status="done">خلّصت الرحلة وقبضت ${c.price} ج</button>`}
        <button class="btn danger" data-status="release">اعتذار عن الرحلة</button>`)) return;
      if (lastStatus !== c.status + c.id) alertUser();
      lastStatus = c.status + c.id;
      app.querySelectorAll("[data-status]").forEach(b => b.onclick = () => {
        if (b.dataset.status === "release" && !confirm("متأكد إنك هتعتذر؟")) return;
        act("ride_progress", { p_status: b.dataset.status }, b);
      });
      return;
    }

    if (s.rides.length > lastCount) alertUser();
    lastCount = s.rides.length;
    // لو بيكتب سعر دلوقتي ما نعيدش رسم الشاشة
    if (document.activeElement && ["counter", "eta"].includes(document.activeElement.name)) return;
    if (!draw("list" + JSON.stringify(s.rides) + d.trips, `
      <div class="card row"><div><b>أهلاً ${esc(d.name)}</b><small>${kind(d)} · ${stars(d)}</small></div></div>
      <h2>${s.rides.length ? "طلبات مستنية" : "<span class='spin'></span> مفيش طلبات دلوقتي"}</h2>
      ${s.rides.map(r => `
        <div class="card">
          ${trip(r)}
          ${r.my_offer ? `<p class="sent">بعت عرض بـ ${r.my_offer} ج وتوصل خلال ${minutes(r.my_eta)}، مستني رد الراكب</p>` : ""}
          <label class="etapick">هتوصل للراكب خلال
            <select name="eta">${C.ETAS.map(m => `<option value="${m}"${m === myEta ? " selected" : ""}>${minutes(m)}</option>`).join("")}</select>
          </label>
          <button class="btn" data-ride="${r.id}" data-price="${r.price}">موافق على ${r.price} ج</button>
          <form class="counter" data-ride="${r.id}" novalidate>
            <input name="counter" inputmode="numeric" maxlength="4" placeholder="سعر تاني" aria-label="سعر تاني">
            <button class="btn light">ابعت</button>
          </form>
        </div>`).join("")}`)) return;
    app.querySelectorAll("button[data-ride]").forEach(b => b.onclick = () =>
      act("offer_make", { p_ride: +b.dataset.ride, p_price: +b.dataset.price, p_eta: etaOf(b) }, b));
    app.querySelectorAll("select[name=eta]").forEach(x => x.onchange = () => { myEta = +x.value; x.blur(); });
    app.querySelectorAll("form.counter").forEach(f => f.onsubmit = (e) => {
      e.preventDefault();
      const price = Number(digits(f.counter.value));
      if (!Number.isInteger(price) || price < 5 || price > 5000) return toast("السعر من 5 لـ 5000 جنيه");
      f.counter.blur();
      act("offer_make", { p_ride: +f.dataset.ride, p_price: price, p_eta: etaOf(f) }, f.querySelector("button"));
    });
  }

  function driverForm(d) {
    const me = d || {};
    if (!draw("register", `
      <form class="card" novalidate>
        <h2>${d ? "تعديل بياناتي" : "تسجيل سواق جديد"}</h2>
        ${vehiclePicker("بتشتغل على إيه؟", me.vehicle)}
        <label>اسمك زي البطاقة<input name="name" maxlength="40" autocomplete="name" value="${esc(me.name)}"></label>
        <label>رقم موبايلك<input name="phone" inputmode="tel" maxlength="11" autocomplete="tel" placeholder="01xxxxxxxxx" value="${esc(me.phone)}"></label>
        <label>الرقم القومي<input name="national" inputmode="numeric" maxlength="14" placeholder="14 رقم" value="${esc(me.national_id)}"></label>
        <label id="has">معاك رخصة؟
          <select name="licensed">
            <option value="yes">أيوه معايا رخصة</option>
            <option value="no"${me.licensed === false ? " selected" : ""}>لأ، معنديش رخصة</option>
          </select>
        </label>
        <div class="group" id="with">
          <label>رقم رخصة القيادة<input name="license" maxlength="30" value="${esc(me.license_no)}"></label>
          <label>الرخصة سارية لحد<input name="expiry" type="date" value="${esc(me.license_expiry)}"></label>
        </div>
        <div class="group" id="without">
          <small>تقدر تسجل من غير رخصة، بس محتاجين ضامن من أهل البلد نعرفه.</small>
          <label>اسم الضامن<input name="gname" maxlength="40" value="${esc(me.guarantor_name)}"></label>
          <label>رقم موبايل الضامن<input name="gphone" inputmode="tel" maxlength="11" placeholder="01xxxxxxxxx" value="${esc(me.guarantor_phone)}"></label>
          ${rules(C.NO_LICENSE_RULES)}
        </div>
        <label>رقم المركبة أو علامة مميزة<input name="plate" maxlength="20" placeholder="رقم اللوحة، أو: جرار أحمر" value="${esc(me.plate)}"></label>
        <small>بياناتك للمراجعة بس، والركاب مش بيشوفوا الرقم القومي ولا بيانات الضامن.</small>
        ${rules(C.DRIVER_RULES)}
        <label class="check"><input type="checkbox" name="agree">موافق على القواعد دي</label>
        <button class="btn big">${d ? "احفظ" : "سجّل"}</button>
      </form>`)) return;
    const f = app.querySelector("form");
    const hasLicense = () => !C.VEHICLES[f.elements.vehicle.value].noLicense || f.licensed.value === "yes";
    function toggle() {
      f.querySelector("#has").hidden = !C.VEHICLES[f.elements.vehicle.value].noLicense;
      f.querySelector("#with").hidden = !hasLicense();
      f.querySelector("#without").hidden = hasLicense();
    }
    f.querySelectorAll("[name=vehicle], [name=licensed]").forEach(i => i.onchange = toggle);
    toggle();
    f.onsubmit = (e) => {
      e.preventDefault();
      const name = f.elements.name.value.trim(), phone = digits(f.phone.value), plate = f.plate.value.trim();
      if (name.length < 2) return toast("اكتب اسمك");
      if (!validPhone(phone)) return toast("رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01");
      const national = digits(f.national.value), license = f.license.value.trim(), expiry = f.expiry.value;
      if (!/^[23]\d{13}$/.test(national)) return toast("الرقم القومي لازم يكون 14 رقم صح");
      const licensed = hasLicense(), gname = f.gname.value.trim(), gphone = digits(f.gphone.value);
      if (licensed) {
        if (license.length < 3) return toast("اكتب رقم الرخصة");
        if (!expiry) return toast("اختار تاريخ انتهاء الرخصة");
        if (expiry < new Date().toLocaleDateString("en-CA")) return toast("الرخصة منتهية، جددها الأول");
      } else {
        if (gname.length < 2) return toast("اكتب اسم الضامن");
        if (!validPhone(gphone)) return toast("اكتب رقم موبايل الضامن صح");
        if (gphone === phone) return toast("رقم الضامن لازم يكون غير رقمك");
      }
      if (!plate) return toast("اكتب رقم المركبة أو علامة مميزة");
      if (!f.agree.checked) return toast("لازم توافق على القواعد");
      editing = false;
      act("driver_register", {
        p_vehicle: f.elements.vehicle.value, p_name: name, p_phone: phone, p_plate: plate,
        p_national_id: national, p_agreed: true, p_licensed: licensed,
        p_license_no: licensed ? license : null, p_license_expiry: licensed ? expiry : null,
        p_guarantor_name: licensed ? null : gname, p_guarantor_phone: licensed ? null : gphone
      }, f.querySelector(".big")).then(ok => { if (!ok) editing = !!d; });
    };
  }

  // ---------- أجزاء مشتركة ----------
  const etaOf = (el) => +el.closest(".card").querySelector("select[name=eta]").value;
  function minutes(n) {
    return n >= 3 && n <= 10 ? n + " دقايق" : n + " دقيقة";
  }
  function etaBox(left, who) {
    if (left == null) return "";
    return `<div class="card center eta big-eta">${left > 0 ? `⏱ فاضل حوالي ${minutes(left)}` : `⏱ المفروض ${who} على وصول`}</div>`;
  }
  function rules(list) {
    return `<ul class="rules">${list.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  }
  function badge(d) {
    return d.licensed ? `<span class="badge">✅ معاه رخصة</span>` : `<span class="badge no">⚠️ من غير رخصة</span>`;
  }
  function kind(d) {
    const v = C.VEHICLES[d.vehicle];
    return v.icon + " " + v.name;
  }
  function vehiclePicker(title, selected) {
    const first = C.VEHICLES[selected] ? selected : "tuktuk";
    return `<fieldset class="vehicles"><legend>${title}</legend>${Object.entries(C.VEHICLES).map(([id, v]) => `
      <label><input type="radio" name="vehicle" value="${id}"${id === first ? " checked" : ""}><span><b>${v.icon}</b>${v.name}</span></label>`).join("")}
    </fieldset>`;
  }
  function trip(r) {
    return `<div class="trip">
        <div><i class="dot"></i>${esc(r.from)}</div>
        <div><i class="dot end"></i>${esc(r.to)}</div>
      </div>
      <small>${kind(r)}${C.VEHICLES[r.vehicle].seats ? " · " + r.seats + " راكب" : ""}${r.note ? " · " + esc(r.note) : ""}</small>`;
  }
  function tripCard(r) {
    return `<div class="card">${trip(r)}<div class="price">${r.price} ج</div></div>`;
  }
  function stars(d) {
    return (d.rating ? `★ ${d.rating}` : "جديد") + ` · ${d.trips} رحلة`;
  }
  function contact(phone) {
    return `<div class="contact">
      <a class="btn" href="tel:${esc(phone)}">📞 اتصل</a>
      <a class="btn light" href="https://wa.me/2${esc(phone)}" target="_blank" rel="noopener">واتساب</a>
    </div><p dir="ltr">${esc(phone)}</p>`;
  }

  refresh();
})();
