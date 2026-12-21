/* parse.js — turns a pasted nutrition breakdown (e.g. Claude's answer to
   "how many calories is this?") into loggable foods. Pure functions, no DOM.

   Handles: "Name — 520 kcal | 42g protein | 50g carbs | 14g fat" lines,
   markdown tables (with or without a Total row), bullet lists, "P/C/F"
   shorthand, ranges ("480–520 kcal" → midpoint), and a bare list like
   "Calories: 520 / Protein: 42g / ..." describing one food. */

var Parse = (function () {
  var NUM = '(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(?:-|–|—|to)\\s*(\\d[\\d,]*(?:\\.\\d+)?))?';
  var SEP = '\\s*(?:[:=≈~-]\\s*)?~?\\s*';

  // Per macro: label-with-colon first ("Protein: 45g"), then number-first
  // ("45g protein"), then label-without-colon. Order matters when several
  // values share a line ("Protein: 45g Carbs: 80g" must not read 45g as carbs).
  function strict(label) { return new RegExp('\\b(?:' + label + ')\\b\\s*[:=]\\s*~?\\s*' + NUM, 'i'); }
  function loose(label) { return new RegExp('\\b(?:' + label + ')\\b' + SEP + NUM, 'i'); }
  var KINDS = {
    calories: [
      strict('calories?|kcals?|cals?|energy'),
      new RegExp(NUM + '\\s*(?:kcals?|cals?|calories?)\\b', 'i'),
      loose('calories?|kcals?|cals?|energy')
    ],
    protein: [
      strict('protein|prot|p'),
      new RegExp(NUM + '\\s*g?\\s*(?:of\\s+)?protein\\b', 'i'),
      new RegExp(NUM + '\\s*g\\s*p\\b', 'i'),
      loose('protein|prot')
    ],
    carbs: [
      strict('carb(?:s|ohydrates?)?|c'),
      new RegExp(NUM + '\\s*g?\\s*(?:of\\s+)?(?:net\\s+)?carb(?:s|ohydrates?)?\\b', 'i'),
      new RegExp(NUM + '\\s*g\\s*c\\b', 'i'),
      loose('carb(?:s|ohydrates?)?')
    ],
    fat: [
      strict('fats?|f'),
      new RegExp(NUM + '\\s*g?\\s*(?:of\\s+)?(?:total\\s+)?fats?\\b', 'i'),
      new RegExp(NUM + '\\s*g\\s*f\\b', 'i'),
      loose('fats?')
    ]
  };

  var LABEL_ONLY = /^(?:calories?|kcals?|energy|protein|carbs?|carbohydrates?|fats?|macros?|nutrition|nutrition facts|estimate|estimated|approx\.?)$/i;
  var TOTAL_NAME = /\b(?:totals?|sum|combined|overall)\b/i;

  function toNum(a, b) {
    var x = parseFloat(String(a).replace(/,/g, ''));
    if (b != null && b !== '') {
      var y = parseFloat(String(b).replace(/,/g, ''));
      if (!isNaN(y) && y > x) x = (x + y) / 2;
    }
    return isNaN(x) ? 0 : Math.round(x);
  }

  // returns { calories, protein, carbs, fat (null if absent), idx (earliest match) }
  function extract(line) {
    var out = { calories: null, protein: null, carbs: null, fat: null, idx: Infinity };
    Object.keys(KINDS).forEach(function (k) {
      for (var i = 0; i < KINDS[k].length; i++) {
        var m = KINDS[k][i].exec(line);
        if (m) {
          out[k] = toNum(m[1], m[2]);
          if (m.index < out.idx) out.idx = m.index;
          break;
        }
      }
    });
    return out;
  }

  function stripMarkdown(s) {
    return s.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  }

  function cleanName(raw) {
    var s = stripMarkdown(raw)
      .replace(/^[\s\-•·]+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/\|/g, ' ');
    for (var i = 0; i < 4; i++) {
      var before = s;
      s = s.replace(/[\s:–—\-,~(≈=]+$/, '')
        .replace(/\b(?:is|are|about|around|roughly|approximately|approx\.?|comes to|come to|of|at|has|have|with|that'?s|which is)\s*$/i, '')
        .trim();
      if (s === before) break;
    }
    s = s.replace(/^(?:your|the|this|that'?s|it'?s)\s+/i, '').replace(/\s+/g, ' ').trim();
    return s;
  }

  function entryFrom(name, m) {
    return {
      name: name,
      calories: m.calories || 0,
      protein: m.protein || 0,
      carbs: m.carbs || 0,
      fat: m.fat || 0
    };
  }

  function isTotalName(name) { return TOTAL_NAME.test(name) && name.split(' ').length <= 4; }

  // ---- markdown table -------------------------------------------------
  function cellsOf(line) {
    var parts = line.split('|').map(function (c) { return c.trim(); });
    if (parts.length && parts[0] === '') parts.shift();
    if (parts.length && parts[parts.length - 1] === '') parts.pop();
    return parts;
  }
  function cellNum(c) {
    var m = /\d[\d,]*(?:\.\d+)?(?:\s*(?:-|–|—|to)\s*\d[\d,]*(?:\.\d+)?)?/.exec(c || '');
    if (!m) return null;
    var r = /(\d[\d,]*(?:\.\d+)?)(?:\s*(?:-|–|—|to)\s*(\d[\d,]*(?:\.\d+)?))?/.exec(m[0]);
    return toNum(r[1], r[2]);
  }

  function parseTable(lines) {
    var h = -1, map = null;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('|') === -1) continue;
      var low = lines[i].toLowerCase();
      if (/cal|energy|kcal/.test(low) && /protein|carb|fat/.test(low)) {
        var cells = cellsOf(lines[i]).map(function (c) { return c.toLowerCase(); });
        map = { name: -1, calories: -1, protein: -1, carbs: -1, fat: -1 };
        cells.forEach(function (c, idx) {
          if (/cal|energy/.test(c) && map.calories === -1) map.calories = idx;
          else if (/protein/.test(c) && map.protein === -1) map.protein = idx;
          else if (/carb/.test(c) && map.carbs === -1) map.carbs = idx;
          else if (/\bfat/.test(c) && map.fat === -1) map.fat = idx;
          else if (map.name === -1) map.name = idx;
        });
        if (map.name === -1) map.name = 0;
        h = i; break;
      }
    }
    if (h === -1) return null;
    var items = [], total = null;
    for (var j = h + 1; j < lines.length; j++) {
      var line = lines[j];
      if (line.indexOf('|') === -1) continue;
      if (/^[\s|:\-–—]+$/.test(line)) continue;
      var cs = cellsOf(line);
      var name = cleanName(cs[map.name] || '');
      var e = {
        name: name,
        calories: map.calories > -1 ? cellNum(cs[map.calories]) : null,
        protein: map.protein > -1 ? cellNum(cs[map.protein]) : null,
        carbs: map.carbs > -1 ? cellNum(cs[map.carbs]) : null,
        fat: map.fat > -1 ? cellNum(cs[map.fat]) : null
      };
      if (e.calories == null && e.protein == null && e.carbs == null && e.fat == null) continue;
      var entry = entryFrom(name, e);
      if (isTotalName(name)) { entry.name = ''; total = entry; } else if (name) items.push(entry);
    }
    return items.length || total ? { items: items, total: total } : null;
  }

  // ---- main ------------------------------------------------------------
  function nutrition(text) {
    var result = { items: [], total: null, ok: false };
    if (!text || !/\d/.test(text)) return result;
    var lines = String(text).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);

    var tbl = parseTable(lines);
    if (tbl) {
      result.items = tbl.items; result.total = tbl.total;
    } else {
      lines.forEach(function (raw) {
        var line = stripMarkdown(raw);
        var m = extract(line);
        if (m.calories == null) return;
        var name = cleanName(line.slice(0, m.idx === Infinity ? 0 : m.idx));
        if (!name || LABEL_ONLY.test(name)) {
          if (/\btotal/i.test(line)) result.total = entryFrom('', m);
          return;
        }
        var e = entryFrom(name, m);
        if (isTotalName(name)) { e.name = ''; result.total = e; } else result.items.push(e);
      });
      // one food described across several lines ("Calories: 520" / "Protein: 42g" ...)
      if (!result.items.length && !result.total) {
        var g = extract(lines.join(' ; '));
        if (g.calories != null) {
          var title = '';
          for (var i = 0; i < lines.length; i++) {
            var l = stripMarkdown(lines[i]);
            if (!/\d/.test(l) && l.length > 1 && l.length < 60 && !LABEL_ONLY.test(l.replace(/[:.]$/, ''))) { title = cleanName(l); break; }
          }
          result.items.push(entryFrom(title, g));
        }
      }
    }
    // a single item that already equals the total isn't "multiple items"
    result.ok = result.items.length > 0 || !!result.total;
    return result;
  }

  function sumOf(entries) {
    return entries.reduce(function (s, e) {
      return {
        calories: s.calories + e.calories, protein: s.protein + e.protein,
        carbs: s.carbs + e.carbs, fat: s.fat + e.fat
      };
    }, { calories: 0, protein: 0, carbs: 0, fat: 0 });
  }

  return { nutrition: nutrition, sumOf: sumOf };
})();

if (typeof module !== 'undefined') module.exports = Parse;
