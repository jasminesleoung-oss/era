/* cycle.js — turns logged period days into insights. Pure functions.
   Everything is derived from what's actually been logged: how long cycles
   run, how much they vary, where today falls, and a next-period window
   that widens or narrows with how regular the history is. Phases are
   estimates from the average cycle length, never medical claims. */

var Cycle = (function () {
  function pad(n) { return String(n).padStart(2, '0'); }
  function toISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(iso, n) {
    var d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return toISO(d);
  }
  function diff(aISO, bISO) {
    return Math.round((new Date(bISO + 'T00:00:00') - new Date(aISO + 'T00:00:00')) / 86400000);
  }
  function mean(a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; }

  var PHASES = {
    period:    { label: 'period',                         color: 'period' },
    follicular:{ label: 'follicular phase',               color: 'follicular' },
    ovulation: { label: 'around ovulation',               color: 'ovulation' },
    luteal:    { label: 'luteal phase',                   color: 'luteal' },
    late:      { label: 'past the estimated cycle length', color: 'late' }
  };

  // summary = Store.cyclesSummary() ({periods: newest-first, cycleLengths: chronological})
  function analyze(summary, today, onPeriod) {
    var periods = summary.periods;
    if (!periods.length) return null;
    var last = periods[0];
    var all = summary.cycleLengths;
    var lens = all.slice(-6);
    var n = lens.length;
    var avg = n ? Math.round(mean(lens)) : null;
    var min = n ? Math.min.apply(null, lens) : null;
    var max = n ? Math.max.apply(null, lens) : null;
    var spread = n ? max - min : 0;

    var periodLen = Math.round(mean(periods.slice(0, 6).map(function (p) { return p.length; })));
    var dayNum = Math.max(1, diff(last.start, today) + 1);
    var L = avg || 28;
    var ovDay = Math.max(periodLen + 3, L - 14);

    var phase;
    if (onPeriod || dayNum <= periodLen) phase = 'period';
    else if (dayNum <= ovDay - 2) phase = 'follicular';
    else if (dayNum <= ovDay + 1) phase = 'ovulation';
    else if (dayNum <= L) phase = 'luteal';
    else phase = 'late';

    var info = { periods: periods, last: last, n: n, avg: avg, min: min, max: max, spread: spread,
      periodLen: periodLen, dayNum: dayNum, cycleLen: L, ovDay: ovDay, phase: phase,
      phaseLabel: PHASES[phase].label, rough: n < 2, bars: all.slice(-8) };

    info.segments = [
      { key: 'period', days: periodLen },
      { key: 'follicular', days: Math.max(0, ovDay - 2 - periodLen) },
      { key: 'ovulation', days: 3 },
      { key: 'luteal', days: Math.max(0, L - (ovDay + 1)) }
    ];

    if (!n) { info.status = 'unknown'; return info; }

    info.window = n === 1 ? 3 : Math.min(7, Math.max(2, Math.ceil(spread / 2)));
    info.next = addDays(last.start, avg);
    info.nextFrom = addDays(info.next, -info.window);
    info.nextTo = addDays(info.next, info.window);
    info.daysTo = diff(today, info.next);
    if (info.daysTo > info.window) info.status = 'upcoming';
    else if (info.daysTo >= -info.window) info.status = 'due';
    else info.status = 'late';
    info.late = Math.max(0, -info.daysTo);

    if (n >= 3) {
      info.regularity = spread <= 4 ? 'very regular' : spread <= 9 ? 'fairly regular' : 'varies a lot';
    }
    if (all.length >= 6) {
      var recent = mean(all.slice(-3)), before = mean(all.slice(-6, -3));
      if (Math.abs(recent - before) >= 3) {
        info.trend = { recent: Math.round(recent), before: Math.round(before), longer: recent > before };
      }
    }
    return info;
  }

  // one gentle line per phase — common experiences, not rules
  var PHASE_NOTES = {
    period: 'Nothing has to change. If energy is low, a lighter session or a rest day counts toward your week.',
    follicular: 'Often a steadier-energy stretch.',
    ovulation: 'Some people notice a bit more energy, or a mild twinge on one side. All normal.',
    luteal: 'Appetite and cravings commonly rise in the week before a period. That’s normal: eat to your target, not under it.',
    late: 'Cycles vary. Log your period when it starts and the estimate updates itself.'
  };

  return { analyze: analyze, addDays: addDays, diff: diff, toISO: toISO, PHASES: PHASES, PHASE_NOTES: PHASE_NOTES };
})();

if (typeof module !== 'undefined') module.exports = Cycle;
