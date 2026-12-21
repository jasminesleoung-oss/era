/* store.js — localStorage data layer. Single source of truth. */

var Store = (function () {
  var KEY = 'era:v1';

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function todayISO() {
    var d = new Date();
    var off = d.getTimezoneOffset();
    return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
  }

  function fresh() {
    return {
      profile: {
        name: '',
        sex: 'female',
        age: null,
        heightCm: null,
        weightKg: null,
        activity: 'moderate',
        goal: 'lose',
        units: 'imperial'
      },
      workouts: [],      // {id,date,type,name,durationMin,intensity,notes}
      meals: [],         // {id,date,name,calories,protein,carbs,fat}
      foodDatabase: [],  // {id,name,calories,protein,carbs,fat} — your own
                          // reusable food library, replaces an online search
      periodDays: [],     // {date, flow: 'light'|'medium'|'heavy'} — self-reported cycle log
      restDays: [],       // [ISO dates] — explicitly marked rest days
      exercises: [],       // {id,name,entries:[{id,date,text}]} — per-exercise progress log
      shoppingList: [],     // {id,name,done}
      shopHistory: [],      // names you've added before, newest first — quick re-add chips
      notes: [],            // {id,title,body,updated} — retired; converted into tasks
      shopCats: {},         // lowercase item name -> 'groceries' | 'house' | 'gifts'
      tasks: [],            // {id,title,due:'YYYY-MM-DD'|null,done,doneAt,created}
      meds: [],             // {id,name,dose,slots:[morning|afternoon|evening|bedtime],days:null|[0-6],start}
      medLog: [],           // {date,medId,slot} — one entry per dose taken
      periodOngoing: null,  // {start} while a period is in progress (days auto-fill until it's ended)
      fixes: {}             // one-time data corrections already applied
    };
  }

  var state = load();

  // cloud sync bookkeeping (no-ops until a user is set via setCloudUser)
  var cloudUserId = null;
  var pushTimer = null;
  var suppressPush = false;
  var dirty = false; // true once something changed on this device since the last markClean()

  function setCloudUser(id) { cloudUserId = id || null; }
  function markClean() { dirty = false; }
  function isDirty() { return dirty; }
  function snapshot() { return JSON.stringify(state); }

  function scheduleCloudPush() {
    if (suppressPush || !cloudUserId) return;
    if (!window.Cloud || !Cloud.enabled()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      Cloud.push(cloudUserId, state).catch(function (e) {
        console.warn('Cloud push failed (will retry on next change)', e);
      });
    }, 800);
  }

  // push immediately (used for first upload right after sign-in)
  function pushNow() {
    if (!cloudUserId || !window.Cloud || !Cloud.enabled()) return Promise.resolve(false);
    return Cloud.push(cloudUserId, state);
  }

  // overwrite in-memory + local state from a cloud pull, without echoing back
  function replaceState(newState) {
    suppressPush = true;
    state = Object.assign(fresh(), newState || {});
    if (!state.profile) state.profile = fresh().profile;
    save();
    suppressPush = false;
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return fresh();
      var parsed = JSON.parse(raw);
      var base = fresh();
      // shallow-merge so new fields survive upgrades
      for (var k in base) if (!(k in parsed)) parsed[k] = base[k];
      if (!parsed.profile) parsed.profile = base.profile;
      return parsed;
    } catch (e) {
      console.warn('Could not read saved data, starting fresh.', e);
      return fresh();
    }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { console.error('Save failed', e); }
    if (!suppressPush) dirty = true;
    scheduleCloudPush();
  }

  // ---- workouts -------------------------------------------------------
  function addWorkout(w) {
    w.id = uid();
    state.workouts.push(w);
    save();
  }

  function deleteWorkout(id) {
    state.workouts = state.workouts.filter(function (w) { return w.id !== id; });
    save();
  }

  function updateWorkout(id, patch) {
    var w = state.workouts.find(function (x) { return x.id === id; });
    if (!w) return;
    Object.assign(w, patch);
    save();
  }

  // ---- meals + food database --------------------------------------------
  // upserted by name (case-insensitive, trimmed) every time you log — the
  // database always reflects what you actually last ate for that food, and
  // a brand-new name is added automatically. This is the whole "search":
  // no network call, just a filter over this list.
  function upsertFoodDatabase(entry) {
    var name = (entry.name || '').trim();
    if (!name) return;
    var key = name.toLowerCase();
    var existing = state.foodDatabase.find(function (f) { return f.name.trim().toLowerCase() === key; });
    if (existing) {
      existing.name = name;
      existing.calories = entry.calories;
      existing.protein = entry.protein;
      existing.carbs = entry.carbs;
      existing.fat = entry.fat;
    } else {
      state.foodDatabase.push({
        id: uid(), name: name,
        calories: entry.calories, protein: entry.protein, carbs: entry.carbs, fat: entry.fat
      });
    }
  }

  function updateFoodDatabaseEntry(id, patch) {
    var f = state.foodDatabase.find(function (x) { return x.id === id; });
    if (!f) return;
    Object.assign(f, patch);
    if (patch.name != null) f.name = patch.name.trim();
    save();
  }

  function deleteFoodDatabaseEntry(id) {
    state.foodDatabase = state.foodDatabase.filter(function (f) { return f.id !== id; });
    save();
  }

  // one-time migration so upgrading doesn't start the database from zero —
  // seeds it from your existing meal history (most recent macros per name
  // wins, since state.meals is chronological).
  function ensureFoodDatabaseSeeded() {
    if (state.foodDatabaseSeeded) return;
    var byName = {};
    state.meals.forEach(function (m) {
      var name = (m.name || '').trim();
      if (!name) return;
      byName[name.toLowerCase()] = { name: name, calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat };
    });
    Object.keys(byName).forEach(function (k) { upsertFoodDatabase(byName[k]); });
    state.foodDatabaseSeeded = true;
    save();
  }

  function addMeal(m) {
    m.id = uid();
    state.meals.push(m);
    upsertFoodDatabase(m);
    save();
  }

  function deleteMeal(id) {
    state.meals = state.meals.filter(function (m) { return m.id !== id; });
    save();
  }

  function updateMeal(id, patch) {
    var m = state.meals.find(function (x) { return x.id === id; });
    if (!m) return;
    Object.assign(m, patch);
    upsertFoodDatabase(m);
    save();
  }

  // ---- exercise tracker (per-exercise progress log, e.g. "bicep curl: 25lbs
  // x10" or "5k in 28:00" — a running journal so you don't need a notes app.
  // One flat list, not scoped to a lineup slot — real exercises span
  // multiple slots (e.g. bicep curl shows up under both "upper body" and
  // "full body"), so per-slot buckets would just duplicate/fragment them.) --
  function addExercise(name) {
    var ex = { id: uid(), name: name, entries: [] };
    state.exercises.push(ex);
    save();
    return ex.id;
  }

  function deleteExercise(id) {
    state.exercises = state.exercises.filter(function (x) { return x.id !== id; });
    save();
  }

  function updateExercise(id, patch) {
    var ex = state.exercises.find(function (x) { return x.id === id; });
    if (!ex) return;
    Object.assign(ex, patch);
    save();
  }

  function logExerciseEntry(exerciseId, text) {
    var ex = state.exercises.find(function (x) { return x.id === exerciseId; });
    if (!ex) return;
    ex.entries.push({ id: uid(), date: todayISO(), text: text });
    save();
  }

  function deleteExerciseEntry(exerciseId, entryId) {
    var ex = state.exercises.find(function (x) { return x.id === exerciseId; });
    if (!ex) return;
    ex.entries = ex.entries.filter(function (e) { return e.id !== entryId; });
    save();
  }

  // ---- cycle tracking (self-reported period days; never tied to weight/calories) ----
  function togglePeriodDay(dateISO, flow) {
    var i = state.periodDays.findIndex(function (p) { return p.date === dateISO; });
    if (i !== -1) { state.periodDays.splice(i, 1); }
    else { state.periodDays.push({ date: dateISO, flow: flow || 'medium' }); }
    state.periodDays.sort(function (a, b) { return a.date.localeCompare(b.date); });
    save();
  }
  function isPeriodDay(dateISO) {
    return state.periodDays.some(function (p) { return p.date === dateISO; });
  }
  // logs a past period in one go: start date + how many days it lasted.
  function logPeriodRange(startISO, lengthDays, flow) {
    var d = new Date(startISO + 'T00:00:00');
    for (var i = 0; i < lengthDays; i++) {
      var iso = d.toISOString().slice(0, 10);
      if (!isPeriodDay(iso)) state.periodDays.push({ date: iso, flow: flow || 'medium' });
      d.setDate(d.getDate() + 1);
    }
    state.periodDays.sort(function (a, b) { return a.date.localeCompare(b.date); });
    save();
  }
  // removes every period day in [startISO, endISO] — used to delete/redo a logged period
  function deletePeriodRange(startISO, endISO) {
    state.periodDays = state.periodDays.filter(function (p) { return !(p.date >= startISO && p.date <= endISO); });
    save();
  }
  // groups period days into contiguous periods (gap <=2 days = same period),
  // and derives cycle lengths (days between period start dates).
  function cyclesSummary() {
    var days = state.periodDays.map(function (p) { return p.date; }).sort();
    var runs = [];
    days.forEach(function (d) {
      var last = runs[runs.length - 1];
      if (last) {
        var gap = Math.round((new Date(d + 'T00:00:00') - new Date(last[last.length - 1] + 'T00:00:00')) / 86400000);
        if (gap <= 2) { last.push(d); return; }
      }
      runs.push([d]);
    });
    var periods = runs.map(function (r) { return { start: r[0], end: r[r.length - 1], length: r.length }; });
    var cycleLengths = [];
    for (var i = 1; i < periods.length; i++) {
      cycleLengths.push(Math.round((new Date(periods[i].start + 'T00:00:00') - new Date(periods[i - 1].start + 'T00:00:00')) / 86400000));
    }
    var avgCycleLength = cycleLengths.length
      ? Math.round(cycleLengths.reduce(function (s, x) { return s + x; }, 0) / cycleLengths.length)
      : null;
    var nextPredicted = null;
    if (avgCycleLength && periods.length) {
      var lastStart = new Date(periods[periods.length - 1].start + 'T00:00:00');
      lastStart.setDate(lastStart.getDate() + avgCycleLength);
      nextPredicted = lastStart.toISOString().slice(0, 10);
    }
    return { periods: periods.reverse(), cycleLengths: cycleLengths, avgCycleLength: avgCycleLength, nextPredicted: nextPredicted };
  }

  // ---- lists: shopping list + notes ----------------------------------------
  function addShopItem(name, cat) {
    name = (name || '').trim();
    if (!name) return;
    cat = cat || 'groceries';
    var k = name.toLowerCase();
    if (!state.shopCats) state.shopCats = {};
    var existing = state.shoppingList.find(function (i) { return i.name.toLowerCase() === k; });
    if (existing) existing.done = false;
    else state.shoppingList.push({ id: uid(), name: name, done: false, cat: cat });
    state.shopCats[k] = existing ? (existing.cat || cat) : cat;
    state.shopHistory = [name].concat(state.shopHistory.filter(function (n) { return n.toLowerCase() !== k; })).slice(0, 60);
    save();
  }
  // flag an item as something that has to be bought today
  function toggleShopToday(id) {
    var i = state.shoppingList.find(function (x) { return x.id === id; });
    if (!i) return;
    i.today = i.today ? null : todayISO();
    save();
  }
  function toggleShopItem(id) {
    var i = state.shoppingList.find(function (x) { return x.id === id; });
    if (!i) return;
    i.done = !i.done;
    save();
  }
  function deleteShopItem(id) {
    state.shoppingList = state.shoppingList.filter(function (i) { return i.id !== id; });
    save();
  }
  function clearDoneShopItems() {
    state.shoppingList = state.shoppingList.filter(function (i) { return !i.done; });
    save();
  }
  function addNote() {
    var n = { id: uid(), title: '', body: '', updated: Date.now() };
    state.notes.push(n);
    save();
    return n.id;
  }
  function updateNote(id, patch) {
    var n = state.notes.find(function (x) { return x.id === id; });
    if (!n) return;
    if (n.title === patch.title && n.body === patch.body) return;
    Object.assign(n, patch);
    n.updated = Date.now();
    save();
  }
  function deleteNote(id) {
    state.notes = state.notes.filter(function (n) { return n.id !== id; });
    save();
  }

  // ---- tasks: to-dos with optional deadlines -------------------------------
  function addTask(title, due) {
    title = (title || '').trim();
    if (!title) return null;
    var t = { id: uid(), title: title, due: due || null, done: false, doneAt: null, created: Date.now() };
    state.tasks.push(t);
    save();
    return t.id;
  }
  function updateTask(id, patch) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    Object.assign(t, patch);
    save();
  }
  function toggleTask(id) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    t.done = !t.done;
    t.doneAt = t.done ? Date.now() : null;
    save();
  }
  function deleteTask(id) {
    state.tasks = state.tasks.filter(function (t) { return t.id !== id; });
    save();
  }
  function clearDoneTasks() {
    state.tasks = state.tasks.filter(function (t) { return !t.done; });
    save();
  }

  // ---- ongoing period: "started" fills each day until "ended" ---------------
  var MAX_PERIOD_DAYS = 10;
  function addDaysISO(iso, n) {
    var d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function startPeriod(startISO) {
    state.periodOngoing = { start: startISO || todayISO() };
    syncOngoingPeriod(true);
  }
  // fills every day from start through today; auto-ends after MAX_PERIOD_DAYS
  function syncOngoingPeriod(force) {
    var og = state.periodOngoing;
    if (!og) return;
    var today = todayISO();
    var changed = !!force;
    var capEnd = addDaysISO(og.start, MAX_PERIOD_DAYS - 1);
    var through = today < capEnd ? today : capEnd;
    for (var d = og.start; d <= through; d = addDaysISO(d, 1)) {
      if (!state.periodDays.some(function (p) { return p.date === d; })) {
        state.periodDays.push({ date: d, flow: 'medium' });
        changed = true;
      }
    }
    if (today > capEnd) { state.periodOngoing = null; changed = true; }
    if (changed) {
      state.periodDays.sort(function (a, b) { return a.date.localeCompare(b.date); });
      save();
    }
  }
  // last day of the period; anything after it in the ongoing run is removed
  function endPeriod(endISO) {
    var og = state.periodOngoing;
    if (!og) return;
    state.periodDays = state.periodDays.filter(function (p) { return !(p.date >= og.start && p.date > endISO); });
    state.periodOngoing = null;
    save();
  }

  // sets the last day of the most recent period: trims days after it, or fills
  // in days up to it. Works whether or not the period was left "ongoing".
  function setPeriodEnd(endISO) {
    var runs = cyclesSummary().periods;
    var last = runs[0];
    if (!last || endISO < last.start) return false;
    state.periodDays = state.periodDays.filter(function (p) { return !(p.date >= last.start && p.date > endISO); });
    for (var d = last.start; d <= endISO; d = addDaysISO(d, 1)) {
      if (!state.periodDays.some(function (p) { return p.date === d; })) state.periodDays.push({ date: d, flow: 'medium' });
    }
    state.periodDays.sort(function (a, b) { return a.date.localeCompare(b.date); });
    state.periodOngoing = null;
    save();
    return true;
  }

  // one-time corrections the user asked for. Each runs once (flag in state.fixes).
  function applyKnownFixes() {
    if (!state.fixes) state.fixes = {};
    var changed = false;
    // "my period ended on Dec 18, 2026"
    if (!state.fixes.periodEnd20261218) {
      var END = '2026-12-18';
      var og = state.periodOngoing;
      var runs = cyclesSummary().periods;
      var last = runs[0];
      var start = og ? og.start : (last && last.start <= END && last.start >= addDaysISO(END, -10) ? last.start : null);
      if (start && start <= END) {
        if (og) { state.periodOngoing = null; }
        // make sure the run beginning at `start` exists, then end it on the 18th
        for (var d = start; d <= END; d = addDaysISO(d, 1)) {
          if (!state.periodDays.some(function (p) { return p.date === d; })) state.periodDays.push({ date: d, flow: 'medium' });
        }
        state.periodDays = state.periodDays.filter(function (p) { return !(p.date >= start && p.date > END && p.date <= addDaysISO(start, MAX_PERIOD_DAYS)); });
        state.periodDays.sort(function (a, b) { return a.date.localeCompare(b.date); });
        changed = true;
      }
      state.fixes.periodEnd20261218 = true;
      changed = true;
    }
    // notes became tasks: carry any existing notes over as open-ended tasks
    if (!state.fixes.notesToTasks) {
      if (!state.tasks) state.tasks = [];
      (state.notes || []).forEach(function (n) {
        var body = (n.body || '').trim();
        var title = (n.title || '').trim() || body.split('\n')[0];
        if (!title) return;
        if (state.tasks.some(function (t) { return t.id === 'n-' + n.id; })) return;
        state.tasks.push({ id: 'n-' + n.id, title: title.slice(0, 140), due: null, done: false, doneAt: null, created: n.updated || Date.now() });
      });
      state.fixes.notesToTasks = true;
      changed = true;
    }
    if (changed) save();
    return changed;
  }

  // ---- meds ---------------------------------------------------------------
  function addMed(m) {
    var med = {
      id: uid(), name: m.name, dose: m.dose || '',
      slots: m.slots && m.slots.length ? m.slots : ['morning'],
      days: m.days && m.days.length && m.days.length < 7 ? m.days : null,
      start: m.start || todayISO()
    };
    state.meds.push(med);
    save();
    return med.id;
  }
  function updateMed(id, patch) {
    var m = state.meds.find(function (x) { return x.id === id; });
    if (!m) return;
    Object.assign(m, patch);
    if (patch.days !== undefined) m.days = patch.days && patch.days.length && patch.days.length < 7 ? patch.days : null;
    save();
  }
  function deleteMed(id) {
    state.meds = state.meds.filter(function (m) { return m.id !== id; });
    state.medLog = state.medLog.filter(function (l) { return l.medId !== id; });
    save();
  }
  function doseTaken(medId, slot, date) {
    return state.medLog.some(function (l) { return l.medId === medId && l.slot === slot && l.date === date; });
  }
  function toggleDose(medId, slot, date) {
    var i = state.medLog.findIndex(function (l) { return l.medId === medId && l.slot === slot && l.date === date; });
    if (i !== -1) state.medLog.splice(i, 1);
    else state.medLog.push({ date: date, medId: medId, slot: slot });
    save();
    return i === -1;
  }
  // doses scheduled for a date: [{med, slot, taken}]
  function dosesDue(date, onlyMedId) {
    var dow = new Date(date + 'T00:00:00').getDay();
    var out = [];
    state.meds.forEach(function (m) {
      if (onlyMedId && m.id !== onlyMedId) return;
      if (date < m.start) return;
      if (m.days && m.days.indexOf(dow) === -1) return;
      m.slots.forEach(function (slot) { out.push({ med: m, slot: slot, taken: doseTaken(m.id, slot, date) }); });
    });
    return out;
  }
  // consecutive days (ending today) where every scheduled dose was taken.
  // Days with nothing scheduled are skipped, and today not being done yet
  // isn't a break — it's just not over.
  function medStreak(onlyMedId) {
    var today = todayISO();
    var streak = 0;
    for (var i = 0; i < 400; i++) {
      var date = addDaysISO(today, -i);
      var due = dosesDue(date, onlyMedId);
      if (!due.length) continue;
      var complete = due.every(function (d) { return d.taken; });
      if (complete) streak++;
      else if (i === 0) continue;
      else break;
    }
    return streak;
  }
  // share of scheduled doses taken over the last n days (today excluded unless finished)
  function medAdherence(days) {
    var today = todayISO(), due = 0, taken = 0;
    for (var i = 0; i < days; i++) {
      dosesDue(addDaysISO(today, -i)).forEach(function (d) { due++; if (d.taken) taken++; });
    }
    return { due: due, taken: taken, pct: due ? Math.round((taken / due) * 100) : null };
  }

  // the simple version: one daily "did you take your meds?" check-in.
  function medsDone(date) {
    var due = dosesDue(date);
    return due.length > 0 && due.every(function (d) { return d.taken; });
  }
  function setDailyMeds(date, taken) {
    if (!state.meds.length) {
      state.meds.push({ id: uid(), name: 'meds', dose: '', slots: ['morning'], days: null, start: addDaysISO(todayISO(), -13) });
    }
    if (taken) state.meds.forEach(function (m) { if (date < m.start) m.start = date; });
    dosesDue(date).forEach(function (d) {
      if (d.taken !== taken) {
        var i = state.medLog.findIndex(function (l) { return l.medId === d.med.id && l.slot === d.slot && l.date === date; });
        if (i !== -1) state.medLog.splice(i, 1);
        else state.medLog.push({ date: date, medId: d.med.id, slot: d.slot });
      }
    });
    save();
  }

  // ---- profile --------------------------------------------------------
  function setProfile(p) {
    state.profile = Object.assign({}, state.profile, p);
    save();
  }

  // ---- import / export -----------------------------------------------
  function exportJSON() { return JSON.stringify(state, null, 2); }

  function importJSON(text) {
    var parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid file');
    state = Object.assign(fresh(), parsed);
    save();
  }

  function resetAll() { state = fresh(); save(); }

  // helpers for views
  function mealsOn(date) { return state.meals.filter(function (m) { return m.date === date; }); }
  function workoutsOn(date) { return state.workouts.filter(function (w) { return w.date === date; }); }

  // ---- weekly helpers (Mon-start week containing the given/today's date) ----
  function weekStartISO(dateISO) {
    var d = new Date((dateISO || todayISO()) + 'T00:00:00');
    var day = d.getDay(); // 0=Sun..6=Sat
    d.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
    return d.toISOString().slice(0, 10);
  }
  function workoutsThisWeek() {
    var start = weekStartISO();
    return state.workouts.filter(function (w) { return w.date >= start; });
  }
  // rest day is an explicit, reversible mark — not inferred from missing
  // logs, so it's a real toggle like every other lineup slot.
  function toggleRestDay(dateISO) {
    var i = state.restDays.indexOf(dateISO);
    if (i !== -1) state.restDays.splice(i, 1);
    else state.restDays.push(dateISO);
    save();
  }
  function isRestDay(dateISO) { return state.restDays.indexOf(dateISO) !== -1; }
  function restDaysTakenThisWeek() {
    var start = weekStartISO();
    return state.restDays.filter(function (d) { return d >= start; }).length;
  }

  return {
    get state() { return state; },
    uid: uid,
    todayISO: todayISO,
    save: save,
    setCloudUser: setCloudUser,
    markClean: markClean,
    isDirty: isDirty,
    snapshot: snapshot,
    pushNow: pushNow,
    replaceState: replaceState,
    addWorkout: addWorkout,
    deleteWorkout: deleteWorkout,
    updateWorkout: updateWorkout,
    addMeal: addMeal,
    deleteMeal: deleteMeal,
    updateMeal: updateMeal,
    upsertFoodDatabase: upsertFoodDatabase,
    updateFoodDatabaseEntry: updateFoodDatabaseEntry,
    deleteFoodDatabaseEntry: deleteFoodDatabaseEntry,
    ensureFoodDatabaseSeeded: ensureFoodDatabaseSeeded,
    setProfile: setProfile,
    exportJSON: exportJSON,
    importJSON: importJSON,
    resetAll: resetAll,
    mealsOn: mealsOn,
    workoutsOn: workoutsOn,
    workoutsThisWeek: workoutsThisWeek,
    restDaysTakenThisWeek: restDaysTakenThisWeek,
    toggleRestDay: toggleRestDay,
    isRestDay: isRestDay,
    addExercise: addExercise,
    deleteExercise: deleteExercise,
    updateExercise: updateExercise,
    logExerciseEntry: logExerciseEntry,
    deleteExerciseEntry: deleteExerciseEntry,
    togglePeriodDay: togglePeriodDay,
    logPeriodRange: logPeriodRange,
    deletePeriodRange: deletePeriodRange,
    isPeriodDay: isPeriodDay,
    cyclesSummary: cyclesSummary,
    addShopItem: addShopItem,
    toggleShopItem: toggleShopItem,
    deleteShopItem: deleteShopItem,
    clearDoneShopItems: clearDoneShopItems,
    toggleShopToday: toggleShopToday,
    medsDone: medsDone,
    setDailyMeds: setDailyMeds,
    addTask: addTask,
    updateTask: updateTask,
    toggleTask: toggleTask,
    deleteTask: deleteTask,
    clearDoneTasks: clearDoneTasks,
    addNote: addNote,
    updateNote: updateNote,
    deleteNote: deleteNote,
    startPeriod: startPeriod,
    endPeriod: endPeriod,
    setPeriodEnd: setPeriodEnd,
    applyKnownFixes: applyKnownFixes,
    syncOngoingPeriod: syncOngoingPeriod,
    addMed: addMed,
    updateMed: updateMed,
    deleteMed: deleteMed,
    toggleDose: toggleDose,
    doseTaken: doseTaken,
    dosesDue: dosesDue,
    medStreak: medStreak,
    medAdherence: medAdherence
  };
})();
