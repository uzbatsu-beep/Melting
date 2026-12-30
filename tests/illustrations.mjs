// ILL-09. Run against the actual handbook, with the DOM supplied by the browser or jsdom.
export default async function verifyIllustrations(document) {
  // Part, module, FIG code, adjacent widgets (in module order), printed SVGs, paired views.
  const expected = [
    [1, "m0", "ML01", "", 4, 2],
    [1, "m1", "ML02", "", 6, 3],
    [1, "m2", "ML03", "", 6, 3],
    [1, "m3", "ML04", "furnaces", 2, 1],
    [1, "m4", "ML05", "heatcalc", 4, 2],
    [2, "m5", "ML06", "", 6, 3],
    [2, "m6", "ML07", "scrapcheck", 6, 3],
    [2, "m7", "ML08", "returnslimit", 6, 3],
    [2, "m8", "ML09", "charge", 4, 2],
    [3, "m9", "ML10", "", 4, 2],
    [3, "m10", "ML11", "hcheck", 3, 0],
    [3, "m11", "ML12", "rpt", 0, 0],
    [3, "m11", "ML13", "rpt", 4, 2],
    [3, "m12", "ML14", "tempwindow", 4, 2],
    [4, "m13", "ML15", "diagwiz defects", 8, 4],
    [4, "m15", "ML16", "cpk", 0, 0]
  ];
  const win = document.defaultView;
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  function check(ok, message) {
    if (!ok) throw new Error("ILL-09 · " + message);
  }
  // GA-06. Test CSS matching in jsdom and actual SVG rendering in browsers.
  const hasLayout = typeof win.SVGGraphicsElement?.prototype.getScreenCTM === "function";
  const defaults = {ln:1.2, ac:2.4, gd:2.2, wn:2.2, bd:2.2, cy:2.4, mg:2.4, bl:2.2, vi:2.2, lm:2.2, sL:1};
  function strokeRules() {
    const widths = Array.from(document.querySelector("style").sheet.cssRules)
      .filter(rule => rule.selectorText && rule.style.getPropertyValue("stroke-width"));
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "fig");
    svg.style.cssText = "position:absolute;visibility:hidden;width:1px;height:1px";
    document.body.appendChild(svg);
    try {
      for (const [name, base] of Object.entries(defaults)) {
        for (const value of [null, 0, 1.75, 3]) {
          const node = document.createElementNS(ns, name === "sL" ? "rect" : "path");
          node.setAttribute("class", name);
          if (value !== null) node.setAttribute("stroke-width", String(value));
          svg.appendChild(node);
          // A presentation attribute must not be shadowed by a class rule.
          const rules = widths.filter(rule => node.matches(rule.selectorText));
          if (value === null) {
            check(rules.length === 1 && Number(rules[0].style.getPropertyValue("stroke-width")) === base,
              "GA-06 " + name + " default " + base);
          } else {
            check(!rules.length, "GA-06 " + name + " overrides " + value);
          }
          if (hasLayout) {
            const actual = win.getComputedStyle(node).strokeWidth;
            check(parseFloat(actual) === (value ?? base), "GA-06 " + name + " width " + actual);
          }
        }
      }
    } finally {
      svg.remove();
    }
  }
  function checkStrokes(root, label) {
    check(!root.querySelector("[sL], [sl]"), label + " bare sL attribute");
    if (!hasLayout) return;
    for (const node of all(root, "[stroke-width]")) {
      const actual = parseFloat(win.getComputedStyle(node).strokeWidth);
      const intended = Number(node.getAttribute("stroke-width"));
      check(Math.abs(actual - intended) < .001, label + " stroke " + actual + " vs " + intended);
    }
    for (const node of all(root, ".sL, rect[stroke]:not([stroke='none'])")) {
      const style = win.getComputedStyle(node);
      check(style.stroke !== "none" && parseFloat(style.strokeWidth) > 0, label + " missing outline");
    }
  }
  strokeRules();

  const show = async part => {
    document.querySelector('[data-part-btn="' + part + '"]').click();
    await new Promise(resolve => win.setTimeout(resolve, 100));
  };
  function checkIds(stage) {
    const ids = new Set();
    for (const node of all(document, "[id]")) {
      check(!ids.has(node.id), stage + " duplicate id " + node.id);
      ids.add(node.id);
    }
    for (const node of all(document, ".iFrame [fill], .iFrame [stroke], .iFrame [clip-path], .iFrame [aria-describedby], .iFrame [aria-labelledby]")) {
      for (const name of ["fill", "stroke", "clip-path", "aria-describedby", "aria-labelledby"]) {
        const raw = node.getAttribute(name);
        if (!raw) continue;
        const ref = /^url\(#([^)]+)\)$/.exec(raw);
        const refs = ref ? [ref[1]] : name.startsWith("aria-") ? raw.split(/\s+/) : [];
        for (const id of refs) check(ids.has(id), stage + " unresolved " + name + " " + id);
      }
    }
  }
  const printEvent = name => win.dispatchEvent(new win.Event(name));
  function paper(root, rows) {
    check(all(root, ".iFrame").length === rows.length, "print coverage");
    for (const [, , code, , count, views] of rows) {
      const frame = root.querySelector('[data-ill="' + code + '"]');
      check(frame && all(frame, ".iPrint svg.ill").length === count, code + " printed SVG count");
      if (!count) check(frame.querySelector(".iArt svg") && !frame.classList.contains("has-print"), code + " static SVG");
      const pairs = all(frame, ".iPrint .iPair");
      check(pairs.length === views, code + " print views");
      if (views) {
        const title = pairs[0].querySelector(".iPrintTitle");
        const caption = pairs[views - 1].querySelector(".iPrintCaption");
        check(title && title.textContent === frame.querySelector(".iBar strong").textContent, code + " first view");
        check(caption && caption.textContent === frame.querySelector(".figcap").textContent, code + " last view");
        check(pairs.every(pair => all(pair, "svg.ill").length >= 2), code + " incomplete pair");
      }
    }
  }
  // GA-03. HTML data is available independently of SVG text and zoom.
  const units = {"ML03": "°C", "ML05": "кДж/кг", "ML08": "% Fe", "ML09": "кг", "ML12": "г/см³", "ML16": "не задана"};
  function readData(frame, code) {
    const data = frame.querySelector(".iData");
    if (!(code in units)) return;
    check(data?.querySelector("summary") && data.querySelector("dd"), code + " data panel");
    const text = data.querySelector("dl").textContent;
    check(!/undefined|NaN|Infinity/.test(text), code + " invalid data");
    check(text.includes(units[code]) || /Проверьте ввод M/.test(text), code + " missing unit");
    check(all(data, "dt").length === all(data, "dd").length, code + " unpaired rows");
  }

  const destinations = new Set();
  const links = new Set();
  for (let part = 1; part <= 4; part++) {
    await show(part);
    const main = document.querySelector("#main");
    for (const svg of all(main, "svg.fig")) checkStrokes(svg, svg.parentNode.id);
    const rows = expected.filter(row => row[0] === part);
    const frames = all(main, ".iFrame");
    check(frames.length === rows.length, "part " + part + " count");
    destinations.add(String(part) + "|");
    for (const el of all(main, "[id]")) destinations.add(part + "|" + el.id);
    for (const link of all(document, "main [data-go], #main [data-go], aside [data-go]")) {
      const to = link.dataset.go;
      links.add(to);
      if (link.hasAttribute("href")) check(link.getAttribute("href") === "#p" + to.replace(/\|$/, "").replace("|", "-"), to + " href");
    }
    rows.forEach(([, module, code, neighbours], i) => {
      const frame = frames[i];
      const parent = frame.closest(".module");
      check(frame.dataset.ill === code && Number(frame.dataset.fig) === Number(code.slice(2)), code + " numbering");
      check(parent.id === module && frame.getAttribute("aria-label") && frame.querySelector(".iView[aria-label] .iArt svg"), code + " module or description");
      const widgets = all(parent, "[data-widget]");
      check(widgets.map(w => w.dataset.widget).join(" ") === neighbours, code + " neighbours");
      for (const w of widgets) check(w.querySelector(".w-body")?.children.length, code + " empty " + w.dataset.widget);
      checkStrokes(frame.querySelector(".iArt"), code);
      readData(frame, code);
      const panel = frame.querySelector(".iData");
      if (panel) panel.open = true;
      for (const button of all(frame, "button[data-cut], button[data-event], button[data-phase]")) {
        button.click();
        checkStrokes(frame.querySelector(".iArt"), code);
        readData(frame, code);
        check(!panel || (panel.open && panel.isConnected), code + " collapsed data panel");
        check(button.getAttribute("aria-pressed") === "true" && frame.querySelector(".iArt svg"), code + " state " + button.textContent);
      }
      frame.querySelector('[data-scale="1"]').click();
      frame.querySelector('[data-scale="0"]').click();
      if (panel) panel.open = false;
    });
    checkIds("part " + part);
    printEvent("beforeprint");
    try {
      checkIds("print " + part);
      paper(main, rows);
    } finally {
      printEvent("afterprint");
    }
    check(!main.querySelector(".has-print, .iPrint svg"), "cleanup in part " + part);
  }
  for (const to of links) check(destinations.has(to), "broken route " + to);
  // Print without a live calculator, with invalid input, after a change, and from another part.
  // [part, figure, control, restored input, model key, restored result, result for explicit zero]
  const cases = [
    [1, "ML05", "hcE", 60, "eff", 60, null], // zero efficiency is invalid
    [1, "ML05", "hcT0", 35, "t0", 35, 0],    // zero degrees is valid
    [2, "ML09", "chM1", 450, "mass", 650, 200] // other two masses: 100 + 100 kg
  ];
  const print = win.print;
  function book(code, valid) {
    let called = false;
    win.print = () => { called = true; };
    document.querySelector("#printAllBtn").click();
    const host = document.querySelector("#printAllHost");
    try {
      check(called, "print-all command");
      printEvent("beforeprint");
      checkIds("book");
      paper(host, expected);
      for (const a of all(host, "a[href^='#p']")) {
        const hash = a.getAttribute("href");
        check(hash.startsWith("#print-p") && host.querySelector(hash), "book link " + hash);
      }
      check(!host.querySelector(".widget .w-body:empty"), "uninitialised widget in book");
      if (code) {
        const copy = host.querySelector('[data-ill="' + code + '"]');
        check(Boolean(copy.cutModel) === valid, code + " model validity");
        // The first pair is the fixed example; assert the calculated print view itself.
        const views = all(copy, ".iPrint .iPair");
        const drawing = views[views.length - 1].textContent;
        const warning = code === "ML09" ? "Проверьте ввод M8" : "Проверьте ввод M4";
        check(drawing.includes(warning) === !valid && drawing.includes("Нет расчёта") === !valid, code + " calculated print warning");
        return copy.cutModel;
      }
    } finally {
      printEvent("afterprint");
      check(!host.childElementCount && !document.body.classList.contains("print-all"), "book cleanup");
    }
  }
  try {
    book();
    for (const [part, code, field, value, key, result, zeroResult] of cases) {
      const control = () => document.querySelector("#main #" + field);
      const input = v => {
        const current = control();
        current.value = String(v);
        current.dispatchEvent(new win.Event("input", { bubbles: true }));
      };
      const leave = async () => {
        await show(4);
        check(!control() && !document.querySelector('#main [data-ill="' + code + '"]'), field + " still live on part 4");
      };

      await show(part);
      input(value); // Seed a non-default value to expose stale last-good snapshots.
      check(book(code, true)[key] === result, field + " valid before clearing");
      input("");
      book(code, false);
      check(control().value === "", field + " active print reset blank");
      await leave();
      book(code, false); // Rebuild the whole book with no live calculator.
      await show(part);
      check(control().value === "", field + " blank lost on returning");

      input(0);
      await leave();
      const zero = book(code, zeroResult !== null);
      if (zeroResult !== null) check(zero[key] === zeroResult, field + " explicit zero");
      await show(part);
      check(control().value === "0", field + " zero lost on returning");

      input(value);
      const active = book(code, true);
      check(active[key] === result && control().value === String(value), field + " restored input");
      await leave();
      check(JSON.stringify(book(code, true)) === JSON.stringify(active), field + " restored offscreen snapshot");
    }
  } finally {
    win.print = print;
  }
  return expected.length;
}
