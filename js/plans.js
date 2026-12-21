/* plans.js — the weekly workout lineup: 3 strength + 2 cardio sessions that
   can be done in any order, plus 2 rest days and an optional bonus slot.
   Not a day-by-day schedule — just "hit these once each".

   Why this shape: ACSM recommends 2–3 strength days a week (~48h between
   sessions for the same muscles) plus regular cardio, and concurrent-training
   research suggests 2 cardio days interfere with strength gains far less than
   3+ — one easy zone-2 day and one interval day covers both fitness bases. */

var Plans = (function () {
  var REST_DAYS = 2;

  var STRENGTH = ['Strength (Lower-body)', 'Strength (Upper+Core)', 'Strength (Full-body)', 'F45 – Resistance'];

  // Listed in display order. A workout fills the first unfilled slot it
  // matches, so the order here also decides where "overflow" sessions land
  // (e.g. a second lower-body day counts as the full-body slot).
  var WEEK_SLOTS = [
    { id: 'lower', label: 'lower-body strength', emoji: '🦵', preset: 'Strength (Lower-body)',
      detail: 'Squat, deadlift, lunge, glute bridge — 3×8–10.',
      match: function (t) { return t === 'Strength (Lower-body)'; } },
    { id: 'upper', label: 'upper-body + core', emoji: '🙌', preset: 'Strength (Upper+Core)',
      detail: 'Press, row, pull-down, plank circuit — 3×8–12.',
      match: function (t) { return t === 'Strength (Upper+Core)'; } },
    { id: 'full', label: 'full-body strength', emoji: '💪', preset: 'Strength (Full-body)',
      detail: 'Squat, push, pull, hinge — F45 resistance counts.',
      match: function (t) { return STRENGTH.indexOf(t) !== -1; } },
    { id: 'zone2', label: 'zone-2 cardio', emoji: '🏃‍♀️', preset: 'Running/Spin',
      detail: '30–45 min easy: run, spin, or incline walk. You can still chat.',
      match: function (t) { return t === 'Running/Spin' || t === 'Cardio'; } },
    { id: 'intervals', label: 'interval cardio', emoji: '⚡', preset: 'HIIT',
      detail: '20–25 min HIIT or F45 cardio. The one hard cardio day.',
      match: function (t) { return t === 'HIIT' || t === 'F45 – Cardio' || t === 'Running/Spin' || t === 'Cardio'; } },
    { id: 'bonus', label: 'bonus movement', emoji: '🚶‍♀️', preset: 'Walk', optional: true,
      detail: 'Optional: a walk, yoga, sport — anything extra.',
      match: function () { return true; } }
  ];

  function fillWeekSlots(workouts) {
    var sorted = workouts.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); });
    var filled = {};
    sorted.forEach(function (w) {
      for (var i = 0; i < WEEK_SLOTS.length; i++) {
        var slot = WEEK_SLOTS[i];
        if (!filled[slot.id] && slot.match(w.type)) { filled[slot.id] = w; break; }
      }
    });
    return WEEK_SLOTS.map(function (slot) {
      return {
        id: slot.id, label: slot.label, emoji: slot.emoji, preset: slot.preset,
        detail: slot.detail, optional: !!slot.optional, workout: filled[slot.id] || null
      };
    });
  }

  return { WEEK_SLOTS: WEEK_SLOTS, REST_DAYS: REST_DAYS, fillWeekSlots: fillWeekSlots };
})();
