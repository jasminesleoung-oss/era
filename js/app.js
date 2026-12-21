/* app.js — UI rendering, navigation, and event wiring. Vanilla DOM. */

(function () {
  var viewEl = document.getElementById('view');
  var tabbar = document.getElementById('tabbar');
  var toastEl = document.getElementById('toast');
  var current = 'today';
  var LAST_VIEW_KEY = 'era:lastView';

  // ---- tiny helpers ---------------------------------------------------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function el(html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }
  // truly random (not seeded) so repeat logs in one sitting still feel varied
  function pickRandom(variants) {
    return variants[Math.floor(Math.random() * variants.length)];
  }
  var FOOD_LOGGED_MSGS = ['fed & thriving 😌', 'slay, that\'s logged 💅', 'nutrition: handled ✨', 'logged it, no cap'];
  var WORKOUT_LOGGED_MSGS = ['logged it, that girl behavior 💪', 'workout slayed 💪', 'that\'s a W, logged 🔥', 'movement secured 💪'];
  var NUM_LOGGED_MSGS = ['logged ✨', 'slay, numbers updated 💪', 'pr energy, logged ✨'];
  function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }

  // ---- in-progress form drafts (survives the PWA getting backgrounded and
  // reloaded mid-entry) — local-only, never synced, cleared on submit or
  // on an explicit close so it doesn't linger once you're done with it. ----
  var FORM_DRAFT_KEY = 'era:formDraft';
  function saveFormDraft(kind, data) {
    try {
      var all = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
      all[kind] = data;
      localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(all));
    } catch (e) { /* ignore — drafts are a nice-to-have */ }
  }
  function loadFormDraft(kind) {
    try {
      var all = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
      return all[kind] || null;
    } catch (e) { return null; }
  }
  function clearFormDraft(kind) {
    try {
      var all = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
      delete all[kind];
      localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(all));
    } catch (e) { /* ignore */ }
  }

  // unit conversions (internal storage is always metric: cm + kg)
  function cmToFtIn(cm) {
    var ti = cm / 2.54, ft = Math.floor(ti / 12), inch = Math.round(ti - ft * 12);
    if (inch === 12) { ft += 1; inch = 0; }
    return { ft: ft, inch: inch };
  }
  function ftInToCm(ft, inch) { return (num(ft) * 12 + num(inch)) * 2.54; }
  function kgToLbs(kg) { return Math.round(kg / 0.453592); }
  function lbsToKg(lbs) { return num(lbs) * 0.453592; }
  function sum(arr, f) { return arr.reduce(function (s, x) { return s + f(x); }, 0); }
  function prettyDate(iso) {
    var d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  // ---- routing --------------------------------------------------------
  // persists the current view locally — purely a this-device UI convenience,
  // not synced — so reopening the app (or the OS reloading the PWA after
  // backgrounding) resumes where you left off instead of always dropping
  // back to home.
  function setView(name) {
    if (name !== 'fitness') foodLogDate = null;
    current = name;
    [].forEach.call(tabbar.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.dataset.view === name);
    });
    try { localStorage.setItem(LAST_VIEW_KEY, name); }
    catch (e) { /* ignore — resume is a nice-to-have, not critical */ }
    render();
  }

  function restoreLastView() {
    try {
      var name = localStorage.getItem(LAST_VIEW_KEY);
      if (name === 'tracker') name = 'wellness';
      if (name && views[name]) return name;
    } catch (e) { /* ignore */ }
    return null;
  }

  function render() {
    var fn = views[current] || views.today;
    viewEl.innerHTML = '';
    viewEl.appendChild(fn());
    viewEl.scrollTop = 0;
    var listsTabBtn = document.querySelector('.tab[data-view=lists]');
    if (listsTabBtn) listsTabBtn.classList.toggle('flag', urgentTaskCount() > 0);
  }

  var views = {};

  // ==== HOME (tracker + plan + log, all in one) =======================
  function calorieVibe(eaten, target) {
    if (!target) return '';
    if (eaten <= 0) return 'nothing logged yet — let’s fuel up ✨';
    var pct = eaten / target;
    if (pct < 0.5) return 'good start, keep fueling up 🍽️';
    if (pct < 0.9) return 'getting there, halfway to iconic 👀';
    if (pct <= 1.1) return 'target: secured 🎯 certified iconic behavior';
    return 'logged & moving on, no notes 💅';
  }

  var WORKOUT_TYPES = [
    'Strength (Full-body)', 'Strength (Upper+Core)', 'Strength (Lower-body)',
    'F45 – Resistance', 'F45 – Cardio', 'Running/Spin', 'Cardio', 'HIIT',
    'Yoga/Mobility', 'Sport', 'Walk', 'Other'
  ];
  // editing state for the fitness-tab log forms — reset at the top of every
  // views.fitness() call so it never leaks across a full re-render.
  var editingWorkoutId = null;
  var editingMealId = null;

  function workoutFormHTML(presetType) {
    var opts = WORKOUT_TYPES.map(function (t) {
      return '<option' + (t === presetType ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('');
    return '<h3 style="margin-top:2px">add a workout</h3>' +
      '<form id="wForm" class="form-grid">' +
      '<label class="wide">date<span class="date-wrap"><input name="date" type="date" value="' + Store.todayISO() + '" max="' + Store.todayISO() + '" required></span></label>' +
      '<label>name<input name="name" placeholder="e.g. morning run" required></label>' +
      '<label>type<select name="type">' + opts + '</select></label>' +
      '<label>duration (min)<input name="durationMin" type="number" min="1" value="30" required></label>' +
      '<label>intensity<select name="intensity">' +
        '<option value="low">Low</option><option value="moderate" selected>Moderate</option><option value="high">High</option>' +
      '</select></label>' +
      '<label class="wide">notes<input name="notes" placeholder="optional"></label>' +
      '<button class="btn primary wide" type="submit">log workout</button>' +
      '</form>';
  }

  // ---- food logging: tap something from your own list to log it ---------
  // foodLogDate stays null for "today"; it's only set while backfilling a
  // past day, and resets as soon as you leave the fitness tab.
  var foodLogDate = null;
  function foodDate() { return foodLogDate || Store.todayISO(); }
  function foodKey(name) { return (name || '').trim().toLowerCase(); }

  // your most-logged foods (ties → most recent), with their latest macros
  function frequentFoods(limit) {
    var counts = {}, last = {};
    Store.state.meals.forEach(function (m, i) {
      var k = foodKey(m.name);
      if (!k) return;
      counts[k] = (counts[k] || 0) + 1;
      last[k] = i;
    });
    return Store.state.foodDatabase
      .filter(function (f) { return counts[foodKey(f.name)]; })
      .sort(function (a, b) {
        var ka = foodKey(a.name), kb = foodKey(b.name);
        return (counts[kb] - counts[ka]) || (last[kb] - last[ka]);
      })
      .slice(0, limit);
  }

  function logFoodEntry(f, quiet) {
    Store.addMeal({
      name: f.name, calories: num(f.calories), protein: num(f.protein),
      carbs: num(f.carbs), fat: num(f.fat), date: foodDate()
    });
    if (!quiet) toast(foodDate() === Store.todayISO() ? pickRandom(FOOD_LOGGED_MSGS) : 'backfilled ✨ streaks updated');
  }

  // keeps whatever's typed if the app gets backgrounded and reloaded
  // mid-entry, instead of silently clearing it.
  function wireDraft(kind, formWrap, fieldNames, editingIdGetter, editingIdSetter) {
    // scoped to formWrap and a plain attribute selector (not form[name]) so
    // it works while the tree is still detached; the 'input' listener lives
    // on formWrap so it catches every field.
    function fieldEl(n) { return formWrap.querySelector('[name="' + n + '"]'); }
    function save() {
      var fields = {};
      fieldNames.forEach(function (n) { var f = fieldEl(n); fields[n] = f ? f.value : ''; });
      saveFormDraft(kind, {
        editingId: editingIdGetter(),
        submitLabel: formWrap.querySelector('button[type=submit]').textContent,
        fields: fields
      });
    }
    formWrap.addEventListener('input', save);
    var draft = loadFormDraft(kind);
    if (draft && draft.fields) {
      editingIdSetter(draft.editingId || null);
      formWrap.querySelector('button[type=submit]').textContent = draft.submitLabel || formWrap.querySelector('button[type=submit]').textContent;
      fieldNames.forEach(function (n) { var f = fieldEl(n); if (f && draft.fields[n] != null) f.value = draft.fields[n]; });
      formWrap.style.display = 'block';
    }
  }

  function fuelCard(t) {
    var today = Store.todayISO();
    var date = foodDate();
    var backfilling = date !== today;

    var todayMeals = Store.mealsOn(today);
    var calEaten = sum(todayMeals, function (m) { return num(m.calories); });
    var proteinEaten = sum(todayMeals, function (m) { return num(m.protein); });
    var carbsEaten = sum(todayMeals, function (m) { return num(m.carbs); });
    var fatEaten = sum(todayMeals, function (m) { return num(m.fat); });

    var card = el('<div class="card"></div>');
    card.appendChild(el('<div class="card-head"><h3>fuel check 🍽️</h3></div>'));
    card.appendChild(el('<p class="vibe-note">' + esc(calorieVibe(calEaten, t.calories)) + '</p>'));
    var grid = el('<div class="metric-grid"></div>');
    grid.appendChild(metricCard('calories', calEaten, t.calories, 'kcal'));
    grid.appendChild(metricCard('protein', proteinEaten, t.protein, 'g'));
    grid.appendChild(metricCard('carbs', carbsEaten, t.carbs, 'g'));
    grid.appendChild(metricCard('fat', fatEaten, t.fat, 'g'));
    card.appendChild(grid);

    card.appendChild(el('<p class="muted small" style="margin-top:12px">weight loss: <strong>' + t.minCalories +
      ' kcal</strong> · maintenance: <strong>' + t.tdee + ' kcal</strong>' +
      (t.floored ? ' — your target’s held at the floor.' : '') + '</p>'));

    // ---- quick add ----
    var quick = el('<div class="quick-add"></div>');
    quick.innerHTML =
      '<div class="quick-label">' + (backfilling
        ? 'logging for <strong>' + esc(prettyDate(date)) + '</strong> · <button type="button" class="link-btn" id="foodBackToday">back to today</button>'
        : 'what did you eat?') + '</div>' +
      '<div class="search-row"><input id="foodSearch" placeholder="search your foods…" autocomplete="off"></div>' +
      '<ul class="results" id="results"></ul>' +
      '<div id="frequentWrap"></div>' +
      '<div class="quick-actions">' +
        '<button type="button" class="btn small primary" id="pasteBtn">📋 paste from Claude</button>' +
        '<button type="button" class="btn small" id="newFoodBtn">+ new food</button>' +
        '<button type="button" class="link-btn" id="pastDayBtn">past day</button>' +
      '</div>' +
      '<div id="pasteWrap" style="display:none;margin-top:6px">' +
        '<textarea id="pasteBox" class="note-body" style="min-height:76px" placeholder="paste Claude’s nutrition answer here…"></textarea>' +
        '<div id="pastePreview"></div>' +
        '<button type="button" class="link-btn" id="pasteTip" style="margin-top:8px">copy a prompt so Claude’s answers paste perfectly</button>' +
      '</div>' +
      '<div class="search-row" id="pastDayRow" style="display:none"><input type="date" id="pastDayInput" max="' + today + '" value="' + date + '"></div>';
    card.appendChild(quick);

    var searchInput = quick.querySelector('#foodSearch');
    var resultsEl = quick.querySelector('#results');
    var freqWrap = quick.querySelector('#frequentWrap');

    function pick(f) { logFoodEntry(f); render(); }

    var frequent = frequentFoods(8);
    if (frequent.length) {
      freqWrap.innerHTML = '<div class="recent-label">your usuals — tap to log ⚡</div>';
      var row = el('<div class="recent-chips"></div>');
      frequent.forEach(function (f) {
        var chip = el('<button type="button" class="chip">' + esc(f.name) +
          ' <span class="chip-cal">' + num(f.calories) + '</span></button>');
        chip.addEventListener('click', function () { pick(f); });
        row.appendChild(chip);
      });
      freqWrap.appendChild(row);
    }

    // ---- new / edit form (collapsed until needed) ----
    var formWrap = el('<div id="foodFormWrap" style="display:none;margin-top:6px"></div>');
    formWrap.innerHTML =
      '<h3 id="foodFormTitle" style="margin-top:2px">new food</h3>' +
      '<form id="mForm" class="form-grid">' +
      '<label class="wide">name<input name="name" placeholder="e.g. chicken & rice bowl" autocomplete="off" required></label>' +
      '<label>calories<input name="calories" type="number" inputmode="decimal" min="0" required></label>' +
      '<label>protein (g)<input name="protein" type="number" inputmode="decimal" min="0" placeholder="0"></label>' +
      '<details class="wide more-macros"><summary>carbs &amp; fat (optional)</summary>' +
        '<div class="form-grid" style="margin-top:10px">' +
        '<label>carbs (g)<input name="carbs" type="number" inputmode="decimal" min="0" placeholder="0"></label>' +
        '<label>fat (g)<input name="fat" type="number" inputmode="decimal" min="0" placeholder="0"></label>' +
        '</div></details>' +
      '<button class="btn primary wide" type="submit">log it</button>' +
      '<button type="button" class="link-btn wide" id="foodFormCancel">cancel</button>' +
      '</form>';
    card.appendChild(formWrap);
    var mForm = formWrap.querySelector('#mForm');
    var formTitle = formWrap.querySelector('#foodFormTitle');
    var submitBtn = formWrap.querySelector('button[type=submit]');

    function openForm(p, editing) {
      p = p || {};
      mForm.name.value = p.name || '';
      mForm.calories.value = p.calories != null ? num(p.calories) : '';
      mForm.protein.value = p.protein != null ? num(p.protein) : '';
      mForm.carbs.value = p.carbs != null ? num(p.carbs) : '';
      mForm.fat.value = p.fat != null ? num(p.fat) : '';
      formTitle.textContent = editing ? 'edit food' : 'new food';
      submitBtn.textContent = editing ? 'save changes' : 'log it';
      formWrap.style.display = 'block';
      formWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      (p.name ? mForm.calories : mForm.name).focus();
    }
    function closeForm() {
      editingMealId = null;
      clearFormDraft('food');
      formWrap.style.display = 'none';
    }

    quick.querySelector('#newFoodBtn').addEventListener('click', function () {
      if (formWrap.style.display !== 'none') { closeForm(); return; }
      openForm({ name: searchInput.value.trim() }, false);
    });
    formWrap.querySelector('#foodFormCancel').addEventListener('click', closeForm);

    // ---- search over your own list ----
    function runSearch() {
      var raw = searchInput.value.trim();
      var q = raw.toLowerCase();
      if (!q) { resultsEl.innerHTML = ''; freqWrap.style.display = ''; return; }
      freqWrap.style.display = 'none';
      var matches = Store.state.foodDatabase.filter(function (f) {
        return foodKey(f.name).indexOf(q) !== -1;
      }).sort(function (a, b) {
        var sa = foodKey(a.name).indexOf(q) === 0 ? 0 : 1, sb = foodKey(b.name).indexOf(q) === 0 ? 0 : 1;
        return sa - sb || a.name.localeCompare(b.name);
      }).slice(0, 6);
      resultsEl.innerHTML = '';
      matches.forEach(function (f) {
        var li = el('<li><span class="result-name">' + esc(f.name) + '</span>' +
          '<span class="result-macros">' + num(f.calories) + ' kcal · ' + num(f.protein) + 'g P · tap to log</span></li>');
        li.addEventListener('click', function () { pick(f); });
        resultsEl.appendChild(li);
      });
      var exact = matches.some(function (f) { return foodKey(f.name) === q; });
      if (!exact) {
        var add = el('<li class="add-new"><span class="result-name">+ add “' + esc(raw) + '” as a new food</span></li>');
        add.addEventListener('click', function () {
          searchInput.value = ''; runSearch();
          openForm({ name: raw }, false);
        });
        resultsEl.appendChild(add);
      }
    }
    searchInput.addEventListener('input', runSearch);

    // ---- paste Claude's nutrition answer → review → log ----
    var pasteWrap = quick.querySelector('#pasteWrap');
    var pasteBox = quick.querySelector('#pasteBox');
    var pastePreview = quick.querySelector('#pastePreview');

    function renderPaste() {
      pastePreview.innerHTML = '';
      var text = pasteBox.value;
      if (!text.trim()) return;
      var res = Parse.nutrition(text);
      if (!res.ok) {
        pastePreview.appendChild(el('<p class="muted small" style="margin:10px 0 0">couldn’t find calories in that. It needs numbers like “520 kcal, 42g protein”. You can also use + new food.</p>'));
        return;
      }
      var items = res.items.slice();
      if (!items.length && res.total) items = [res.total];
      var mode = items.length > 1 ? 'items' : 'single';
      var mealName = '';
      var box = el('<div class="paste-preview"></div>');
      pastePreview.appendChild(box);

      function totals() { return items.length === 1 ? items[0] : (res.total || Parse.sumOf(items)); }

      function draw() {
        box.innerHTML = '';
        if (!items.length) { pastePreview.innerHTML = ''; return; }
        if (items.length > 1) {
          var seg = el('<div class="seg" style="margin:12px 0 10px"><button type="button" class="seg-btn' + (mode === 'items' ? ' active' : '') + '" data-m="items">log ' + items.length + ' items</button>' +
            '<button type="button" class="seg-btn' + (mode === 'meal' ? ' active' : '') + '" data-m="meal">log as one meal</button></div>');
          seg.querySelectorAll('.seg-btn').forEach(function (b) {
            b.addEventListener('click', function () { mode = b.dataset.m; draw(); });
          });
          box.appendChild(seg);
        } else {
          box.appendChild(el('<div class="quick-label">found this:</div>'));
        }
        var ul = el('<ul class="entry-list"></ul>');
        items.forEach(function (it, idx) {
          var li = el('<li><span class="entry-main">' + (it.name ? esc(it.name) : '<span class="muted">unnamed</span>') + ' · ' + it.calories +
            ' kcal · ' + it.protein + 'g P · ' + it.carbs + 'g C · ' + it.fat + 'g F</span>' +
            (items.length > 1 ? '<button class="icon-btn" title="remove">✕</button>' : '') + '</li>');
          var rm = li.querySelector('[title=remove]');
          if (rm) rm.addEventListener('click', function () { items.splice(idx, 1); if (items.length < 2) mode = 'single'; draw(); });
          ul.appendChild(li);
        });
        box.appendChild(ul);

        var needsName = (items.length === 1 && !items[0].name) || (items.length > 1 && mode === 'meal');
        var nameInput = null;
        if (needsName) {
          if (items.length > 1) {
            var t = totals();
            box.appendChild(el('<p class="muted small" style="margin:10px 0 0">one entry: ' + t.calories + ' kcal · ' + t.protein + 'g P · ' + t.carbs + 'g C · ' + t.fat + 'g F</p>'));
          }
          nameInput = el('<input class="note-title" style="margin-top:10px" placeholder="name this meal" autocomplete="off">');
          nameInput.value = mealName;
          nameInput.addEventListener('input', function () { mealName = nameInput.value; });
          box.appendChild(nameInput);
        }
        var go = el('<button type="button" class="btn primary wide" style="margin-top:10px">' +
          (items.length > 1 ? (mode === 'meal' ? 'log as one meal' : 'log all ' + items.length) : 'log it') + '</button>');
        go.addEventListener('click', function () {
          var toLog;
          if (items.length === 1 || mode === 'meal') {
            var base = totals();
            var nm = (items.length === 1 && items[0].name) ? items[0].name : mealName.trim();
            if (!nm) { toast('give it a name first 😌'); if (nameInput) nameInput.focus(); return; }
            toLog = [{ name: nm, calories: base.calories, protein: base.protein, carbs: base.carbs, fat: base.fat }];
          } else toLog = items;
          toLog.forEach(function (f) { logFoodEntry(f, true); });
          toast(toLog.length > 1 ? 'logged ' + toLog.length + ' items ✨' : (foodDate() === today ? pickRandom(FOOD_LOGGED_MSGS) : 'backfilled ✨ streaks updated'));
          render();
        });
        box.appendChild(go);
        if (items.length === 1) {
          var edit = el('<button type="button" class="link-btn wide" style="margin-top:8px;display:block">edit details first</button>');
          edit.addEventListener('click', function () {
            pasteWrap.style.display = 'none';
            openForm(items[0], false);
          });
          box.appendChild(edit);
        }
      }
      draw();
    }
    pasteBox.addEventListener('input', renderPaste);
    quick.querySelector('#pasteBtn').addEventListener('click', function () {
      var opening = pasteWrap.style.display === 'none';
      pasteWrap.style.display = opening ? 'block' : 'none';
      if (!opening) return;
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (txt) {
          if (txt && txt.trim()) { pasteBox.value = txt; renderPaste(); } else pasteBox.focus();
        }).catch(function () { pasteBox.focus(); });
      } else pasteBox.focus();
    });
    quick.querySelector('#pasteTip').addEventListener('click', function () {
      var prompt = 'Whenever I tell you what I ate, give me the nutrition and end your answer with one line per food in exactly this format, plus a Total line if there’s more than one: Food name — 520 kcal | 42g protein | 50g carbs | 14g fat';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(prompt).then(function () { toast('copied. Paste it into Claude once (or save it in your Claude instructions) ✨'); })
          .catch(function () { toast('couldn’t copy on this browser'); });
      } else toast('couldn’t copy on this browser');
    });

    mForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var data = {
        name: f.name.value.trim(),
        calories: num(f.calories.value),
        protein: num(f.protein.value),
        carbs: num(f.carbs.value),
        fat: num(f.fat.value)
      };
      if (!data.name) return;
      if (editingMealId) {
        Store.updateMeal(editingMealId, data);
        toast('food updated ✓');
        editingMealId = null;
      } else {
        data.date = foodDate();
        Store.addMeal(data);
        toast(foodDate() === today ? pickRandom(FOOD_LOGGED_MSGS) : 'backfilled ✨ streaks updated');
      }
      clearFormDraft('food');
      render();
    });

    // ---- past-day backfill ----
    var backBtn = quick.querySelector('#foodBackToday');
    if (backBtn) backBtn.addEventListener('click', function () { foodLogDate = null; render(); });
    quick.querySelector('#pastDayBtn').addEventListener('click', function () {
      var r = quick.querySelector('#pastDayRow');
      r.style.display = r.style.display === 'none' ? 'flex' : 'none';
    });
    quick.querySelector('#pastDayInput').addEventListener('change', function (e) {
      var v = e.target.value;
      foodLogDate = (v && v !== today && v < today) ? v : null;
      render();
    });

    // ---- the log for whichever day you're on (always visible = easy undo) ----
    card.appendChild(el('<div class="quick-label">' + (backfilling ? esc(prettyDate(date)) + '’s log' : 'today’s log') + '</div>'));
    var shown = Store.mealsOn(date);
    if (!shown.length) {
      card.appendChild(el('<p class="muted small">nothing yet — tap a food above 👆</p>'));
    } else {
      var list = el('<ul class="entry-list"></ul>');
      shown.forEach(function (m) {
        var li = el('<li><span class="entry-main">' + esc(m.name) + ' · ' + num(m.calories) + ' kcal · ' + num(m.protein) + 'g P</span>' +
          '<button class="icon-btn" title="edit">✏️</button>' +
          '<button class="icon-btn" title="delete">✕</button></li>');
        li.querySelector('[title=edit]').addEventListener('click', function () {
          editingMealId = m.id;
          openForm(m, true);
        });
        li.querySelector('[title=delete]').addEventListener('click', function () {
          Store.deleteMeal(m.id); toast('food removed'); render();
        });
        list.appendChild(li);
      });
      card.appendChild(list);
    }

    var links = el('<div class="card-links"></div>');
    links.innerHTML =
      '<button class="link-btn" id="openMacroHistory">📊 see your macros over time</button>' +
      '<button class="link-btn" id="openFoodDatabase">🍽️ your food list</button>';
    links.querySelector('#openMacroHistory').addEventListener('click', function () { setView('macroHistory'); });
    links.querySelector('#openFoodDatabase').addEventListener('click', function () { setView('foodDatabase'); });
    card.appendChild(links);

    wireDraft('food', formWrap, ['name', 'calories', 'protein', 'carbs', 'fat'],
      function () { return editingMealId; }, function (v) { editingMealId = v; });
    if (editingMealId) formTitle.textContent = 'edit food';

    return card;
  }

  function wireWorkoutForm(card, onDone) {
    card.querySelector('#wForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var data = {
        name: f.name.value.trim(),
        type: f.type.value,
        durationMin: num(f.durationMin.value),
        intensity: f.intensity.value,
        notes: f.notes.value.trim(),
        date: f.date.value || Store.todayISO()
      };
      if (editingWorkoutId) {
        Store.updateWorkout(editingWorkoutId, data);
        toast('workout updated ✓');
        editingWorkoutId = null;
      } else {
        Store.addWorkout(data);
        toast(data.date === Store.todayISO() ? pickRandom(WORKOUT_LOGGED_MSGS) : 'backfilled ✨ streaks updated');
      }
      onDone();
    });
  }

  // ---- fit check: 3 strength + 2 cardio a week, any order, 2 rest days ----
  function fitCard() {
    var today = Store.todayISO();
    var slots = Plans.fillWeekSlots(Store.workoutsThisWeek());
    var core = slots.filter(function (s) { return !s.optional; });
    var doneCount = core.filter(function (s) { return s.workout; }).length;
    var restTaken = Store.restDaysTakenThisWeek();
    var restToday = Store.isRestDay(today);

    var card = el('<div class="card"></div>');
    card.appendChild(el('<div class="card-head"><h3>fit check 💪</h3>' +
      '<button class="btn small" id="toggleWorkoutForm">+ log</button></div>'));
    card.appendChild(el('<p class="vibe-note">' + doneCount + ' of ' + core.length +
      ' this week · 3 strength + 2 cardio, any order 🎲</p>'));
    card.appendChild(el('<div class="bar" style="margin:8px 0 12px"><div class="bar-fill" style="width:' +
      Math.round((doneCount / core.length) * 100) + '%"></div></div>'));

    var list = el('<ul class="mini-list lineup-list"></ul>');
    slots.forEach(function (slot) {
      var li;
      if (slot.workout) {
        li = el('<li class="lineup-row done"><span class="lineup-check">✓</span>' +
          '<div class="lineup-mid"><div class="lineup-label">' + slot.emoji + ' ' + esc(slot.label) + '</div>' +
          '<div class="muted small">done — ' + esc(slot.workout.name || slot.workout.type) + '</div></div></li>');
      } else {
        li = el('<li class="lineup-row"><span class="lineup-check">○</span>' +
          '<div class="lineup-mid"><div class="lineup-label">' + slot.emoji + ' ' + esc(slot.label) + '</div>' +
          '<div class="muted small">' + esc(slot.detail) + '</div></div>' +
          '<button class="lineup-add" data-preset="' + esc(slot.preset) + '" title="log: ' + esc(slot.label) + '">+</button></li>');
      }
      list.appendChild(li);
    });

    var restDone = restTaken >= Plans.REST_DAYS;
    var restLi = el('<li class="lineup-row' + (restDone ? ' done' : '') + '">' +
      '<button class="lineup-check rest-check" title="toggle today as a rest day">' + (restDone ? '✓' : '○') + '</button>' +
      '<div class="lineup-mid"><div class="lineup-label">😴 rest days <span class="muted small"> — ' +
      restTaken + '/' + Plans.REST_DAYS + ' this week' + (restToday ? ' · today counts' : '') + '</span></div>' +
      '<div class="muted small">tap the circle to count today. rest is part of the plan, not a lapse.</div></div></li>');
    restLi.querySelector('.rest-check').addEventListener('click', function () {
      Store.toggleRestDay(today);
      render();
    });
    list.appendChild(restLi);
    card.appendChild(list);

    // ---- why this mix (the research, short) ----
    var why = el('<details class="fold" style="margin-top:14px"></details>');
    why.innerHTML = '<summary>why this mix? 🔬</summary><div class="fold-body"><ul class="tips">' +
      '<li><strong>3 strength + 2 cardio.</strong> ACSM’s baseline is 2–3 strength days a week (about 48 hours before training the same muscles again) plus regular cardio. Your walks count toward the weekly activity total too.</li>' +
      '<li><strong>Only 2 cardio days.</strong> Research on combining lifting and cardio finds 3+ endurance sessions a week can blunt strength gains, while 2 mostly doesn’t. So: one easy zone-2 day, one interval day.</li>' +
      '<li><strong>Space it out.</strong> Keep a day between strength sessions, skip intervals the day before lower body, and if you do two things in one day, lift first.</li>' +
      '<li><strong>A week that works:</strong> mon lower · tue zone-2 · wed rest · thu upper + core · fri intervals · sat full-body · sun rest. Shuffle freely.</li>' +
      '<li><strong>Missed one?</strong> Skip it. No make-ups, no doubling up. Showing up most weeks beats catching up.</li>' +
      '</ul><p class="muted small" style="margin-top:10px">based on ACSM position stands, NSCA’s review of concurrent training.</p></div>';
    card.appendChild(why);

    card.appendChild(el('<button class="link-btn" id="openExercises" style="margin-top:12px">📈 track your exercise numbers</button>'));
    card.querySelector('#openExercises').addEventListener('click', function () { setView('exercises'); });

    var weekWorkouts = Store.workoutsThisWeek().slice().sort(function (a, b) { return b.date.localeCompare(a.date); });
    if (weekWorkouts.length) {
      var logFold = el('<details class="fold" style="margin-top:14px"></details>');
      logFold.innerHTML = '<summary>this week’s fit log 📋</summary><div class="fold-body"><ul class="entry-list" id="workoutLogList" style="margin-top:12px"></ul></div>';
      var logList = logFold.querySelector('#workoutLogList');
      weekWorkouts.forEach(function (w) {
        var shortDate = new Date(w.date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        var li = el('<li>' +
          '<span class="entry-main">' + esc(shortDate) + ' · ' + esc(w.name || w.type) + ' · ' + num(w.durationMin) + ' min · ' + esc(w.intensity) + '</span>' +
          '<button class="icon-btn" title="edit">✏️</button>' +
          '<button class="icon-btn" title="delete">✕</button></li>');
        li.querySelector('[title=edit]').addEventListener('click', function () { editWorkout(w); });
        li.querySelector('[title=delete]').addEventListener('click', function () {
          Store.deleteWorkout(w.id); toast('workout removed'); render();
        });
        logList.appendChild(li);
      });
      card.appendChild(logFold);
    }

    var wFormWrap = el('<div id="workoutFormWrap" style="display:none;margin-top:14px"></div>');
    wFormWrap.innerHTML = workoutFormHTML();
    card.appendChild(wFormWrap);

    function openWorkoutForm(presetType) {
      if (presetType) {
        var sel = wFormWrap.querySelector('select[name=type]');
        if (sel) sel.value = presetType;
      }
      wFormWrap.style.display = 'block';
      wFormWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    card.querySelectorAll('.lineup-add').forEach(function (b) {
      b.addEventListener('click', function () { openWorkoutForm(b.dataset.preset); });
    });

    function editWorkout(w) {
      editingWorkoutId = w.id;
      var f = wFormWrap.querySelector('#wForm');
      f.date.value = w.date || Store.todayISO();
      f.name.value = w.name || '';
      f.type.value = w.type;
      f.durationMin.value = w.durationMin;
      f.intensity.value = w.intensity;
      f.notes.value = w.notes || '';
      wFormWrap.querySelector('button[type=submit]').textContent = 'save changes';
      wFormWrap.style.display = 'block';
      wFormWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    card.querySelector('#toggleWorkoutForm').addEventListener('click', function () {
      var showing = wFormWrap.style.display !== 'none';
      if (showing) {
        editingWorkoutId = null;
        wFormWrap.querySelector('button[type=submit]').textContent = 'log workout';
        clearFormDraft('workout');
      }
      wFormWrap.style.display = showing ? 'none' : 'block';
      if (!showing) wFormWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    wireDraft('workout', wFormWrap, ['date', 'name', 'type', 'durationMin', 'intensity', 'notes'],
      function () { return editingWorkoutId; }, function (v) { editingWorkoutId = v; });
    wireWorkoutForm(wFormWrap, function () { clearFormDraft('workout'); render(); });

    if (pendingWorkoutPreset) {
      var presetType = pendingWorkoutPreset;
      pendingWorkoutPreset = null;
      var sel = wFormWrap.querySelector('select[name=type]');
      if (sel) sel.value = presetType;
      wFormWrap.style.display = 'block';
      setTimeout(function () { wFormWrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60);
    }

    return card;
  }

  // ---- today: the few things worth doing right now ------------------------
  var pendingWorkoutPreset = null;
  function todayCard(t) {
    var today = Store.todayISO();
    var rows = [];
    function row(ico, textHTML, btnLabel, onClick, onRow) {
      var r = el('<div class="today-row"><span class="today-ico">' + ico + '</span><div class="today-txt">' + textHTML + '</div></div>');
      if (btnLabel) {
        var b = el('<button type="button" class="chip">' + btnLabel + '</button>');
        b.addEventListener('click', function (e) { e.stopPropagation(); onClick(); });
        r.appendChild(b);
      }
      if (onRow) { r.classList.add('tappable'); r.addEventListener('click', onRow); }
      rows.push(r);
      return r;
    }

    // meds
    var due = Store.dosesDue(today);
    if (due.length) {
      var pending = due.filter(function (d) { return !d.taken; });
      if (!pending.length) {
        row('💊', 'meds: all taken ✓', null, null, function () { goWellness('meds'); });
      } else {
        pending.slice(0, 4).forEach(function (d) {
          row('💊', slotInfo(d.slot).emoji + ' ' + esc(d.med.name) + (d.med.dose ? ' <span class="muted">· ' + esc(d.med.dose) + '</span>' : ''),
            'taken ✓', function () { Store.toggleDose(d.med.id, d.slot, today); render(); });
        });
        if (pending.length > 4) row('💊', '+' + (pending.length - 4) + ' more', null, null, function () { goWellness('meds'); });
      }
    }

    // cycle
    var info = Cycle.analyze(Store.cyclesSummary(), today, Store.isPeriodDay(today));
    if (info) {
      var txt = (Store.isPeriodDay(today) ? 'period day ' : 'cycle day ') + info.dayNum + ' · ' + esc(info.phaseLabel);
      if (info.status === 'upcoming') txt += ' · next period in ~' + info.daysTo + ' days';
      else if (info.status === 'due') txt += ' · period due about now';
      row('🌙', txt, null, null, function () { goWellness('period'); });
    }

    // workout
    var todaysWorkouts = Store.workoutsOn(today);
    var slots = Plans.fillWeekSlots(Store.workoutsThisWeek());
    if (todaysWorkouts.length) {
      row('💪', 'moved today: ' + esc(todaysWorkouts[0].name || todaysWorkouts[0].type) + ' ✓');
    } else if (Store.isRestDay(today)) {
      row('😴', 'rest day. Enjoy it, it’s part of the plan.');
    } else {
      var next = Plans.suggestNext(slots, Store.workoutsOn(Cycle.addDays(today, -1)));
      if (!next) row('🎉', 'this week’s lineup is done. Anything else is a bonus.');
      else row('💪', 'next up: ' + next.emoji + ' ' + esc(next.label), 'log it', function () {
        pendingWorkoutPreset = next.preset;
        setView('fitness');
      });
    }

    // protein ideas from your own list
    if (t) {
      var meals = Store.mealsOn(today);
      var proteinLeft = t.protein - sum(meals, function (m) { return num(m.protein); });
      if (proteinLeft >= 15) {
        var ideas = frequentFoods(20).filter(function (f) { return num(f.protein) >= 8 && num(f.calories) > 0; })
          .sort(function (a, b) { return (num(b.protein) / num(b.calories)) - (num(a.protein) / num(a.calories)); }).slice(0, 3);
        var r = row('🍽️', meals.length ? '<strong>' + Math.round(proteinLeft) + 'g</strong> protein to go' : 'nothing logged yet');
        if (ideas.length) {
          var chips = el('<div class="recent-chips" style="margin:8px 0 0"></div>');
          ideas.forEach(function (f) {
            var c = el('<button type="button" class="chip">' + esc(f.name) + ' <span class="chip-cal">+' + num(f.protein) + 'g</span></button>');
            c.addEventListener('click', function (e) { e.stopPropagation(); logFoodEntry(f); render(); });
            chips.appendChild(c);
          });
          r.querySelector('.today-txt').appendChild(chips);
        }
      } else if (meals.length) {
        row('🍽️', 'protein: on track ✓');
      }
    }

    // tasks: overdue / due today get listed with a one-tap done; the rest is a count
    var dueTasks = openTasksSorted().filter(function (t) { return t.due && daysFromToday(t.due) <= 0; });
    dueTasks.slice(0, 3).forEach(function (tk) {
      var inf = dueInfo(tk.due);
      row('✅', esc(tk.title) + ' <span class="due-pill ' + inf.cls + '">' + inf.label + '</span>', 'done ✓', function () { Store.toggleTask(tk.id); render(); });
    });
    if (dueTasks.length > 3) row('✅', '+' + (dueTasks.length - 3) + ' more due', null, null, function () { setView('lists'); });
    var soonTasks = openTasksSorted().filter(function (t) { return t.due && daysFromToday(t.due) > 0 && daysFromToday(t.due) <= 3; });
    if (soonTasks.length) row('🗓️', plural(soonTasks.length, 'task') + ' coming up in the next few days', null, null, function () { setView('lists'); });

    // shopping
    var openItems = Store.state.shoppingList.filter(function (i) { return !i.done; }).length;
    if (openItems) {
      row('🛒', plural(openItems, 'thing') + ' on your shopping list', null, null, function () { setView('lists'); });
    }

    if (!rows.length) return null;
    var card = el('<div class="card today-card"><h3>today ✨</h3></div>');
    rows.forEach(function (r) { card.appendChild(r); });
    return card;
  }

  views.today = function () {
    var t = Formulas.targets(Store.state.profile);
    var firstName = (Store.state.profile.name || '').trim().split(/\s+/)[0];
    var wrap = el('<section class="stack"></section>');
    wrap.appendChild(el(
      '<div class="hello"><h1>' + (firstName ? 'hey ' + esc(firstName) : 'hey bestie') +
      ' 💅</h1><p class="muted">' + prettyDate(Store.todayISO()) + ' · let’s get it ✨</p></div>'
    ));
    var todayEl = todayCard(t);
    if (todayEl) wrap.appendChild(todayEl);
    else wrap.appendChild(el('<div class="card"><h3>today ✨</h3><p class="muted">nothing queued up. Log something on the fitness tab or add a med on wellness.</p></div>'));
    wrap.appendChild(streakCard());
    return wrap;
  };

  views.fitness = function () {
    editingWorkoutId = null;
    editingMealId = null;
    var wrap = el('<section class="stack"></section>');
    var t = Formulas.targets(Store.state.profile);
    wrap.appendChild(el('<div class="hello"><h1>fitness 💪</h1><p class="muted">fuel + movement</p></div>'));

    if (!t) {
      wrap.appendChild(el(
        '<div class="card empty"><h3>set up your profile to begin</h3>' +
        '<p class="muted">add your stats and goal in settings ⚙️ to get your daily targets.</p>' +
        '<button class="btn primary" data-go="profile">go to settings →</button></div>'
      ));
      wrap.querySelector('[data-go]').addEventListener('click', function () { setView('profile'); });
      return wrap;
    }

    wrap.appendChild(fuelCard(t));
    wrap.appendChild(fitCard());
    return wrap;
  };

  function metricCard(label, val, target, unit) {
    var pct = target > 0 ? Math.round((val / target) * 100) : 0;
    var barPct = Math.min(100, pct);
    var over = val > target * 1.05;
    var c = el('<div class="metric"></div>');
    c.innerHTML =
      '<div class="metric-top"><span class="metric-label">' + label + '</span>' +
      '<span class="metric-pct' + (over ? ' over' : '') + '">' + pct + '%</span></div>' +
      '<div class="metric-val">' + Math.round(val) + ' <span class="muted">/ ' + target + ' ' + unit + '</span></div>' +
      '<div class="bar"><div class="bar-fill' + (over ? ' over' : '') + '" style="width:' + barPct + '%"></div></div>';
    return c;
  }

  // macro-over-time bar chart (calories/protein/carbs/fat, pick one) —
  // the data label is the raw grams/kcal, but bar height is % of goal (so
  // a target change later doesn't make old bars misleading), with a dashed
  // tick per bar marking the 100% goal line. Lives on its own page — see
  // views.macroHistory.
  var MACRO_METRICS = [
    { key: 'calories', label: 'calories', unit: 'kcal', hit: function (d) { return d.calHit; } },
    { key: 'protein', label: 'protein', unit: 'g', hit: function (d) { return d.proteinHit; } },
    { key: 'carbs', label: 'carbs', unit: 'g', hit: function (d) { return d.carbsHit; } },
    { key: 'fat', label: 'fat', unit: 'g', hit: function (d) { return d.fatHit; } }
  ];

  function macroChartEl(days, metric, target) {
    var barAreaHeight = 120;
    var pcts = days.map(function (d) { return d[metric.key + 'Pct'] || 0; });
    var maxPct = Math.max(140, Math.max.apply(null, pcts) + 15);
    var goalBottom = Math.round((100 / maxPct) * barAreaHeight);

    // three separate rows (labels / plot / dates) instead of one goal-tick
    // per bar — a per-bar tick gets fully hidden behind any bar taller than
    // the goal, and reads as broken dashes rather than one line. A single
    // line spanning the whole plot, stacked above the bars, stays visible
    // the whole way across no matter how tall a bar gets.
    var labels = '', tracks = '', dates = '';
    days.forEach(function (d) {
      var pct = d[metric.key + 'Pct'] || 0;
      var val = d[metric.key];
      var h = Math.max(3, Math.round((pct / maxPct) * barAreaHeight));
      var dt = new Date(d.date + 'T00:00:00');
      var dateLabel = (dt.getMonth() + 1) + '/' + dt.getDate();
      var cls = metric.hit(d) ? 'hit' : 'miss';
      var barLabel = Math.round(val) + (metric.unit === 'kcal' ? '' : metric.unit);
      labels += '<div class="macro-col-cell macro-bar-label">' + barLabel + '</div>';
      tracks += '<div class="macro-col-cell macro-bar-track"><div class="macro-bar ' + cls +
        '" style="height:' + h + 'px" title="' + pct + '% of goal"></div></div>';
      dates += '<div class="macro-col-cell macro-date">' + dateLabel + '</div>';
    });

    var host = el('<div></div>');
    host.innerHTML = '<div class="macro-chart-wrap"><div class="macro-chart">' +
      '<div class="macro-row">' + labels + '</div>' +
      '<div class="macro-plot" style="height:' + barAreaHeight + 'px">' +
        '<div class="macro-goal-line" style="bottom:' + goalBottom + 'px"></div>' +
        '<div class="macro-row" style="height:100%">' + tracks + '</div>' +
      '</div>' +
      '<div class="macro-row">' + dates + '</div>' +
      '</div></div>' +
      '<p class="muted small" style="margin-top:10px">dashed line = your ' + metric.label + ' goal (' +
      target + (metric.unit === 'kcal' ? ' kcal' : metric.unit) + ') · last ' +
      days.length + ' logged day' + (days.length === 1 ? '' : 's') + '</p>';
    return host;
  }

  // consecutive days (ending today) where `days[iso]` is true
  function consecutiveStreak(days) {
    var streak = 0;
    var todayISO = Store.todayISO();
    var d = new Date(todayISO + 'T00:00:00');
    // today not done yet isn't a broken streak — it's just not over yet.
    // Start counting from yesterday so an in-progress streak doesn't drop
    // to 0 first thing in the morning before you've had a chance to log.
    if (!days[todayISO]) d.setDate(d.getDate() - 1);
    while (true) {
      var iso = d.toISOString().slice(0, 10);
      if (days[iso]) { streak++; d.setDate(d.getDate() - 1); }
      else break;
    }
    return streak;
  }

  function fuelFitStreaks() {
    var workoutDays = {};
    Store.state.workouts.forEach(function (w) { workoutDays[w.date] = true; });
    // a marked rest day is part of the plan, not a lapse — it keeps the fit
    // streak alive instead of breaking it.
    Store.state.restDays.forEach(function (d) { workoutDays[d] = true; });
    var foodDays = {};
    var t = Formulas.targets(Store.state.profile);
    if (t) {
      var calByDay = {};
      Store.state.meals.forEach(function (m) { calByDay[m.date] = (calByDay[m.date] || 0) + (Number(m.calories) || 0); });
      Object.keys(calByDay).forEach(function (date) {
        var cal = calByDay[date];
        if (cal >= t.calories * 0.9 && cal <= t.calories * 1.1) foodDays[date] = true;
      });
    }
    return { fit: consecutiveStreak(workoutDays), fuel: consecutiveStreak(foodDays) };
  }

  // per-day stats for the last n days, ending yesterday (today's still in
  // progress, so it's excluded from pattern-detection).
  function recentDayStats(n) {
    var t = Formulas.targets(Store.state.profile);
    var mealsByDay = {}, workoutsByDay = {};
    Store.state.meals.forEach(function (m) { (mealsByDay[m.date] = mealsByDay[m.date] || []).push(m); });
    Store.state.workouts.forEach(function (w) { (workoutsByDay[w.date] = workoutsByDay[w.date] || []).push(w); });
    var out = [];
    var d = new Date(Store.todayISO() + 'T00:00:00');
    d.setDate(d.getDate() - 1);
    for (var i = 0; i < n; i++) {
      var iso = d.toISOString().slice(0, 10);
      var dayMeals = mealsByDay[iso] || [];
      var hasFood = dayMeals.length > 0;
      var cal = sum(dayMeals, function (m) { return num(m.calories); });
      var protein = sum(dayMeals, function (m) { return num(m.protein); });
      var carbs = sum(dayMeals, function (m) { return num(m.carbs); });
      var fat = sum(dayMeals, function (m) { return num(m.fat); });
      out.push({
        date: iso,
        hasFood: hasFood,
        calories: cal,
        caloriesPct: (t && hasFood) ? Math.round((cal / t.calories) * 100) : null,
        calHit: !!(t && hasFood && cal >= t.calories * 0.9 && cal <= t.calories * 1.1),
        protein: protein,
        proteinPct: (t && hasFood) ? Math.round((protein / t.protein) * 100) : null,
        proteinHit: !!(t && hasFood && protein >= t.protein * 0.9),
        carbs: carbs,
        carbsPct: (t && hasFood) ? Math.round((carbs / t.carbs) * 100) : null,
        carbsHit: !!(t && hasFood && carbs >= t.carbs * 0.8 && carbs <= t.carbs * 1.2),
        fat: fat,
        fatPct: (t && hasFood) ? Math.round((fat / t.fat) * 100) : null,
        fatHit: !!(t && hasFood && fat >= t.fat * 0.75 && fat <= t.fat * 1.25),
        hasWorkout: !!(workoutsByDay[iso] && workoutsByDay[iso].length)
      });
      d.setDate(d.getDate() - 1);
    }
    return out;
  }

  function streakCard() {
    var streaks = fuelFitStreaks();

    function block(streak, label) {
      return '<div class="streak-block">' +
        '<div class="streak-num' + (streak > 0 ? ' lit' : '') + '">' + streak + '</div>' +
        '<div class="muted small">' + label + (streak === 1 ? '' : 's') + '</div></div>';
    }

    var c = el('<div class="card"></div>');
    c.innerHTML = '<h3>streak check 🔥</h3><div class="streak-split">' +
      block(streaks.fuel, 'fuel day') +
      block(streaks.fit, 'fit day') +
      (Store.state.meds.length ? block(Store.medStreak(), 'med day') : '') +
      '</div>';
    return c;
  }

  // ==== EXERCISE TRACKER (per-exercise progress log, reached via a link on
  // the Home lineup card — not a tab. One flat list, since real exercises
  // span multiple lineup categories. Purely a reference log, no points.) ====
  views.exercises = function () {
    var wrap = el('<section class="stack"></section>');

    wrap.appendChild(el('<button class="link-btn back-link" id="exBack">← back to fitness</button>'));
    wrap.appendChild(el('<div class="hello"><h1>exercise tracker 🏋️</h1>' +
      '<p class="muted">your numbers, so you don’t need a notes app ✍️</p></div>'));
    wrap.querySelector('#exBack').addEventListener('click', function () { setView('fitness'); });

    var exercises = Store.state.exercises;
    var listCard = el('<div class="card"></div>');
    if (!exercises.length) {
      listCard.appendChild(el('<p class="muted">nothing tracked yet — add an exercise below 👇</p>'));
    } else {
      var ul = el('<ul class="exercise-list"></ul>');
      exercises.forEach(function (ex) {
        var entries = ex.entries.slice().reverse(); // newest first
        var latest = entries[0];
        var li = el('<li class="exercise-item"></li>');
        li.innerHTML =
          '<div class="exercise-head"><div class="exercise-name">' + esc(ex.name) + '</div>' +
          '<button class="icon-btn del" title="delete exercise">✕</button></div>' +
          (latest
            ? '<div class="exercise-latest">last: <strong>' + esc(latest.text) + '</strong> · ' + prettyDate(latest.date) + '</div>'
            : '<div class="muted small">nothing logged yet</div>') +
          '<form class="exercise-log-form">' +
            '<input type="text" placeholder="e.g. 25 lbs × 10" autocomplete="off" required>' +
            '<button class="btn small primary" type="submit">log</button>' +
          '</form>' +
          (entries.length > 1
            ? '<details class="fold exercise-history" style="margin-top:10px"><summary>history (' + entries.length + ')</summary>' +
              '<div class="fold-body"><ul class="entry-list" style="margin-top:10px"></ul></div></details>'
            : '');
        li.querySelector('.del').addEventListener('click', function () {
          if (confirm('Remove “' + ex.name + '” and its history?')) { Store.deleteExercise(ex.id); render(); }
        });
        li.querySelector('.exercise-log-form').addEventListener('submit', function (e) {
          e.preventDefault();
          var input = e.target.querySelector('input');
          var text = input.value.trim();
          if (!text) return;
          Store.logExerciseEntry(ex.id, text);
          toast(pickRandom(NUM_LOGGED_MSGS));
          render();
        });
        var histUl = li.querySelector('.exercise-history .entry-list');
        if (histUl) {
          entries.slice(1).forEach(function (entry) {
            var hli = el('<li><span class="entry-main">' + esc(entry.text) + '</span>' +
              '<span class="muted small">' + prettyDate(entry.date) + '</span>' +
              '<button class="icon-btn del" title="delete entry">✕</button></li>');
            hli.querySelector('.del').addEventListener('click', function () {
              Store.deleteExerciseEntry(ex.id, entry.id); render();
            });
            histUl.appendChild(hli);
          });
        }
        ul.appendChild(li);
      });
      listCard.appendChild(ul);
    }
    wrap.appendChild(listCard);

    var addCard = el('<div class="card"></div>');
    addCard.innerHTML =
      '<h3>add an exercise</h3>' +
      '<form id="exAddForm" class="form-grid">' +
        '<label class="wide">name<input name="name" placeholder="e.g. bicep curl" autocomplete="off" required></label>' +
        '<button class="btn primary wide" type="submit">add it</button>' +
      '</form>';
    addCard.querySelector('#exAddForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = e.target.name.value.trim();
      if (!name) return;
      Store.addExercise(name);
      toast('added ✨');
      render();
    });
    wrap.appendChild(addCard);

    return wrap;
  };

  // ==== MACRO HISTORY (reached via a link on the fuel check card, not a
  // tab — same pattern as the exercise tracker) ==========================
  views.macroHistory = function () {
    var wrap = el('<section class="stack"></section>');
    wrap.appendChild(el('<button class="link-btn back-link" id="macroBack">← back to fitness</button>'));
    wrap.appendChild(el('<div class="hello"><h1>macros over time 📊</h1>' +
      '<p class="muted">what you’ve actually been eating 🍽️</p></div>'));
    wrap.querySelector('#macroBack').addEventListener('click', function () { setView('fitness'); });

    var t = Formulas.targets(Store.state.profile);
    var card = el('<div class="card"></div>');
    if (!t) {
      card.appendChild(el('<p class="muted">set up your profile in settings to see targets.</p>'));
      wrap.appendChild(card);
      return wrap;
    }

    var activeKey = 'protein';
    var segEl = el('<div class="seg">' + MACRO_METRICS.map(function (m) {
      return '<button type="button" class="seg-btn' + (m.key === activeKey ? ' active' : '') + '" data-key="' + m.key + '">' + m.label + '</button>';
    }).join('') + '</div>');
    card.appendChild(segEl);
    var chartHost = el('<div style="margin-top:4px"></div>');
    card.appendChild(chartHost);
    wrap.appendChild(card);

    function renderChart() {
      chartHost.innerHTML = '';
      var metric = MACRO_METRICS.filter(function (m) { return m.key === activeKey; })[0];
      var days = recentDayStats(30).filter(function (d) { return d.hasFood; });
      if (!days.length) {
        chartHost.appendChild(el('<p class="muted" style="margin-top:14px">log some food to start seeing trends here 🍽️</p>'));
        return;
      }
      days = days.slice().reverse(); // oldest first, left to right
      chartHost.appendChild(macroChartEl(days, metric, t[metric.key]));
    }

    segEl.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        segEl.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        activeKey = btn.dataset.key;
        renderChart();
      });
    });

    renderChart();
    return wrap;
  };

  // ==== LISTS (shopping list + notes) ====================================

  function shoppingPanel() {
    var items = Store.state.shoppingList;
    var open = items.filter(function (i) { return !i.done; });
    var done = items.filter(function (i) { return i.done; });

    var card = el('<div class="card shop-card"></div>');
    card.innerHTML =
      '<div class="shop-head"><h3>shopping 🛒</h3>' +
      (items.length ? '<span class="shop-count">' + (open.length ? open.length + ' to get' : 'all done ✓') + '</span>' : '') + '</div>' +
      '<form id="shopForm" class="shop-add" autocomplete="off">' +
      '<input name="item" placeholder="add something…" autocomplete="off" enterkeyhint="done">' +
      '<button class="shop-add-btn" type="submit" aria-label="add">+</button></form>';
    card.querySelector('#shopForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = ev.target.item.value;
      var names = v.split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (!names.length) return;
      names.forEach(function (n) { Store.addShopItem(n); });
      render();
      var inp = viewEl.querySelector('#shopForm input');
      if (inp) inp.focus();
    });

    // usual items you've added before and that aren't on the list right now
    var onList = {};
    open.forEach(function (i) { onList[i.name.toLowerCase()] = true; });
    var usuals = Store.state.shopHistory.filter(function (n) { return !onList[n.toLowerCase()]; }).slice(0, 10);
    if (usuals.length) {
      var chips = el('<div class="shop-usuals"></div>');
      usuals.forEach(function (n) {
        var chip = el('<button type="button" class="chip">+ ' + esc(n) + '</button>');
        chip.addEventListener('click', function () { Store.addShopItem(n); render(); });
        chips.appendChild(chip);
      });
      card.appendChild(chips);
    }

    function row(i) {
      var li = el('<li class="shop-item' + (i.done ? ' done' : '') + '">' +
        '<button class="shop-check' + (i.done ? ' on' : '') + '" aria-label="toggle">' + (i.done ? '✓' : '') + '</button>' +
        '<span class="shop-name">' + esc(i.name) + '</span>' +
        '<button class="icon-btn del" title="remove">✕</button></li>');
      function toggle() { Store.toggleShopItem(i.id); render(); }
      li.querySelector('.shop-check').addEventListener('click', function (e) { e.stopPropagation(); toggle(); });
      li.querySelector('.shop-name').addEventListener('click', toggle);
      li.querySelector('.del').addEventListener('click', function (e) {
        e.stopPropagation(); Store.deleteShopItem(i.id); render();
      });
      return li;
    }

    if (!items.length) {
      card.appendChild(el('<p class="shop-empty">your list is empty. Add what you need above, and the things you add often will show up as quick chips ✨</p>'));
    } else {
      if (open.length) {
        var ul = el('<ul class="shop-list"></ul>');
        open.forEach(function (i) { ul.appendChild(row(i)); });
        card.appendChild(ul);
      } else {
        card.appendChild(el('<p class="shop-empty">everything’s in the cart 💅</p>'));
      }
      if (done.length) {
        var det = el('<details class="shop-cart"><summary>in the cart (' + done.length + ')</summary></details>');
        var dul = el('<ul class="shop-list"></ul>');
        done.forEach(function (i) { dul.appendChild(row(i)); });
        det.appendChild(dul);
        var clearBtn = el('<button class="link-btn" style="margin-top:10px">clear checked items</button>');
        clearBtn.addEventListener('click', function () { Store.clearDoneShopItems(); render(); });
        det.appendChild(clearBtn);
        card.appendChild(det);
      }
    }
    return card;
  }

  // ---- tasks: deadlines get flagged as they come due -------------------------
  function addDays(iso, n) { return Cycle.addDays(iso, n); }
  function daysFromToday(iso) {
    var a = new Date(iso + 'T00:00:00'), b = new Date(Store.todayISO() + 'T00:00:00');
    return Math.round((a - b) / 86400000);
  }
  function dueInfo(iso) {
    if (!iso) return null;
    var n = daysFromToday(iso);
    if (n < 0) return { cls: 'over', label: n === -1 ? 'overdue · yesterday' : 'overdue · ' + (-n) + ' days' };
    if (n === 0) return { cls: 'today', label: 'due today' };
    if (n === 1) return { cls: 'soon', label: 'tomorrow' };
    if (n <= 3) return { cls: 'soon', label: 'in ' + n + ' days' };
    return { cls: 'later', label: shortDate(iso) };
  }
  function openTasksSorted() {
    return Store.state.tasks.filter(function (t) { return !t.done; }).sort(function (a, b) {
      if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : (a.created || 0) - (b.created || 0);
      if (a.due) return -1;
      if (b.due) return 1;
      return (a.created || 0) - (b.created || 0);
    });
  }
  function urgentTaskCount() {
    return Store.state.tasks.filter(function (t) { return !t.done && t.due && daysFromToday(t.due) <= 0; }).length;
  }

  var openTaskId = null;
  var newTaskDue = null;
  function tasksPanel() {
    var today = Store.todayISO();
    var card = el('<div class="card tasks-card"></div>');
    var open = openTasksSorted();
    var done = Store.state.tasks.filter(function (t) { return t.done; });
    var urgent = urgentTaskCount();
    card.appendChild(el('<div class="shop-head"><h3>to do ✅</h3>' +
      (urgent ? '<span class="shop-count flag">' + urgent + ' due</span>' : (open.length ? '<span class="shop-count">' + open.length + ' open</span>' : '')) + '</div>'));

    // add form: title + optional deadline
    var form = el('<form class="shop-add" autocomplete="off"><input name="title" placeholder="add a task or reminder…" autocomplete="off" enterkeyhint="done">' +
      '<button class="shop-add-btn" type="submit" aria-label="add">+</button></form>');
    card.appendChild(form);
    var dueRow = el('<div class="due-picks"></div>');
    function pick(label, val) {
      var b = el('<button type="button" class="chip' + (newTaskDue === val ? ' on' : '') + '">' + label + '</button>');
      b.addEventListener('click', function () { newTaskDue = val; keepDraftAndRender(); });
      dueRow.appendChild(b);
    }
    var customOn = newTaskDue && [null, today, addDays(today, 1), addDays(today, 7)].indexOf(newTaskDue) === -1;
    pick('no date', null); pick('today', today); pick('tomorrow', addDays(today, 1)); pick('next week', addDays(today, 7));
    var dateWrap = el('<label class="chip date-chip' + (customOn ? ' on' : '') + '">📅 ' + (customOn ? shortDate(newTaskDue) : 'pick') +
      '<input type="date" min="' + today + '" value="' + (customOn ? newTaskDue : '') + '"></label>');
    dateWrap.querySelector('input').addEventListener('change', function (e) { newTaskDue = e.target.value || null; keepDraftAndRender(); });
    dueRow.appendChild(dateWrap);
    card.appendChild(dueRow);
    function keepDraftAndRender() {
      var draft = form.title.value;
      render();
      var inp = viewEl.querySelector('.tasks-card .shop-add input');
      if (inp) { inp.value = draft; inp.focus(); }
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = form.title.value.trim();
      if (!v) return;
      Store.addTask(v, newTaskDue);
      newTaskDue = null;
      render();
      var inp = viewEl.querySelector('.tasks-card .shop-add input');
      if (inp) inp.focus();
    });

    function taskRow(t) {
      var info = t.done ? null : dueInfo(t.due);
      if (openTaskId === t.id) {
        var edit = el('<div class="task-edit"></div>');
        edit.innerHTML =
          '<input class="note-title" autocomplete="off" value="' + esc(t.title) + '">' +
          '<label class="muted small" style="display:flex;align-items:center;gap:10px;margin:2px 0 10px">deadline <input type="date" class="task-date" value="' + (t.due || '') + '"> ' +
          '<button type="button" class="link-btn" data-act="nodate">no deadline</button></label>' +
          '<div class="note-foot"><button class="link-btn" data-act="delete">delete</button><button class="btn small" data-act="save">save</button></div>';
        var ti = edit.querySelector('.note-title'), di = edit.querySelector('.task-date');
        edit.querySelector('[data-act=nodate]').addEventListener('click', function () { di.value = ''; });
        edit.querySelector('[data-act=save]').addEventListener('click', function () {
          var title = ti.value.trim();
          if (title) Store.updateTask(t.id, { title: title, due: di.value || null });
          openTaskId = null; render();
        });
        edit.querySelector('[data-act=delete]').addEventListener('click', function () { Store.deleteTask(t.id); openTaskId = null; render(); });
        return edit;
      }
      var li = el('<li class="task-item' + (t.done ? ' done' : '') + (info ? ' ' + info.cls : '') + '">' +
        '<button class="shop-check' + (t.done ? ' on' : '') + '" aria-label="toggle">' + (t.done ? '✓' : '') + '</button>' +
        '<span class="task-main"><span class="shop-name">' + esc(t.title) + '</span>' +
        (info ? '<span class="due-pill ' + info.cls + '">' + info.label + '</span>' : '') + '</span></li>');
      li.querySelector('.shop-check').addEventListener('click', function (e) { e.stopPropagation(); Store.toggleTask(t.id); render(); });
      li.querySelector('.task-main').addEventListener('click', function () { openTaskId = t.id; render(); });
      return li;
    }

    if (!Store.state.tasks.length) {
      card.appendChild(el('<p class="shop-empty">nothing on your plate. Add reminders with a deadline and I’ll flag them as they come due, or leave the date off for whenever ✨</p>'));
    } else if (!open.length) {
      card.appendChild(el('<p class="shop-empty">all caught up 💅</p>'));
    } else {
      var dated = open.filter(function (t) { return t.due; });
      var undated = open.filter(function (t) { return !t.due; });
      if (dated.length) {
        var ul = el('<ul class="shop-list"></ul>');
        dated.forEach(function (t) { ul.appendChild(taskRow(t)); });
        card.appendChild(ul);
      }
      if (undated.length) {
        if (dated.length) card.appendChild(el('<div class="task-divider">whenever</div>'));
        var ul2 = el('<ul class="shop-list"></ul>');
        undated.forEach(function (t) { ul2.appendChild(taskRow(t)); });
        card.appendChild(ul2);
      }
    }
    if (done.length) {
      var det = el('<details class="shop-cart"><summary>done (' + done.length + ')</summary></details>');
      var dul = el('<ul class="shop-list"></ul>');
      done.slice().sort(function (a, b) { return (b.doneAt || 0) - (a.doneAt || 0); }).forEach(function (t) { dul.appendChild(taskRow(t)); });
      det.appendChild(dul);
      var clr = el('<button class="link-btn" style="margin-top:10px">clear done</button>');
      clr.addEventListener('click', function () { Store.clearDoneTasks(); render(); });
      det.appendChild(clr);
      card.appendChild(det);
    }
    return card;
  }

  views.lists = function () {
    var wrap = el('<section class="stack"></section>');
    wrap.appendChild(el('<div class="hello"><h1>lists ✅</h1><p class="muted">groceries and to-dos</p></div>'));
    wrap.appendChild(shoppingPanel());
    wrap.appendChild(tasksPanel());
    return wrap;
  };

  // ==== WELLNESS (period + meds) ==========================================
  var WELLNESS_TAB_KEY = 'era:wellnessTab';
  var wellnessTab = (function () {
    try { return localStorage.getItem(WELLNESS_TAB_KEY) === 'meds' ? 'meds' : 'period'; } catch (e) { return 'period'; }
  })();
  function goWellness(tab) {
    wellnessTab = tab;
    try { localStorage.setItem(WELLNESS_TAB_KEY, tab); } catch (e) { /* ignore */ }
    setView('wellness');
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function shortDate(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  var MED_SLOTS = [
    { key: 'morning', emoji: '☀️', label: 'morning' },
    { key: 'afternoon', emoji: '🌤️', label: 'afternoon' },
    { key: 'evening', emoji: '🌆', label: 'evening' },
    { key: 'bedtime', emoji: '🌙', label: 'bedtime' }
  ];
  var DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  function slotInfo(key) {
    return MED_SLOTS.filter(function (s) { return s.key === key; })[0] || MED_SLOTS[0];
  }

  // ---- period ---------------------------------------------------------------
  var calMonth = null; // 'YYYY-MM-01' of the month the calendar is showing

  function cycleStatusLine(info) {
    if (info.status === 'unknown') return 'log your next period to unlock an estimate';
    var range = shortDate(info.nextFrom) + ' – ' + shortDate(info.nextTo);
    if (info.status === 'upcoming') return 'next period: around ' + shortDate(info.next) + ' (in ' + plural(info.daysTo, 'day') + '). Likely window ' + range + '.';
    if (info.status === 'due') {
      if (info.daysTo > 0) return 'next period is due soon: around ' + shortDate(info.next) + ' (window ' + range + ').';
      if (info.daysTo === 0) return 'next period is expected today (window ' + range + ').';
      return 'a little past the estimate (' + plural(info.late, 'day') + '), still within your usual range of ' + range + '.';
    }
    return 'estimated start was ' + shortDate(info.next) + ' — ' + plural(info.late, 'day') + ' past your usual range. If that’s unusual for you, worth mentioning to your doctor.';
  }

  function cycleBar(info) {
    var total = info.segments.reduce(function (s, x) { return s + x.days; }, 0) || 1;
    var bar = el('<div class="cycle-bar"></div>');
    info.segments.forEach(function (seg) {
      if (!seg.days) return;
      bar.appendChild(el('<span class="cycle-seg ' + seg.key + '" style="flex:' + seg.days + '"></span>'));
    });
    var pos = Math.min(100, Math.max(0, ((info.dayNum - 0.5) / total) * 100));
    bar.appendChild(el('<span class="cycle-marker" style="left:' + pos + '%"></span>'));
    return bar;
  }

  function cycleBars(info) {
    var max = Math.max.apply(null, info.bars.concat([info.avg || 0]));
    var min = Math.min.apply(null, info.bars);
    var floor = Math.max(0, min - 8);          // zoom in: bars start near the shortest cycle
    var span = Math.max(1, max - floor);
    var H = 84;
    var host = el('<div class="cycle-bars"></div>');
    var avgBottom = Math.round(((info.avg - floor) / span) * H * 0.85) + 12;
    host.appendChild(el('<div class="cycle-avg-line" style="bottom:' + avgBottom + 'px"><span>avg ' + info.avg + '</span></div>'));
    info.bars.forEach(function (len) {
      var h = Math.round(((len - floor) / span) * H * 0.85) + 12;
      host.appendChild(el('<div class="cycle-bar-col"><div class="cycle-bar-val">' + len + '</div><div class="cycle-bar-fill" style="height:' + h + 'px"></div></div>'));
    });
    return host;
  }

  function periodCalendar(info) {
    var today = Store.todayISO();
    if (!calMonth) calMonth = today.slice(0, 8) + '01';
    var first = new Date(calMonth + 'T00:00:00');
    var daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    var logged = {};
    Store.state.periodDays.forEach(function (p) { logged[p.date] = true; });

    var card = el('<div class="card"></div>');
    card.innerHTML =
      '<div class="card-head"><h3>calendar 🗓️</h3>' +
      '<div class="cal-nav"><button class="icon-btn" id="calPrev" title="previous month">‹</button>' +
      '<span class="cal-title">' + esc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }).toLowerCase()) + '</span>' +
      '<button class="icon-btn" id="calNext" title="next month">›</button></div></div>';
    var grid = el('<div class="cal-grid"></div>');
    DAY_LETTERS.forEach(function (l) { grid.appendChild(el('<div class="cal-dow">' + l + '</div>')); });
    for (var b = 0; b < first.getDay(); b++) grid.appendChild(el('<div class="cal-blank"></div>'));
    for (var d = 1; d <= daysInMonth; d++) {
      var iso = calMonth.slice(0, 8) + String(d).padStart(2, '0');
      var cls = 'cal-day';
      if (logged[iso]) cls += ' period';
      else if (info && info.window != null && iso > today && iso >= info.nextFrom && iso <= info.nextTo) cls += ' expected';
      if (iso === today) cls += ' today';
      var future = iso > today;
      var cell = el('<button type="button" class="' + cls + '"' + (future ? ' disabled' : '') + '>' + d + '</button>');
      if (!future) {
        cell.addEventListener('click', (function (isoDate) {
          return function () { Store.togglePeriodDay(isoDate); render(); };
        })(iso));
      }
      grid.appendChild(cell);
    }
    card.appendChild(grid);
    card.appendChild(el('<p class="muted small" style="margin-top:10px">tap a day to log it or remove it. <span class="cal-key period">●</span> logged · <span class="cal-key expected">◌</span> expected window</p>'));
    card.querySelector('#calPrev').addEventListener('click', function () {
      var d0 = new Date(first); d0.setMonth(d0.getMonth() - 1);
      calMonth = Cycle.toISO(d0); render();
    });
    card.querySelector('#calNext').addEventListener('click', function () {
      var d0 = new Date(first); d0.setMonth(d0.getMonth() + 1);
      if (Cycle.toISO(d0) <= today) { calMonth = Cycle.toISO(d0); render(); }
    });
    return card;
  }

  function periodPanel(info) {
    var today = Store.todayISO();
    var yesterday = Cycle.addDays(today, -1);
    var onPeriod = Store.isPeriodDay(today);
    var ongoing = !!Store.state.periodOngoing;
    var wrap = el('<div class="stack"></div>');

    var hero = el('<div class="card"></div>');
    if (!info) {
      hero.innerHTML = '<h3>period tracker 🩸</h3>' +
        '<p class="muted">Tap when your period starts. The app fills in each day until you tell it it’s over, then builds your patterns and a next-period estimate from what you log.</p>';
    } else {
      hero.innerHTML =
        '<div class="cycle-hero"><div><div class="cycle-day">' + (onPeriod ? 'period day ' : 'day ') + info.dayNum + '</div>' +
        '<div class="muted">' + esc(info.phaseLabel) + (info.rough ? ' · rough estimate' : '') + '</div></div></div>';
      hero.appendChild(cycleBar(info));
      var legend = el('<div class="cycle-legend small muted"><span class="k period">period</span><span class="k follicular">follicular</span><span class="k ovulation">ovulation</span><span class="k luteal">luteal</span></div>');
      hero.appendChild(legend);
      hero.appendChild(el('<p style="margin:12px 0 0">' + esc(cycleStatusLine(info)) + '</p>'));
      hero.appendChild(el('<p class="muted small" style="margin:8px 0 0">' + esc(Cycle.PHASE_NOTES[info.phase]) + '</p>'));
    }

    var actions = el('<div class="cycle-actions"></div>');
    if (onPeriod && ongoing) {
      var endToday = el('<button class="btn primary">period ended today</button>');
      endToday.addEventListener('click', function () { Store.endPeriod(today); toast('logged ✨'); render(); });
      var endYest = el('<button class="btn small">ended yesterday</button>');
      endYest.addEventListener('click', function () { Store.endPeriod(yesterday); toast('logged ✨'); render(); });
      actions.appendChild(endToday); actions.appendChild(endYest);
    } else if (onPeriod) {
      var keep = el('<button class="btn">still going: keep filling days</button>');
      keep.addEventListener('click', function () { Store.startPeriod(info ? info.last.start : today); render(); });
      actions.appendChild(keep);
    } else {
      var startBtn = el('<button class="btn primary">period started today</button>');
      startBtn.addEventListener('click', function () { Store.startPeriod(today); toast('logged ✨ days fill in until you end it'); render(); });
      var startY = el('<button class="btn small">started yesterday</button>');
      startY.addEventListener('click', function () { Store.startPeriod(yesterday); toast('logged ✨'); render(); });
      actions.appendChild(startBtn); actions.appendChild(startY);
    }
    hero.appendChild(actions);
    if (info && info.last.end >= Cycle.addDays(today, -21)) {
      var fixWrap = el('<div style="margin-top:10px"><button type="button" class="link-btn">ended on a different day?</button>' +
        '<div class="search-row" style="display:none;margin-top:8px"><input type="date" min="' + info.last.start + '" max="' + today + '" value="' + info.last.end + '"></div></div>');
      var fixRow = fixWrap.querySelector('.search-row');
      fixWrap.querySelector('.link-btn').addEventListener('click', function () {
        fixRow.style.display = fixRow.style.display === 'none' ? 'flex' : 'none';
      });
      fixRow.querySelector('input').addEventListener('change', function (e) {
        if (!e.target.value) return;
        Store.setPeriodEnd(e.target.value);
        toast('updated ✓');
        render();
      });
      hero.appendChild(fixWrap);
    }
    wrap.appendChild(hero);

    // ---- patterns ----
    var pat = el('<div class="card"></div>');
    pat.appendChild(el('<h3>your patterns 📈</h3>'));
    if (!info || !info.n) {
      var count = info ? info.periods.length : 0;
      pat.appendChild(el('<p class="muted">' + (count ? count + ' period logged. ' : '') +
        'Patterns appear once you’ve logged two periods, since a cycle is measured from one start to the next.</p>'));
    } else {
      var tiles = el('<div class="target-row"></div>');
      function tile(big, small) { return '<div class="stat"><div class="stat-big">' + big + '</div><div class="stat-small muted">' + small + '</div></div>'; }
      tiles.innerHTML = tile(info.avg + 'd', 'avg cycle') + tile(info.n > 1 ? info.min + '–' + info.max : info.avg + 'd', info.n > 1 ? 'range' : 'so far') +
        tile(info.periodLen + 'd', 'avg period') + tile(info.regularity ? info.regularity.replace('very ', '') : '—', info.regularity ? 'regularity' : 'needs 3 cycles');
      pat.appendChild(tiles);
      if (info.bars.length > 1) {
        pat.appendChild(el('<div class="recent-label" style="margin-top:16px">length of your last ' + info.bars.length + ' cycles (days)</div>'));
        pat.appendChild(cycleBars(info));
      }
      var notes = [];
      if (info.n < 3) notes.push('Based on only ' + plural(info.n, 'cycle') + ' so far, so the estimate will sharpen as you log more.');
      else notes.push('Your cycles are ' + info.regularity + ': ' + info.spread + ' days between your shortest and longest of the last ' + info.n + '.');
      if (info.trend) notes.push('Your last 3 cycles averaged ' + info.trend.recent + ' days vs ' + info.trend.before + ' before that: a little ' + (info.trend.longer ? 'longer' : 'shorter') + '.');
      pat.appendChild(el('<p class="muted small" style="margin-top:12px">' + notes.map(esc).join(' ') + '</p>'));
    }
    wrap.appendChild(pat);

    wrap.appendChild(periodCalendar(info));

    if (info) {
      var hist = el('<details class="fold"></details>');
      hist.innerHTML = '<summary>all periods 📜</summary><div class="fold-body"><ul class="mini-list" style="margin-top:10px" id="periodHistList"></ul></div>';
      var histList = hist.querySelector('#periodHistList');
      info.periods.slice(0, 12).forEach(function (p, i, arr) {
        var cycleLen = i < arr.length - 1 ? Cycle.diff(arr[i + 1].start, p.start) : null;
        var li = el('<li><span>' + prettyDate(p.start) + (p.length > 1 ? ' – ' + prettyDate(p.end) : '') + '</span>' +
          '<span class="pill">' + p.length + 'd' + (cycleLen ? ' · cycle ' + cycleLen + 'd' : '') + '</span>' +
          '<button class="icon-btn del" title="delete">✕</button></li>');
        li.querySelector('.del').addEventListener('click', function () {
          Store.deletePeriodRange(p.start, p.end);
          render();
        });
        histList.appendChild(li);
      });
      wrap.appendChild(hist);
    }
    return wrap;
  }

  // ---- meds -----------------------------------------------------------------
  function scheduleText(m) {
    var slots = m.slots.map(function (k) { return slotInfo(k).label; }).join(' + ');
    var days = m.days ? m.days.slice().sort().map(function (d) { return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][d]; }).join(' ') : 'every day';
    return slots + ' · ' + days;
  }

  function medsPanel() {
    var today = Store.todayISO();
    var meds = Store.state.meds;
    var wrap = el('<div class="stack"></div>');
    var editingId = null;
    var formSlots = ['morning'];
    var formDays = [];

    if (meds.length) {
      // ---- today ----
      var due = Store.dosesDue(today);
      var streak = Store.medStreak();
      var todayCardEl = el('<div class="card"></div>');
      todayCardEl.appendChild(el('<div class="card-head"><h3>today 💊</h3><span class="pill">' +
        (streak > 0 ? '🔥 ' : '') + plural(streak, 'day') + ' streak</span></div>'));
      if (!due.length) {
        todayCardEl.appendChild(el('<p class="muted">nothing scheduled today.</p>'));
      } else {
        var ul = el('<ul class="entry-list"></ul>');
        MED_SLOTS.forEach(function (slot) {
          due.filter(function (d) { return d.slot === slot.key; }).forEach(function (d) {
            var li = el('<li class="shop-item' + (d.taken ? ' done' : '') + '">' +
              '<button class="checkin-btn' + (d.taken ? ' done-today' : ' primary') + '" title="toggle">✓</button>' +
              '<span class="entry-main">' + slot.emoji + ' ' + esc(d.med.name) + (d.med.dose ? ' <span class="muted">· ' + esc(d.med.dose) + '</span>' : '') + '</span></li>');
            function toggle() {
              var nowTaken = Store.toggleDose(d.med.id, d.slot, today);
              if (nowTaken) {
                var stillDue = Store.dosesDue(today).some(function (x) { return !x.taken; });
                toast(stillDue ? 'logged ✓' : 'all meds done for today 💅');
              }
              render();
            }
            li.querySelector('.checkin-btn').addEventListener('click', toggle);
            li.querySelector('.entry-main').addEventListener('click', toggle);
            ul.appendChild(li);
          });
        });
        todayCardEl.appendChild(ul);
        var left = due.filter(function (d) { return !d.taken; }).length;
        todayCardEl.appendChild(el('<p class="vibe-note" style="margin-top:12px">' +
          (left ? left + ' to go today' : 'all done for today ✓') + '</p>'));
      }
      wrap.appendChild(todayCardEl);

      // ---- last 7 days ----
      var weekCard = el('<div class="card"></div>');
      weekCard.appendChild(el('<h3>last 7 days</h3>'));
      var days7 = [];
      for (var i = 6; i >= 0; i--) days7.push(Cycle.addDays(today, -i));
      var head = el('<div class="med-week-row med-week-head"><span></span>' + days7.map(function (d) {
        return '<span>' + DAY_LETTERS[new Date(d + 'T00:00:00').getDay()] + '</span>';
      }).join('') + '</div>');
      weekCard.appendChild(head);
      meds.forEach(function (m) {
        var row = el('<div class="med-week-row"><span class="med-week-name">' + esc(m.name) + '</span></div>');
        days7.forEach(function (d) {
          var doses = Store.dosesDue(d, m.id);
          var takenN = doses.filter(function (x) { return x.taken; }).length;
          var sym, cls;
          if (!doses.length) { sym = '–'; cls = 'none'; }
          else if (takenN === doses.length) { sym = '✓'; cls = 'full'; }
          else if (takenN > 0) { sym = '◐'; cls = 'part'; }
          else { sym = d === today ? '·' : '○'; cls = d === today ? 'pending' : 'miss'; }
          var cell = el('<button type="button" class="med-cell ' + cls + '">' + sym + '</button>');
          if (doses.length) {
            cell.addEventListener('click', function () {
              var allTaken = takenN === doses.length;
              doses.forEach(function (x) {
                if (allTaken || !x.taken) Store.toggleDose(m.id, x.slot, d);
              });
              render();
            });
          } else { cell.disabled = true; }
          row.appendChild(cell);
        });
        weekCard.appendChild(row);
      });
      var adh = Store.medAdherence(30);
      weekCard.appendChild(el('<p class="muted small" style="margin-top:12px">tap a day to mark all of that day’s doses taken (or undo it).' +
        (adh.pct != null ? ' Last 30 days: ' + adh.taken + ' of ' + adh.due + ' doses taken (' + adh.pct + '%).' : '') + '</p>'));
      wrap.appendChild(weekCard);

      // ---- your meds ----
      var listCard = el('<div class="card"></div>');
      listCard.appendChild(el('<h3>your meds</h3>'));
      var mul = el('<ul class="entry-list"></ul>');
      meds.forEach(function (m) {
        var s = Store.medStreak(m.id);
        var li = el('<li><span class="entry-main">' + esc(m.name) + (m.dose ? ' · ' + esc(m.dose) : '') +
          '<div class="muted small">' + esc(scheduleText(m)) + (s > 1 ? ' · 🔥 ' + s + 'd' : '') + '</div></span>' +
          '<button class="icon-btn" title="edit">✏️</button><button class="icon-btn del" title="delete">✕</button></li>');
        li.querySelector('[title=edit]').addEventListener('click', function () { startEdit(m); });
        li.querySelector('.del').addEventListener('click', function () {
          if (confirm('Remove “' + m.name + '” and its history?')) { Store.deleteMed(m.id); render(); }
        });
        mul.appendChild(li);
      });
      listCard.appendChild(mul);
      wrap.appendChild(listCard);
    } else {
      wrap.appendChild(el('<div class="card"><h3>meds 💊</h3><p class="muted">Add what you take and when. Each day you take everything on schedule extends your meds streak, which shows up on the fitness tab next to your fuel and fit streaks.</p></div>'));
    }

    // ---- add / edit form ----
    var formCard = el('<div class="card"></div>');
    formCard.innerHTML = '<h3 id="medFormTitle">' + (meds.length ? 'add another' : 'add a med') + '</h3>' +
      '<form id="medForm" class="form-grid">' +
      '<label class="wide">name<input name="name" placeholder="e.g. vitamin D" autocomplete="off" required></label>' +
      '<label class="wide">dose (optional)<input name="dose" placeholder="e.g. 2000 IU" autocomplete="off"></label>' +
      '<label class="wide">taking it since<span class="date-wrap"><input name="start" type="date" max="' + today + '" value="' + today + '"></span></label>' +
      '<div class="wide"><div class="recent-label">when?</div><div class="recent-chips" id="slotChips" style="margin-bottom:0"></div></div>' +
      '<div class="wide"><div class="recent-label">which days? (none selected = every day)</div><div class="recent-chips" id="dayChips" style="margin-bottom:0"></div></div>' +
      '<button class="btn primary wide" type="submit" id="medSubmit">add med</button>' +
      '<button type="button" class="link-btn wide" id="medCancel" style="display:none">cancel edit</button>' +
      '</form>';
    wrap.appendChild(formCard);
    var form = formCard.querySelector('#medForm');
    var slotChips = formCard.querySelector('#slotChips');
    var dayChips = formCard.querySelector('#dayChips');

    function drawChips() {
      slotChips.innerHTML = ''; dayChips.innerHTML = '';
      MED_SLOTS.forEach(function (s) {
        var on = formSlots.indexOf(s.key) !== -1;
        var c = el('<button type="button" class="chip' + (on ? ' on' : '') + '">' + s.emoji + ' ' + s.label + '</button>');
        c.addEventListener('click', function () {
          var i = formSlots.indexOf(s.key);
          if (i !== -1) { if (formSlots.length > 1) formSlots.splice(i, 1); } else formSlots.push(s.key);
          drawChips();
        });
        slotChips.appendChild(c);
      });
      DAY_LETTERS.forEach(function (l, dIdx) {
        var on = formDays.indexOf(dIdx) !== -1;
        var c = el('<button type="button" class="chip' + (on ? ' on' : '') + '">' + ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][dIdx] + '</button>');
        c.addEventListener('click', function () {
          var i = formDays.indexOf(dIdx);
          if (i !== -1) formDays.splice(i, 1); else formDays.push(dIdx);
          drawChips();
        });
        dayChips.appendChild(c);
      });
    }
    drawChips();

    function startEdit(m) {
      editingId = m.id;
      form.name.value = m.name; form.dose.value = m.dose || ''; form.start.value = m.start || today;
      formSlots = m.slots.slice(); formDays = m.days ? m.days.slice() : [];
      drawChips();
      formCard.querySelector('#medFormTitle').textContent = 'edit med';
      formCard.querySelector('#medSubmit').textContent = 'save changes';
      formCard.querySelector('#medCancel').style.display = '';
      formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    formCard.querySelector('#medCancel').addEventListener('click', function () { render(); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = form.name.value.trim();
      if (!name) return;
      var startVal = form.start.value && form.start.value <= today ? form.start.value : today;
      var data = { name: name, dose: form.dose.value.trim(), slots: formSlots.slice(), days: formDays.slice(), start: startVal };
      if (editingId) { Store.updateMed(editingId, data); toast('updated ✓'); }
      else { Store.addMed(data); toast('added ✨'); }
      render();
    });

    return wrap;
  }

  views.wellness = function () {
    Store.syncOngoingPeriod();
    var today = Store.todayISO();
    var info = Cycle.analyze(Store.cyclesSummary(), today, Store.isPeriodDay(today));
    var wrap = el('<section class="stack"></section>');

    var parts = [];
    if (info) parts.push((Store.isPeriodDay(today) ? 'period day ' : 'cycle day ') + info.dayNum);
    var pending = Store.dosesDue(today).filter(function (d) { return !d.taken; }).length;
    if (pending) parts.push(plural(pending, 'med') + ' to go');
    wrap.appendChild(el('<div class="hello"><h1>wellness 🌿</h1><p class="muted">' +
      esc(parts.length ? parts.join(' · ') : 'period + meds, all in one place') + '</p></div>'));

    var seg = el('<div class="seg" style="margin-bottom:0">' +
      '<button type="button" class="seg-btn' + (wellnessTab === 'period' ? ' active' : '') + '" data-tab="period">🩸 period</button>' +
      '<button type="button" class="seg-btn' + (wellnessTab === 'meds' ? ' active' : '') + '" data-tab="meds">💊 meds' + (pending ? ' •' : '') + '</button></div>');
    seg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        wellnessTab = b.dataset.tab;
        try { localStorage.setItem(WELLNESS_TAB_KEY, wellnessTab); } catch (e) { /* ignore */ }
        render();
      });
    });
    wrap.appendChild(seg);
    wrap.appendChild(wellnessTab === 'meds' ? medsPanel() : periodPanel(info));
    return wrap;
  };

  // ==== FOOD DATABASE (view/edit/delete your saved foods, reached via a
  // link on the you page, not a tab — this is where "clean up the names"
  // happens, since your log itself stays untouched either way) ============
  views.foodDatabase = function () {
    var wrap = el('<section class="stack"></section>');
    wrap.appendChild(el('<button class="link-btn back-link" id="fdBack">← back to fitness</button>'));
    wrap.appendChild(el('<div class="hello"><h1>your food list 🍽️</h1>' +
      '<p class="muted">everything you’ve logged, saved for next time</p></div>'));
    wrap.querySelector('#fdBack').addEventListener('click', function () { setView('fitness'); });

    var listCard = el('<div class="card"></div>');
    var entries = Store.state.foodDatabase.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (!entries.length) {
      listCard.appendChild(el('<p class="muted">nothing saved yet — log some food and it’ll show up here.</p>'));
    } else {
      var ul = el('<ul class="entry-list"></ul>');
      entries.forEach(function (f) {
        var li = el('<li><span class="entry-main">' + esc(f.name) + ' · ' + num(f.calories) + ' kcal · ' + num(f.protein) + 'g P</span>' +
          '<button class="icon-btn" title="edit">✏️</button>' +
          '<button class="icon-btn del" title="delete">✕</button></li>');
        li.querySelector('[title=edit]').addEventListener('click', function () { editEntry(f); });
        li.querySelector('.del').addEventListener('click', function () {
          if (confirm('Remove “' + f.name + '” from your food list? (past logged meals stay untouched)')) {
            Store.deleteFoodDatabaseEntry(f.id); render();
          }
        });
        ul.appendChild(li);
      });
      listCard.appendChild(ul);
    }
    wrap.appendChild(listCard);

    var editCard = el('<div class="card" id="fdEditCard" style="display:none"></div>');
    editCard.innerHTML = '<h3>edit entry</h3>' +
      '<form id="fdForm" class="form-grid">' +
      '<label class="wide">name<input name="name" required></label>' +
      '<label>calories<input name="calories" type="number" min="0" required></label>' +
      '<label>protein (g)<input name="protein" type="number" min="0"></label>' +
      '<label>carbs (g)<input name="carbs" type="number" min="0"></label>' +
      '<label>fat (g)<input name="fat" type="number" min="0"></label>' +
      '<button class="btn primary wide" type="submit">save changes</button>' +
      '</form>';
    wrap.appendChild(editCard);

    var editingId = null;
    var fdForm = editCard.querySelector('#fdForm');
    function editEntry(f) {
      editingId = f.id;
      fdForm.name.value = f.name;
      fdForm.calories.value = num(f.calories);
      fdForm.protein.value = num(f.protein);
      fdForm.carbs.value = num(f.carbs);
      fdForm.fat.value = num(f.fat);
      editCard.style.display = '';
      editCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    fdForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!editingId) return;
      Store.updateFoodDatabaseEntry(editingId, {
        name: fdForm.name.value.trim(),
        calories: num(fdForm.calories.value),
        protein: num(fdForm.protein.value),
        carbs: num(fdForm.carbs.value),
        fat: num(fdForm.fat.value)
      });
      toast('updated ✓');
      editingId = null;
      editCard.style.display = 'none';
      render();
    });

    return wrap;
  };

  // ==== SETTINGS (profile + reset) =====================================
  views.profile = function () {
    var wrap = el('<section class="stack"></section>');
    wrap.appendChild(el('<h1>settings ⚙️</h1>'));
    var p = Store.state.profile;
    var tg = Formulas.targets(p);
    if (tg) {
      wrap.appendChild(el('<div class="card"><h3>your daily targets</h3><p class="muted small">weight loss: <strong>' +
        tg.minCalories + ' kcal</strong> · maintenance: <strong>' + tg.tdee + ' kcal</strong> · protein target: <strong>' +
        tg.protein + 'g</strong></p></div>'));
    }

    function opts(map, sel) {
      return Object.keys(map).map(function (k) {
        return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' +
          esc(map[k].label) + '</option>';
      }).join('');
    }
    function goalOpts(sel) {
      return Object.keys(Formulas.GOALS).map(function (k) {
        return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' +
          esc(Formulas.GOALS[k].label) + '</option>';
      }).join('');
    }

    var imperial = (p.units || 'imperial') === 'imperial';
    var ftin = p.heightCm ? cmToFtIn(p.heightCm) : { ft: '', inch: '' };
    var lbs = p.weightKg ? kgToLbs(p.weightKg) : '';

    var heightInputs = imperial
      ? '<label>Height (ft)<input name="heightFt" type="number" min="3" max="7" value="' + ftin.ft + '"></label>' +
        '<label>Height (in)<input name="heightIn" type="number" min="0" max="11" value="' + ftin.inch + '"></label>'
      : '<label class="wide">Height (cm)<input name="heightCm" type="number" min="120" max="230" value="' + (p.heightCm ? Math.round(p.heightCm) : '') + '"></label>';

    var weightInput = imperial
      ? '<label class="wide">Weight (lbs)<input name="weightLbs" type="number" min="66" max="550" step="0.1" value="' + lbs + '"></label>'
      : '<label class="wide">Weight (kg)<input name="weightKg" type="number" min="30" max="250" step="0.1" value="' + (p.weightKg ? Math.round(p.weightKg * 10) / 10 : '') + '"></label>';

    var card = el('<div class="card"></div>');
    card.innerHTML =
      '<form id="pForm" class="form-grid">' +
      '<label class="wide">Name<input name="name" value="' + esc(p.name) + '" placeholder="Your name"></label>' +
      '<label>Units<select name="units">' +
        '<option value="imperial"' + (imperial ? ' selected' : '') + '>Imperial (lbs, ft/in)</option>' +
        '<option value="metric"' + (!imperial ? ' selected' : '') + '>Metric (kg, cm)</option>' +
      '</select></label>' +
      '<label>Sex<select name="sex">' +
        '<option value="female"' + (p.sex === 'female' ? ' selected' : '') + '>Female</option>' +
        '<option value="male"' + (p.sex === 'male' ? ' selected' : '') + '>Male</option>' +
        '<option value="other"' + (p.sex === 'other' ? ' selected' : '') + '>Other / prefer not to say</option>' +
      '</select></label>' +
      '<label>Age<input name="age" type="number" min="13" max="100" value="' + (p.age || '') + '"></label>' +
      heightInputs +
      weightInput +
      '<label>Activity<select name="activity">' + opts(Formulas.ACTIVITY, p.activity) + '</select></label>' +
      '<label>Goal<select name="goal">' + goalOpts(p.goal) + '</select></label>' +
      '<button class="btn primary wide" type="submit">Save profile</button>' +
      '</form>';

    // switching units re-renders the form immediately (converting current values)
    card.querySelector('select[name=units]').addEventListener('change', function (e) {
      Store.setProfile({ units: e.target.value });
      render();
    });

    card.querySelector('#pForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var units = f.units.value;
      var heightCm, weightKg;
      if (units === 'imperial') {
        heightCm = (f.heightFt.value || f.heightIn.value) ? ftInToCm(f.heightFt.value, f.heightIn.value) : null;
        weightKg = f.weightLbs.value ? lbsToKg(f.weightLbs.value) : null;
      } else {
        heightCm = num(f.heightCm.value) || null;
        weightKg = num(f.weightKg.value) || null;
      }
      Store.setProfile({
        name: f.name.value.trim(),
        units: units,
        sex: f.sex.value,
        age: num(f.age.value) || null,
        heightCm: heightCm,
        weightKg: weightKg,
        activity: f.activity.value,
        goal: f.goal.value
      });
      toast('profile saved ✓');
      render();
    });
    wrap.appendChild(card);

    // help note
    wrap.appendChild(el('<p class="muted small">uses the Mifflin–St Jeor equation for BMR, adjusted for activity and goal — these are estimates, so tune them based on real results.</p>'));

    // danger zone
    var dz = el('<div class="card danger"></div>');
    dz.innerHTML = '<h3>Reset</h3><p class="muted">Erase all data and start over. This cannot be undone.</p>' +
      '<button class="btn danger" id="resetBtn">Reset everything</button>';
    dz.querySelector('#resetBtn').addEventListener('click', function () {
      if (confirm('Delete ALL your data? This cannot be undone.')) {
        Store.resetAll(); toast('All data reset'); setView('profile');
      }
    });
    wrap.appendChild(dz);
    return wrap;
  };

  // ---- global wiring --------------------------------------------------
  tabbar.addEventListener('click', function (e) {
    var b = e.target.closest('.tab');
    if (b) setView(b.dataset.view);
  });

  document.getElementById('settingsBtn').addEventListener('click', function () { setView('profile'); });

  document.getElementById('exportBtn').addEventListener('click', function () {
    var blob = new Blob([Store.exportJSON()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'era-backup-' + Store.todayISO() + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Data exported');
  });
  var importFile = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', function () { importFile.click(); });
  importFile.addEventListener('change', function () {
    var file = importFile.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try { Store.importJSON(reader.result); toast('Data imported ✓'); render(); }
      catch (e) { toast('Import failed — invalid file'); }
    };
    reader.readAsText(file);
    importFile.value = '';
  });

  // ---- boot --------------------------------------------------------------
  // Local-first: render from this device's saved data immediately, then sync
  // with the cloud in the background. (Waiting on the network before the
  // first render is what used to leave a blank screen on slow connections.)
  var authState = { user: null };
  var syncedFor = null;

  function bootLocal() {
    Store.ensureFoodDatabaseSeeded(); // one-time: builds your food list from existing meal history
    Store.syncOngoingPeriod();
    Store.markClean();
    Store.applyKnownFixes();
    if (!Formulas.targets(Store.state.profile)) { setView('profile'); return; }
    setView(restoreLastView() || 'today');
  }

  // cloud copy wins on open — unless you've already changed something on
  // this device since the app loaded, in which case yours gets pushed up.
  function applyCloudRow(row) {
    if (!row || !row.data) { Store.pushNow(); return; }
    if (Store.isDirty()) { Store.pushNow(); return; }
    var before = Store.snapshot();
    Store.replaceState(row.data);
    Store.ensureFoodDatabaseSeeded();
    Store.markClean();
    Store.applyKnownFixes();
    if (Store.snapshot() === before) return;
    if (current === 'profile' && Formulas.targets(Store.state.profile)) setView(restoreLastView() || 'today');
    else render();
  }

  function handleUser(user) {
    authState.user = user;
    if (!user) { Store.setCloudUser(null); return; }
    Store.setCloudUser(user.id);
    if (syncedFor === user.id) return; // auth events can fire more than once
    syncedFor = user.id;
    Cloud.pull(user.id).then(applyCloudRow).catch(function (e) {
      console.warn('cloud pull failed, using local copy', e);
    });
  }

  bootLocal();
  if (window.Cloud && Cloud.init()) {
    Cloud.onAuthChange(function (user) { setTimeout(function () { handleUser(user); }, 0); });
    Cloud.autoSignIn().catch(function (e) { console.warn('auto sign-in failed — using local data', e); });
  }

  // expose a tiny bit of auth state for the profile view
  window.__eraAuth = authState;
})();
