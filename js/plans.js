/* plans.js — the weekly workout lineup: 3 strength + 2 cardio sessions that
   can be done in any order, plus 2 rest days and an optional bonus slot.
   Not a day-by-day schedule — just "hit these once each".

   Why this shape: ACSM recommends 2–3 strength days a week (~48h between
   sessions for the same muscles) plus regular cardio, and concurrent-training
   research suggests 2 cardio days interfere with strength gains far less than
   3+ — one easy zone-2 day and one interval day covers both fitness bases.

   Two strength splits to choose from:
   - 'ulf'  lower / upper + core / full-body — with 3 strength days this hits
            most muscles about twice a week
   - 'ppl'  push / pull / legs — each muscle once a week on 3 days (the usual
            PPL setup gets twice-weekly by running it 6 days) */

var Plans = (function () {
  var REST_DAYS = 2;

  var GENERIC = ['Strength (Full-body)', 'F45 – Resistance'];
  function any(list) { return function (t) { return list.indexOf(t) !== -1; }; }

  var CARDIO = [
    { id: 'zone2', label: 'zone-2 cardio', emoji: '🏃‍♀️', preset: 'Running/Spin', kind: 'cardio',
      detail: '30–45 min easy: run, spin, or incline walk. You can still chat.',
      match: any(['Running/Spin', 'Cardio']) },
    { id: 'intervals', label: 'interval cardio', emoji: '⚡', preset: 'HIIT', kind: 'cardio',
      detail: '20–25 min HIIT or F45 cardio. The one hard cardio day.',
      match: any(['HIIT', 'F45 – Cardio', 'Running/Spin', 'Cardio']) }
  ];
  var BONUS = { id: 'bonus', label: 'bonus movement', emoji: '🚶‍♀️', preset: 'Walk', optional: true, kind: 'bonus',
    detail: 'Optional: a walk, yoga, sport — anything extra.', match: function () { return true; } };

  var SPLITS = {
    ulf: {
      label: 'upper / lower / full',
      slots: [
        { id: 'lower', label: 'lower-body strength', emoji: '🦵', preset: 'Strength (Lower-body)', kind: 'strength', area: 'lower',
          detail: 'Squat, deadlift, lunge, glute bridge — 3×8–10.',
          match: any(['Strength (Lower-body)', 'Strength (Legs)']) },
        { id: 'upper', label: 'upper-body + core', emoji: '🙌', preset: 'Strength (Upper+Core)', kind: 'strength', area: 'upper',
          detail: 'Press, row, pull-down, plank circuit — 3×8–12.',
          match: any(['Strength (Upper+Core)', 'Strength (Push)', 'Strength (Pull)']) },
        { id: 'full', label: 'full-body strength', emoji: '💪', preset: 'Strength (Full-body)', kind: 'strength', area: 'full',
          detail: 'Squat, push, pull, hinge — F45 resistance counts.',
          match: function (t) { return t.indexOf('Strength') === 0 || t === 'F45 – Resistance'; } }
      ]
    },
    ppl: {
      label: 'push / pull / legs',
      slots: [
        { id: 'push', label: 'push day', emoji: '🫸', preset: 'Strength (Push)', kind: 'strength', area: 'upper',
          detail: 'Chest & shoulder press, triceps — 3×8–12.',
          match: function (t) { return t === 'Strength (Push)' || t === 'Strength (Upper+Core)' || GENERIC.indexOf(t) !== -1; } },
        { id: 'pull', label: 'pull day', emoji: '🫷', preset: 'Strength (Pull)', kind: 'strength', area: 'upper',
          detail: 'Rows, pull-downs, biceps, rear delts — 3×8–12.',
          match: function (t) { return t === 'Strength (Pull)' || t === 'Strength (Upper+Core)' || GENERIC.indexOf(t) !== -1; } },
        { id: 'legs', label: 'leg day', emoji: '🦵', preset: 'Strength (Legs)', kind: 'strength', area: 'lower',
          detail: 'Squat, RDL, lunge, calves — 3×8–10.',
          match: function (t) { return t === 'Strength (Legs)' || t === 'Strength (Lower-body)' || GENERIC.indexOf(t) !== -1; } }
      ]
    }
  };

  function slotsFor(split) {
    var s = SPLITS[split] || SPLITS.ulf;
    return s.slots.concat(CARDIO, [BONUS]);
  }

  // A workout fills the first unfilled slot it matches, so the slot order
  // also decides where overflow sessions land.
  function fillWeekSlots(workouts, split) {
    var slots = slotsFor(split);
    var sorted = workouts.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); });
    var filled = {};
    sorted.forEach(function (w) {
      for (var i = 0; i < slots.length; i++) {
        if (!filled[slots[i].id] && slots[i].match(w.type)) { filled[slots[i].id] = w; break; }
      }
    });
    return slots.map(function (slot) {
      return {
        id: slot.id, label: slot.label, emoji: slot.emoji, preset: slot.preset, kind: slot.kind, area: slot.area,
        detail: slot.detail, optional: !!slot.optional, workout: filled[slot.id] || null
      };
    });
  }

  // What to do next, given this week's slots and what happened yesterday:
  // avoids back-to-back strength days and intervals the day before legs.
  function suggestNext(slots, yesterdayWorkouts) {
    var open = slots.filter(function (s) { return !s.optional && !s.workout; });
    if (!open.length) return null;
    var yTypes = yesterdayWorkouts.map(function (w) { return w.type || ''; });
    var yStrength = yTypes.some(function (t) { return t.indexOf('Strength') === 0 || t === 'F45 – Resistance'; });
    var yHard = yTypes.some(function (t) { return t === 'HIIT' || t === 'F45 – Cardio'; });
    var best = null, bestScore = 99;
    open.forEach(function (s, i) {
      var score = i * 0.01;
      if (s.kind === 'strength' && yStrength) score += 3;
      if (s.kind === 'strength' && s.area === 'lower' && yHard) score += 2;
      if (s.id === 'intervals' && yHard) score += 2;
      if (score < bestScore) { best = s; bestScore = score; }
    });
    return best;
  }

  return { SPLITS: SPLITS, REST_DAYS: REST_DAYS, slotsFor: slotsFor, fillWeekSlots: fillWeekSlots, suggestNext: suggestNext };
})();
