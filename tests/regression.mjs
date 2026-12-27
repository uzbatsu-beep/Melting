import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "MetalMelting.html"), "utf8");
let pass = 0, fail = 0;
const t = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const main = scripts[scripts.length - 1];

// 1. syntax of both scripts
try { new vm.Script(main); pass++; } catch (e) { fail++; console.log("FAIL main syntax:", e.message); }
try { new vm.Script(scripts[0]); pass++; } catch (e) { fail++; console.log("FAIL early syntax:", e.message); }

// 2. evaluate data segment (helpers -> before widget state)
const cut = main.indexOf("/* ---------- widget state ---------- */");
t("data segment found", cut > 0);
const dataCode = main.slice(main.indexOf('"use strict";'), cut) +
  "\n;globalThis.__x={PARTS,FIGS,CONTROL,DEFECTS,DGROUPS,GLOSSARY,GLOSSARY_EN,MONITOR,CHECKLIST};";
let X = null;
try { const ctx = {}; vm.runInNewContext(dataCode, ctx); X = ctx.__x; pass++; }
catch (e) { fail++; console.log("FAIL data eval:", e.message); }

if (X) {
  const { PARTS, FIGS, CONTROL, DEFECTS, DGROUPS, GLOSSARY, GLOSSARY_EN, MONITOR, CHECKLIST } = X;
  t("4 parts", PARTS.length === 4);
  t("part ids 1..4", PARTS.map(p => p.id).join(",") === "1,2,3,4");

  let dup = [];
  for (const p of PARTS) {
    const ids = [...p.modules.map(m => m.id), p.summary.id];
    if (new Set(ids).size !== ids.length) dup.push(`p${p.id}`);
    for (const [, items] of p.nav) for (const [id] of items) {
      if (!ids.includes(id)) { fail++; console.log(`FAIL nav anchor p${p.id}: ${id}`); }
      else pass++;
    }
    t(`summary p${p.id}`, !!p.summary.title && p.summary.cols.length >= 3);
  }
  t("no dup module ids", dup.length === 0, dup.join(","));

  // CONTROL coverage for non-ref modules
  for (const p of PARTS) for (const m of p.modules) {
    if (m.id.startsWith("ref-")) continue;
    const c = CONTROL[m.id];
    t(`CONTROL ${m.id}`, !!c && c.g.length === 2 && c.q.length === 3 && c.q.every(([q, a]) => q.length > 5 && a.length > 10));
  }

  // FIGS referenced exist and render, in reading order 1..N
  const figRefs = new Set([...html.matchAll(/\bFIG\(\s*(\d+)\s*,/g)].map(m => +m[1]));
  for (const n of figRefs) {
    t(`FIG ${n} exists`, typeof FIGS[n] === "function");
    if (FIGS[n]) {
      let svg = "";
      try { svg = FIGS[n](); } catch (e) { fail++; console.log(`FAIL FIG ${n} render:`, e.message); continue; }
      t(`FIG ${n} svg ok`, svg.includes("<svg") && !svg.includes("undefined") && !svg.includes("NaN"));
      t(`FIG ${n} no numeric dasharray`, !/stroke-dasharray="\d+(\.\d+)?"/.test(svg));
      t(`FIG ${n} no broken sL attr`, !/\ssL[\s/>]/.test(svg));
    }
  }
  for (const k of Object.keys(FIGS)) t(`FIG ${k} used`, figRefs.has(+k));
  t("figures exactly 16", Object.keys(FIGS).length === 16, String(Object.keys(FIGS).length));
  const figSeq = [...html.matchAll(/\bFIG\(\s*(\d+)\s*,/g)].map(m => +m[1]);
  t("FIG reading order 1..N", figSeq.join(",") === [...figSeq].sort((a, b) => a - b).join(",") && figSeq.every((v, i) => v === i + 1), figSeq.join(","));
  const figDefs = [...main.matchAll(/^(\d+):\(\)=>/gm)].map(m => +m[1]);
  t("FIG definitions in numeric order", figDefs.join(",") === figDefs.map((_, i) => i + 1).join(","), figDefs.join(","));

  // WID refs subset of WIDGETS keys
  const widRefs = new Set([...html.matchAll(/\bWID\(\s*"(\w+)"/g)].map(m => m[1]));
  const wstart = main.indexOf("const WIDGETS={");
  const wkeys = new Set([...main.slice(wstart).matchAll(/\n(\w+)\(root(?:,snapshot=false)?\)\{/g)].map(m => m[1]));
  for (const w of widRefs) t(`WID ${w} implemented`, wkeys.has(w), [...wkeys].join(","));
  for (const w of wkeys) t(`widget ${w} used`, widRefs.has(w));
  t("widgets exactly 15", wkeys.size === 15, String(wkeys.size));

  // xref anchors
  const anchorsByPart = {};
  for (const p of PARTS) anchorsByPart[p.id] = new Set([...p.modules.map(m => m.id), p.summary.id]);
  for (const m of html.matchAll(/href="#p(\d)-([\w-]+)"/g)) {
    const [, pid, a] = m;
    t(`xref p${pid}-${a}`, anchorsByPart[pid]?.has(a), "");
  }

  // furnace names must be present (project anchor): the three furnaces are named in module m3 and the colophon
  for (const name of ["Marconi MTX300", "Marconi MTX4-5002B", "Fergal RRS-20"]) {
    t(`furnace named: ${name}`, html.includes(name));
  }
  // furnace honesty: no invented passport numbers next to the names (capacity/power placeholders stay explicit)
  t("furnace passport gap marked", html.includes("паспортные значения не внесены"));

  // audit v1.1, P0 v1.2 & B2 v1.5 contracts: EN 1676/1706 alloy windows, solidus/liquidus, Sieverts, GOST 1583/1639, MONITOR.fe USL
  t("alloy table EN1676/1706 corrected", html.includes("Si 10,5–13,5; Cu ≤0,10; Mg ≤0,05; Fe ≤1,0") && html.includes("Si 9,5–11,5; Mn 0,5–0,8; Mg 0,10–0,50; Fe ≤0,15"));
  t("B2 HPDC sync: AK12M2 & EN AB-46100", html.includes("АК12М2 (ГОСТ 1583-93)") && html.includes("EN AB-46100 / AC-46100"));
  t("B2 EN 1676:2020 ingot vs EN 1706 casting", html.includes("EN 1676:2020") && html.includes("EN 1706:2020+A1:2021"));
  t("B2 bimetallic scrap prohibition & radiator returns", html.includes("Биметаллический брак") && html.includes("33–36 %"));
  t("B2 PoDFA & Bifilm Index thresholds", html.includes("0,01–0,05") && html.includes("<10 мм"));
  t("B2 HPDC module 5 dosing reference & no typo", html.includes("пособие HPDC, модуль 5") && !html.includes("малоуглеродистых по железу"));
  t("B2 chip briquetting & drying workflow", html.includes("Гидравлическое брикетирование") && html.includes("92–94 %"));
  t("B2 filtration CFF / BPF / MPF", html.includes("BPF (RMF, SiC)") && html.includes("MPF"));
  t("window distinction vs HPDC dosing", html.includes("дозирование при литье — 650–710 °C по пособию HPDC"));
  t("m2 solidus-liquidus fixed", !html.includes("в интервале ~580–660 °C — кашеобразное плавление") && html.includes("от солидуса до ликвидуса"));
  t("m2 charging order fixed", !html.includes("загрузку ведут до полного расплавления"));
  t("m10 Sieverts diffusion fixed", html.includes("закон Сивертса") && !html.includes("пузыри связывают водород"));
  t("R4 GOST 1583/1639 fixed", html.includes("ГОСТ 1583 / ГОСТ 1639"));
  t("CONTROL.m15 typo fixed", !html.includes("правовой режим"));
  t("MONITOR.fe USL 1.3 stop", MONITOR.fe.zone(1.0) === "ok" && MONITOR.fe.zone(1.2) === "warn" && MONITOR.fe.zone(1.35) === "stop");
  t("checklist inputs accessible (no display:none)", !/\.check-item\s+input\s*\{\s*display\s*:\s*none/.test(html));
  t("Ctrl+K supports RU layout (KeyK)", html.includes('e.code==="KeyK"'));

  // Wave 2 (P1, v1.3) metallurgy & feature contracts
  t("Wave2 Sludge Factor formula", html.includes("SF = 1·Fe + 2·Mn + 3·Cr"));
  t("Wave2 LIBS vs XRF table", html.includes("Портативный LIBS") && html.includes("Портативный XRF"));
  t("Wave2 Ar vs N2 (AlN) and Sr/P", html.includes("нитрида алюминия AlN") && html.includes("15–30 ppm"));
  t("Wave2 corundum and dross thermiting", html.includes("4Al + 3SiO₂") && html.includes("dross thermiting"));
  t("Wave2 Class D safety and PoDFA", html.includes("порошок класса D") && html.includes("PoDFA"));
  t("Wave2 DEFECTS[7] charging order fixed", !html.includes("Порции под зеркало до расплавления предыдущей"));
  t("tempwindow zonebar aligned 40/5/25/30", html.includes('id="twBar"><div class="seg" style="width:40%;') && html.includes('width:5%;') && html.includes('width:25%;') && html.includes('width:30%;'));

  // defects (exact count is part of the published contract: plan §3)
  t("defects exactly 18", DEFECTS.length === 18, String(DEFECTS.length));
  for (const d of DEFECTS) {
    t(`defect group ${d[0]}`, d[1] in DGROUPS && d[1] !== "all");
    t(`defect fields ${d[0]}`, d.length === 6 && typeof d[0] === "string" && d[0].length > 3 && d.slice(2).every(x => typeof x === "string" && x.length > 3));
  }
  // diagwiz names resolve into catalog (2-step tree, 100% coverage)
  const diagSlice = main.slice(main.indexOf("const DIAG=["));
  const diagNames = [...diagSlice.slice(0, diagSlice.indexOf("];") ).matchAll(/\["[^"]+","([^"]+)"]/g)].map(m => m[1]);
  t("diagwiz covers all defects", diagNames.length === DEFECTS.length, `${diagNames.length}/${DEFECTS.length}`);
  t("diagwiz no duplicates", new Set(diagNames).size === diagNames.length);
  for (const d of DEFECTS) t(`diagwiz covers: ${d[0]}`, diagNames.includes(d[0]));

  // linkTerms targets must find >=1 glossary entry (widget search semantics)
  const termsSlice = main.slice(main.indexOf("const terms="), main.indexOf("];", main.indexOf("const terms=")));
  const linkPairs = [...termsSlice.matchAll(/\["([^"]+)","([^"]+)"]/g)];
  t("linkTerms pairs parsed", linkPairs.length >= 30, String(linkPairs.length));
  for (const [, , q] of linkPairs) {
    const needle = q.toLowerCase();
    const hit = GLOSSARY.some((g, i) => (g[0] + " " + g[1] + " " + (GLOSSARY_EN[i] || "")).toLowerCase().includes(needle));
    t(`linkTerms q -> glossary: ${q}`, hit);
  }

  // glossary (exact count is part of the published contract: plan §3)
  t("glossary EN parallel, exactly 60", GLOSSARY.length === GLOSSARY_EN.length && GLOSSARY.length === 60,
    `${GLOSSARY.length}/${GLOSSARY_EN.length}`);

  // mixed Cyrillic/Latin adjacent letters in book data (typos like Latin 'a' in a Russian word);
  // exceptions: formula subscripts written glued to Latin element symbols (Feцель, Xсм, ...)
  {
    const EXC = ["Feцель", "Feчушка", "Feоборот", "Xсм", "Xцель", "Xлиг", "xлиг", "Siсм", "Cuсм", "Mgсм", "Feсм", "Mnсм", "Tзал", "T0", "Qтеор", "cpтв", "cpж", "Lпл"];
    const mixed = [];
    const walk = (v, path) => {
      if (typeof v === "string") {
        let t = v;
        for (const e of EXC) t = t.split(e).join(" ");
        const m = t.match(/(?:[А-Яа-яЁё][A-Za-z]|[A-Za-z][А-Яа-яЁё])/);
        if (m) mixed.push(path + ":" + m[0]);
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => walk(x, `${path}.${k}`));
    };
    walk(PARTS, "PARTS"); walk(CONTROL, "CONTROL"); walk(DEFECTS, "DEFECTS");
    walk(GLOSSARY, "GLOSSARY"); walk(GLOSSARY_EN, "GLOSSARY_EN"); walk(CHECKLIST, "CHECKLIST");
    t("no mixed-script typos in book data", mixed.length === 0, mixed.slice(0, 5).join(", "));
  }

  // monitor + checklist shapes
  t("monitor entries", Object.keys(MONITOR).length >= 3 && Object.values(MONITOR).every(m => m.segs.length >= 2 && typeof m.zone === "function"));
  t("checklist groups", CHECKLIST.length >= 3 && CHECKLIST.every(g => Array.isArray(g[1]) && g[1].length >= 3));

  // numeric spot checks (independent recomputation of widget contracts)
  // heatcalc: 20 -> 690 °C, cp_s 1.00, Lf 397, cp_l 1.08
  const perKg = 1.00 * (660 - 20) + 397 + 1.08 * (690 - 660);
  t("heat per kg 1069,4", Math.abs(perKg - 1069.4) < 1e-9, String(perKg));
  const kwh300 = 300 * perKg / 3600;
  t("heat 300 kg 89,12 kWh", Math.abs(kwh300 - 89.1167) < 0.001, kwh300.toFixed(4));
  t("heat time 75kW eta55 2,16 h", Math.abs(kwh300 / (75 * 0.55) - 2.16) < 0.01, (kwh300 / (75 * 0.55)).toFixed(3));
  // charge case (module 16): 300/100/100 kg
  const siMix = (300 * 9.5 + 100 * 10.5 + 100 * 9.8) / 500;
  const cuMix = (300 * 2.8 + 100 * 3.1 + 100 * 3.0) / 500;
  const mgMix = (300 * 0.25 + 100 * 0.10 + 100 * 0.22) / 500;
  const feMix = (300 * 0.40 + 100 * 0.90 + 100 * 1.10) / 500;
  const mnMix = (300 * 0.25 + 100 * 0.35 + 100 * 0.30) / 500;
  t("case Si 9,76", Math.abs(siMix - 9.76) < 1e-9, String(siMix));
  t("case Cu 2,90", Math.abs(cuMix - 2.90) < 1e-9, String(cuMix));
  t("case Mg 0,214", Math.abs(mgMix - 0.214) < 1e-9, String(mgMix));
  t("case Fe 0,64", Math.abs(feMix - 0.64) < 1e-9, String(feMix));
  t("case Mn 0,28 & SF 1,20", Math.abs(mnMix - 0.28) < 1e-9 && Math.abs((feMix + 2 * mnMix) - 1.20) < 1e-9, `${mnMix}/${feMix + 2 * mnMix}`);
  // radiator AK12M2 case (module 16): 300/25/175 kg (35% returns)
  {
    const akSi = (300 * 11.8 + 25 * 11.7 + 175 * 12.1) / 500;
    const akCu = (300 * 2.1 + 25 * 2.0 + 175 * 2.2) / 500;
    const akMg = (300 * 0.12 + 25 * 0.05 + 175 * 0.08) / 500;
    const akFe = (300 * 0.72 + 25 * 0.88 + 175 * 0.92) / 500;
    const akMn = (300 * 0.25 + 25 * 0.28 + 175 * 0.30) / 500;
    t("case AK12M2 Si 11,90 / Cu 2,13 / Mg 0,103 / Fe 0,80 / SF 1,34",
      Math.abs(akSi - 11.90) < 1e-9 && Math.abs(akCu - 2.13) < 1e-9 && Math.abs(akMg - 0.1025) < 1e-9 &&
      Math.abs(akFe - 0.798) < 1e-9 && Math.abs((akFe + 2 * akMn) - 1.336) < 1e-9);
  }
  // dilution example (m8): 500 kg Fe 1.45 -> 1.20 with ingot Fe 0.15
  t("dilution m8 119 kg", Math.abs(500 * (1.45 - 1.20) / (1.20 - 0.15) - 119.05) < 0.1);
  // Archimedes RPT default: 100g air, 61.5g water -> 2.597 g/cm3
  t("Archimedes 2,597", Math.abs(100 / (100 - 61.5) - 2.5974) < 0.001);
  // gas equivalent actual consumption for 300 kg at 55% eta
  t("heat 300 kg actual 162,0 kWh / 17,1 Nm3", Math.abs(kwh300 / 0.55 - 162.03) < 0.05 && Math.abs(kwh300 / 0.55 / 9.5 - 17.06) < 0.05);
  // ligature by probe: Mg 0,19 -> target 0,30 with AlMg10 on 500 kg
  const ligProbe = 500 * (0.30 - 0.19) / (10 - 0.30);
  t("ligature by probe 5,67 kg", Math.abs(ligProbe - 5.67) < 0.01, ligProbe.toFixed(3));
  // module 8 example: mix Mg 0,18 -> 0,30
  t("module8 ligature 6,19 kg", Math.abs(500 * (0.30 - 0.18) / (10 - 0.30) - 6.19) < 0.01);
  // returnslimit: Fe target 0,9; virgin 0,15; returns 1,6
  t("fmax Fe 51,7%", Math.abs((0.9 - 0.15) / (1.6 - 0.15) * 100 - 51.72) < 0.05);
  // RPT DI: 2,68 vs 2,60
  t("RPT DI 2,99%", Math.abs((2.68 - 2.60) / 2.68 * 100 - 2.985) < 0.01);
  // casecalc energy 500 kg to 690 °C and time at 75 kW / 55 %
  const kwh500 = 500 * perKg / 3600;
  t("case energy 148,5 kWh", Math.abs(kwh500 - 148.53) < 0.05, kwh500.toFixed(2));
  t("case time 3,60 h", Math.abs(kwh500 / (75 * 0.55) - 3.60) < 0.01, (kwh500 / (75 * 0.55)).toFixed(3));
  // cpk widget defaults: window 660..710, mu 685, sigma 6
  const cp = (710 - 660) / (6 * 6), cpk = Math.min((710 - 685) / (3 * 6), (685 - 660) / (3 * 6));
  t("cpk temp defaults 1,39", Math.abs(cp - 1.3889) < 0.001 && Math.abs(cpk - 1.3889) < 0.001, `${cp.toFixed(3)}/${cpk.toFixed(3)}`);
  // Wave 3 CONTROL novel calculation contracts
  t("CONTROL m2 SF 1,93", Math.abs((0.85 + 2 * 0.45 + 3 * 0.06) - 1.93) < 1e-9);
  t("CONTROL m4 400kg 20->700C 120,0 kWh", Math.abs(400 * (640 + 397 + 1.08 * 40) / 3600 - 120.02) < 0.05);
  t("CONTROL m7 fmax 66,7%", Math.abs((1.10 - 0.20) / (1.55 - 0.20) * 100 - 66.67) < 0.05);
  t("CONTROL m8 dilution 180 kg", Math.abs(600 * (1.50 - 1.20) / (1.20 - 0.20) - 180) < 1e-9);
  t("CONTROL m8 recovery 85% Mg 6,5 kg", Math.abs(450 * (0.28 - 0.16) / (0.85 * (10 - 0.28)) - 6.536) < 0.05);
  t("CONTROL m11 Archimedes DI 4,05%", Math.abs((2.690 - 120 / (120 - 73.5)) / 2.690 * 100 - 4.065) < 0.05);
  t("CONTROL m15 Cp 1,67 / Cpk 1,00", Math.abs(50 / 30 - 1.667) < 0.01 && Math.abs(15 / 15 - 1.0) < 1e-9);
  t("CONTROL m16 SF 1,91 & eta 47,9%", Math.abs((0.95 + 2 * 0.48) - 1.91) < 1e-9 && Math.abs(148.53 / 310 * 100 - 47.91) < 0.05);

  // no output-id / input-id collisions (would make setOut write into an <input>)
  const outIds = new Set([...main.matchAll(/\bout\("(\w+)"/g)].map(m => m[1]));
  const inIds = new Set([...main.matchAll(/id="(\w+)"/g)].map(m => m[1]));
  const collide = [...outIds].filter(id => inIds.has(id));
  t("no out/input id collisions", collide.length === 0, collide.join(","));
}

// version consistency
const vcount = [...html.matchAll(/1\.5 от 21 декабря 2026/g)].length;
t("version 1.5 present x2+", vcount >= 2, String(vcount));
t("no pc- storage keys left", !/\bpc-(theme|ws|check)/.test(html));
t("no Powder remnant", !/Powder/.test(html));
t("no placeholder markers", !/__[A-Z0-9_]+__/.test(html));

// documentation consistency: the current-state sections (§3 onward) must match the data
const plan = fs.readFileSync(path.join(root, "DEVELOPMENT_PLAN.md"), "utf8");
const planCurrent = plan.slice(plan.indexOf("## 3. Индекс разделов"));
t("plan has current-state sections", planCurrent.length > 0);
t("plan current catalog 18", planCurrent.includes("Каталог 18 дефектов"));
t("plan current diagwiz 18/18", planCurrent.includes("(18/18)"));
t("plan current glossary 60", planCurrent.includes("из 60"));
t("plan current catalog limit 18", planCurrent.includes("Каталог дефектов (18)"));
t("plan current figures 16", planCurrent.includes("Рисунки (16)"));


// ILL-04. Те же функции, которые вызывают рисунки и виджеты пособия.
{
  const start = main.indexOf("const ILL=(()=>{");
  const end = main.indexOf("const FIGS={", start);
  const ill = vm.runInNewContext(main.slice(start, end) + "\nILL");
  const first = ill.stage(), second = ill.stage();
  const ids = s => [...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const check = (condition, message) => t(message, condition);
  check(!/NaN|undefined|Infinity/.test(first) && first.includes('role="img"'), "ILL-04 · роль и конечные координаты");
  check(ids(first).length > 0 && ids(first).every(id => !ids(second).includes(id)), "ILL-04 · независимые SVG для урока и печати");

  const frames = [0,1,2].map(t => ill.mlDraw({t,tags:true}));
  check(frames[0].includes("data-bubble") && frames[1].includes("data-inclusion"), "ML11 · пузырьки и включения");
  check(frames[2].includes("поверхност"), "ML11 · последняя фаза");
  check(ill.densityIndex(2.68,2.68) === 0 && Math.abs(ill.densityIndex(2.68,2.60)-100*8/268) < 1e-9, "ML12 · DI в процентах");
  check([0,-1,Infinity,NaN].every(x => ill.densityIndex(x,2) === null && ill.densityIndex(2,x) === null), "ML12 · некорректная плотность");
  const mg = [...ill.magnesiumChart().matchAll(/data-mg="([^"]+)"/g)].map(m => Number(m[1]));
  check(mg.length === 12 && mg.indexOf(Math.min(...mg)) === 8 && mg.slice(8).join() === "0.17,0.19,0.22,0.25", "ML16 · минимум и три роста");
// ILL-06. Проверка всех состояний, включая невидимые на экране при печати.
  for(const [n,names] of [[13, ["Захват", "Раскрытие"]], [15, ["Округлая пора", "Плёнка", "Включение", "Фазы Fe"]]]){
    const paper=ill.printCut(n),seen=new Set(ids(paper));
    check(seen.size===ids(paper).length && (paper.match(/class="iPair"/g)||[]).length===names.length,`ILL-06 · ${n} · печать`);
    names.forEach((name,i)=>{
      const s=ill.cutFrame(n,i);
      check(s.includes(name) && paper.includes(name) && (s.match(/role="img"/g)||[]).length>=2,`ILL-06 · ${n} · ${name}`);
      check(ids(s).every(id=>!seen.has(id)) && [...s.matchAll(/url\(#([^)]+)\)/g)].every(m=>ids(s).includes(m[1])),`ILL-06 · ${n} · локальные заливки`);
      check(!/NaN|Infinity|undefined/.test(s+paper) && paper.includes('Проверка'),`ILL-06 · ${n} · геометрия и пояснения`);
    });
  }

// ILL-07. Проверка всех состояний, включая невидимые на экране при печати.
  for(const [n,names] of [[1, ["Источник", "Зона воздействия"]], [3, ["Солидус", "Ликвидус", "Выдержка"]], [6, ["Чушка", "Покупной лом", "Оборот"]], [7, ["Стоп", "Условно", "Подтверждено"]], [8, ["Оборот 30 %", "Оборот 60 %", "Оборот 85 %"]], [9, ["Пример П-17", "Из расчёта M8"]], [10, ["Данных нет", "Есть запись"]], [14, ["Выдержка", "Перегрев"]]]){
    const paper=ill.printCut(n),seen=new Set(ids(paper));
    check(seen.size===ids(paper).length && (paper.match(/class="iPair"/g)||[]).length===names.length,`ILL-07 · ${n} · печать`);
    names.forEach((name,i)=>{
      const s=ill.cutFrame(n,i);
      check(s.includes(name) && paper.includes(name) && (s.match(/role="img"/g)||[]).length>=2,`ILL-07 · ${n} · ${name}`);
      check(ids(s).every(id=>!seen.has(id)) && [...s.matchAll(/url\(#([^)]+)\)/g)].every(m=>ids(s).includes(m[1])),`ILL-07 · ${n} · локальные заливки`);
      check(!/NaN|Infinity|undefined/.test(s+paper) && paper.includes('Проверка'),`ILL-07 · ${n} · геометрия и пояснения`);
    });
  }
for(const share of [.30,.60,.85]){
    const {values,limit}=ill.ironG(share);
    const analytic=(1-share)*.35+.25*share;
    check(values.length===11 && Math.abs(limit-analytic/(1-share))<1e-10 && Math.abs(values[10]-(limit+(.4-limit)*share**10))<1e-10,'ML08 · явное решение '+share);
  }
  check(Math.abs(ill.ironG(.3).values[1]-.44)<1e-10,'ML08 · первый шаг при 30 %');
  const mass=ill.heatG(300,100,100,5);
  check(mass.cast===495 && mass.inlet===525 && mass.output===525 && ill.heatG(-1,100,100,5)===null,'ML09 · сумма статей и проверка ввода');
  check(!ill.cutFrame(7,1).includes('M7 → M8') && ill.cutFrame(7,2).includes('M7 → M8'),'ML07 · нет обхода подтверждения');

// ILL-08. Проверка всех состояний, включая невидимые на экране при печати.
  for(const [n,names] of [[2, ["Чушка", "Покупной лом", "Оборот"]], [4, ["Три печи"]], [5, ["Пример", "Калькулятор M4"]]]){
    const paper=ill.printCut(n),seen=new Set(ids(paper));
    check(seen.size===ids(paper).length && (paper.match(/class="iPair"/g)||[]).length===names.length,`ILL-08 · ${n} · печать`);
    names.forEach((name,i)=>{
      const s=ill.cutFrame(n,i);
      check(s.includes(name) && paper.includes(name) && (s.match(/role="img"/g)||[]).length>=2,`ILL-08 · ${n} · ${name}`);
      check(ids(s).every(id=>!seen.has(id)) && [...s.matchAll(/url\(#([^)]+)\)/g)].every(m=>ids(s).includes(m[1])),`ILL-08 · ${n} · локальные заливки`);
      check(!/NaN|Infinity|undefined/.test(s+paper) && paper.includes('Проверка'),`ILL-08 · ${n} · геометрия и пояснения`);
    });
  }
  const energy=ill.energy8(20,690,55);
  check(Math.abs(energy.q-1069.4)<1e-8 && energy.theory.toFixed(3)==='0.297' && energy.input.toFixed(3)==='0.540','ML05 · на 1 кг');
  check(ill.energy8(20,650,55).stages[2]<0 && !ill.energy8(20,650,0) && !ill.energy8(NaN,690,60),'ML05 · поправка и ошибки');
  check(['Ч-01','Л-02','О-03'].every((code,i)=>ill.cutFrame(2,i).includes(code)&&ill.cutFrame(6,i).includes(code)),'ML02 · связь с M5');

}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
