import verifyIllustrations from "./illustrations.mjs";
// DOM smoke test (dev-only, requires jsdom: npm install). Run: node tests/dom_smoke.mjs
// Not part of the runtime; the single-file app itself has no dependencies beyond Google Fonts.
import { JSDOM, VirtualConsole } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errors.push("jsdomError: " + (e.detail?.stack || e.message)));
vc.on("error", m => errors.push("console.error: " + m));

const htmlPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "MetalMelting.html");
const html = fs.readFileSync(htmlPath, "utf8");
const dom = new JSDOM(html, {
  url: "https://example.test/melt",
  runScripts: "dangerously",
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} };
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = function () {};
    window.matchMedia = q => ({ matches: q === "(max-width:1100px)", media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    window.requestAnimationFrame = cb => setTimeout(cb, 0);
  }
});
const { window } = dom;
const { document } = window;
await new Promise(r => setTimeout(r, 300));

let pass = 0, fail = 0;
const t = (name, cond, extra = "") => { if (cond) { pass++; console.log("ok:", name); } else { fail++; console.log("FAIL:", name, extra); } };
const txt = sel => document.querySelector(sel)?.textContent || "";
const setv = (sel, v) => { const el = document.querySelector(sel); if (el) { el.value = v; el.dispatchEvent(new window.Event("input", { bubbles: true })); } return !!el; };
const setClick = sel => { const el = document.querySelector(sel); if (el) el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); return !!el; };
const goPart = async pid => { setClick(`[data-part-btn="${pid}"]`); await new Promise(r => setTimeout(r, 150)); };

t("part1 rendered modules", document.querySelectorAll(".module").length >= 6, String(document.querySelectorAll(".module").length));
t("part1 title", document.body.textContent.includes("Расплав алюминия"));
t("furnaces named", document.body.textContent.includes("Marconi MTX300") && document.body.textContent.includes("Marconi MTX4-5002B") && document.body.textContent.includes("Fergal RRS-20"));
t("furnaces passport gap badge", txt('[data-widget="furnaces"]').includes("не внесены"), txt('[data-widget="furnaces"]').slice(0, 120));
{
  const tabs = [...document.querySelectorAll('[data-widget="furnaces"] .tab')];
  t("furnaces tabs x3", tabs.length === 3, String(tabs.length));
  const fergal = tabs.find(b => b.textContent.includes("Fergal"));
  if (fergal) fergal.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  t("furnaces Fergal tab", txt('[data-widget="furnaces"]').includes("Ёмкость и рабочая загрузка"), txt('[data-widget="furnaces"]').slice(0, 200));
  // furnaces -> heatcalc linkage + gas mode test
  setv("#fuCap", "500"); setv("#fuPow", "25"); setv("#fuEta", "52"); setv("#fuMode", "gas_m3");
  setClick("#fuSend");
  await new Promise(r => setTimeout(r, 80));
  t("furnaces -> heatcalc gas mode linkage", document.querySelector("#hcMode")?.value === "gas_m3" && txt("#hcAct").includes("нм³ газа") && document.querySelectorAll("#hcBar .eseg").length === 4, txt("#hcAct"));
  setClick("#hcCopy");
  for (let i = 0; i < 20 && !txt("#hcCopy").includes("Скопировано"); i++) await new Promise(r => setTimeout(r, 25));
  t("heatcalc copy log confirms", txt("#hcCopy").includes("Скопировано"), txt("#hcCopy"));
  // P1 ML-M34: the second furnace has no local efficiency, not the first one's.
  await goPart(1);
  const other = [...document.querySelectorAll('[data-widget="furnaces"] .tab')].find(b => b.textContent.includes("MTX4"));
  other.click();
  setv("#fuCap", "200"); setv("#fuPow", "75"); setv("#fuEta", "");
  setClick("#fuSend");
  await new Promise(r => setTimeout(r, 80));
  const fieldError = id => {
    const input = document.getElementById(id);
    const message = document.getElementById(input.getAttribute("aria-describedby"));
    return input.getAttribute("aria-invalid") === "true" && message?.closest("#hcB") && message.textContent;
  };
  const cleared = id => {
    const input = document.getElementById(id);
    return !input.hasAttribute("aria-invalid") && !input.hasAttribute("aria-describedby") &&
      !document.getElementById(id + "Error");
  };
  t("GA-07 M3 transfer keeps label and specific error", document.querySelector("label[for=hcE]") &&
    fieldError("hcE")?.includes("КПД") && document.querySelector("#hcB").children.length === 1);
  t("GA-07 live status independent of cards", document.querySelector('#hcB[role=status] + .w-outs') &&
    document.querySelectorAll('[data-widget=heatcalc] .w-outs > .w-out').length === 5);
  t("ML-M34 blank second furnace efficiency clears stale calculation", document.querySelector("#hcE")?.value === "" && txt("#hcTime").includes("—") && txt("#hcAct").includes("—") && !document.querySelectorAll("#hcBar .eseg").length && txt("#hcB").includes("КПД"));
  await goPart(2); await goPart(1);
  t("ML-M34 blank efficiency survives navigation", document.querySelector("#hcE")?.value === "" && txt("#hcTime").includes("—"));
  setv("#hcE","60");
  t("ML-M34 explicit efficiency enables computation", !txt("#hcTime").includes("—"));
  t("GA-07 valid after navigation", cleared("hcE") && !document.querySelector("#hcCopy").disabled);
  for (const eta of ["", "9", "96"]) {
    setv("#hcE", eta);
    t("GA-07 invalid efficiency " + (eta || "blank"), fieldError("hcE")?.includes("10 до 95") &&
      ["hcPer", "hcTh", "hcAct", "hcSpec", "hcTime"].every(id => txt("#" + id) === "—") &&
      !txt("#hcLeg") && !document.querySelector("#hcBar .eseg") && document.querySelector("#hcCopy").disabled);
  }
  setv("#hcM","0");
  t("GA-07 separate descriptions", fieldError("hcM")?.includes("массу") && fieldError("hcE")?.includes("КПД"));
  setv("#hcE","10");
  t("GA-07 keep remaining error", cleared("hcE") && fieldError("hcM") && txt("#hcTime") === "—");
  setv("#hcM","200");
  for (const eta of ["10", "95"]) {
    setv("#hcE", eta);
    t("GA-07 inclusive efficiency " + eta, cleared("hcE") && cleared("hcM") && txt("#hcTime") !== "—" &&
      document.querySelectorAll("#hcBar .eseg").length === 4 && !document.querySelector("#hcCopy").disabled);
  }
  setv("#hcE","");
  setClick('[data-hp="gas_m3|52"]');
  t("GA-07 preset restores gas calculation", cleared("hcE") && txt("#hcAct").includes("нм³ газа"));
  setv("#hcP","0");
  t("GA-07 gas flow error", fieldError("hcP")?.includes("расход газа") && cleared("hcE"));
  // restore default elec 300 kg / 75 kW / 55% for standard checks
  setClick("#fuClr");
  setv("#hcMode", "elec"); setv("#hcM", "300"); setv("#hcP", "75"); setv("#hcE", "55");
}
t("heatcalc default 89,1 kWh", txt("#hcTh").includes("89,1"), txt("#hcTh"));
t("heatcalc actual 162,0 kWh", txt("#hcAct").includes("162,0"), txt("#hcAct"));
t("heatcalc default time 2,16", txt("#hcTime").includes("2,16"), txt("#hcTime"));
setv("#hcTp", "730");
t("heatcalc overheat badge", txt("#hcB").includes("выше учебного окна"), txt("#hcB"));
setv("#hcTp", "650");
t("heatcalc allows 650 C HPDC dosing", txt("#hcB").includes("650–659") && !txt("#hcTh").includes("—"), txt("#hcB") + " / " + txt("#hcTh"));
setv("#hcTp", "690"); setv("#hcM", "300");
await new Promise(r => setTimeout(r, 350));
t("WS persist debounce writes mm-ws-v1", (() => { try { return JSON.parse(window.localStorage.getItem("mm-ws-v1") || "{}").hcM === 300; } catch { return false; } })());

for (const pid of [2, 3, 4, 1]) {
  await goPart(pid);
  t(`part ${pid} modules rendered`, document.querySelectorAll(".module").length >= 5, String(document.querySelectorAll(".module").length));
  t(`part ${pid} no NaN`, !document.querySelector("#main").innerHTML.includes(">NaN<"));
}

// part 2: charge + returnslimit + scrapcheck
await goPart(2);
t("charge Si 9,76", txt("#chSi").includes("9,76"), txt("#chSi"));
t("charge Cu 2,90", txt("#chCu").includes("2,90"), txt("#chCu"));
t("charge Mg 0,214", txt("#chMg").includes("0,214"), txt("#chMg"));
t("charge Fe 0,64", txt("#chFe").includes("0,64"), txt("#chFe"));
t("charge SF 1,20", txt("#chSf").includes("1,20"), txt("#chSf"));
t("charge ligature 4,4", txt("#chAdd").includes("4,4"), txt("#chAdd"));
setClick("#chRec85");
t("charge recovery 85% increases ligature to 5,2", txt("#chAdd").includes("5,2"), txt("#chAdd"));
setClick("#chRec100");
{
  const alSel = document.querySelector("#chAlloy");
  if (alSel) { alSel.value = "ak12m2"; alSel.dispatchEvent(new window.Event("change", { bubbles: true })); }
  t("charge AK12M2 preset checks radiator window", txt("#chB").includes("АК12М2") && document.querySelector("#chTg")?.value === "0.1", txt("#chB") + " / " + document.querySelector("#chTg")?.value);
  if (alSel) { alSel.value = "sila36"; alSel.dispatchEvent(new window.Event("change", { bubbles: true })); }
  t("charge Silafont-36 preset flags Fe & dilution", txt("#chB").includes("Silafont-36") && !txt("#chDil").includes("не нужно"), txt("#chB") + " / " + txt("#chDil"));
  if (alSel) { alSel.value = "46000"; alSel.dispatchEvent(new window.Event("change", { bubbles: true })); }
}
setClick("#chCopy");
t("charge copy log confirms", txt("#chCopy").includes("Скопировано"), txt("#chCopy"));
t("returnslimit 51,7", txt("#rlF").includes("51,7"), txt("#rlF"));
setv("#rlV","1"); setv("#rlR","1.60"); setv("#rlT","0.90");
t("ML-M7 impossible interval has no valid drawing", txt("#rlF").includes("—") && txt("#rlMin").includes("—") && txt("#rlB").includes("допустимой доли нет") && !document.querySelector("#rlBar").children.length && !txt("#rlLeg"));
setv("#rlR","0.50");
t("ML-M7B reversed inequality gives interval 20–100%", txt("#rlMin").includes("20,0") && txt("#rlF").includes("100,0") && txt("#rlB").includes("от 20,0") && txt("#rlLeg").includes("80,0"));
setv("#rlR","1");
t("ML-M7 equal high Fe has no feasible mixture", txt("#rlB").includes("допустимой доли нет"));
setv("#rlT","1");
t("ML-M7 equal target permits any ratio", txt("#rlMin").includes("0,0") && txt("#rlF").includes("100,0"));
setv("#rlR","1.60");
t("ML-M7 virgin at target permits exactly zero returns", txt("#rlF").startsWith("0,0") && txt("#rlMin").startsWith("0,0") && txt("#rlLeg").includes("чушка 100,0"));
setv("#rlV","0.15"); setv("#rlT","0.90");
t("scrapcheck conditional default", txt("#scB").includes("условно"), txt("#scB"));
setv("#scZn", "yes");
t("scrapcheck Zn stop", txt("#scB").includes("стоп"), txt("#scB"));
setv("#scZn", "no");
setv("#chFe3", "5"); setv("#rlR", "2.5");
t("charge Fe recompute flags", txt("#chB").includes("Fe выше"), txt("#chB"));
setv("#chFe2", "");
t("charge empty input no NaN", !txt("#chFe").includes("NaN") && txt("#chFe").includes("—"), txt("#chFe"));
setv("#chFe2", "0.9");

// part 3: rpt + hydrogen + tempwindow
await goPart(3);
t("rpt DI default 3,0", txt("#rpDi").includes("3,0"), txt("#rpDi"));
setClick("#arToV");
t("rpt Archimedes updates rho_vac", document.querySelector("#rpV")?.value === "2.597" && txt("#rpDi").includes("3,1"), document.querySelector("#rpV")?.value + "/" + txt("#rpDi"));
setv("#rpV", "2.60");
t("hcheck default in orientir", txt("#hdB").includes("проба в ориентире"), txt("#hdB"));
setv("#hdH","0.10");
t("ML-M10 strict 0.10 boundary does not pass", !document.querySelector("#hdB .b-good") && !txt("#hdB").includes("серию можно вести"));
setv("#hdH","0.09");
t("ML-M10 0.09 control passes", !!document.querySelector("#hdB .b-good"));
setv("#hdH", "0.18");
t("hcheck high hydrogen stop", txt("#hdB").includes("выше ориентира"), txt("#hdB"));
setv("#hdCls", "gen"); setv("#hdH", "0.14");
t("hcheck general 0.14 strict warn", txt("#hdB").includes("выше строгого ориентира"), txt("#hdB"));
setv("#hdCls", "resp"); setv("#hdH", "0.09");
t("tempwindow superheat 95", txt("#twSup").includes("95"), txt("#twSup"));
setv("#twT", "730");
t("tempwindow overheat", txt("#twB").includes("выше 710"), txt("#twB"));

// part 4: defects + diagwiz + checklist + monitor + cpk + case + glossary
await goPart(4);
t("defects cards x18", document.querySelectorAll(".dcard").length === 18, String(document.querySelectorAll(".dcard").length));
t("defect cards have module links", document.querySelectorAll(".dcard a[data-go]").length === 18, String(document.querySelectorAll(".dcard a[data-go]").length));
{
  const tabs = [...document.querySelectorAll('[data-widget="diagwiz"] .tab')];
  const gas = tabs.find(b => b.textContent.includes("Поры и вздутия"));
  t("diagwiz step1 tab", !!gas);
  if (gas) gas.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  const sub = [...document.querySelectorAll('[data-widget="diagwiz"] .tab')].find(b => b.textContent.includes("Округлые поры"));
  t("diagwiz step2 tab", !!sub);
  if (sub) sub.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  t("diagwiz result gas porosity", txt('[data-widget="diagwiz"]').includes("Газовая пористость (водород)"), txt('[data-widget="diagwiz"]').slice(0, 200));
  const showBtn = [...document.querySelectorAll('[data-widget="diagwiz"] button')].find(b => b.textContent.includes("Показать карточку"));
  if (showBtn) showBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  t("diagwiz shows 1 card in catalog", document.querySelectorAll(".dcard").length === 1, String(document.querySelectorAll(".dcard").length));
  const reset = [...document.querySelectorAll('[data-widget="defects"] .mini-btn')].find(b => b.textContent.includes("Сбросить фильтр"));
  if (reset) reset.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
}
{
  const boxes = [...document.querySelectorAll('[data-widget="checklist"] input[type="checkbox"]')];
  t("checklist items x10", boxes.length === 10, String(boxes.length));
  boxes.forEach(b => { b.checked = true; b.dispatchEvent(new window.Event("change", { bubbles: true })); });
  t("checklist done", txt('[data-widget="checklist"]').includes("Запуск подтверждён"), txt('[data-widget="checklist"]').slice(0, 150));
}
t("monitor default 685", txt("#mnVal").includes("685"), txt("#mnVal"));
setv("#mnRange", "730");
t("monitor stop zone", txt("#mnZone").includes("ОСТАНОВКА"), txt("#mnZone"));
{
  const hTab = document.querySelector('#mnTabs [data-m="hydrogen"]');
  if (hTab) hTab.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const znom = document.querySelector("#mnScale .znom");
  t("monitor hydrogen nominal positioned at 30%", !!znom && Math.abs(parseFloat(znom.style.left) - 30) < 0.1, znom?.style?.left || "missing");
  const feTab = document.querySelector('#mnTabs [data-m="fe"]');
  if (feTab) feTab.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  setv("#mnNum", "1.35");
  t("monitor fe 1.35 stop zone & dash stop", txt("#mnZone").includes("ОСТАНОВКА") && txt("#mnDash").includes("СТОП"), txt("#mnZone") + " / " + txt("#mnDash"));
  setv("#mnNum", "0.6");
  const tTab = document.querySelector('#mnTabs [data-m="temp"]');
  if (tTab) tTab.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  setv("#mnNum", "685");
  t("monitor 4/4 GO dashboard", txt("#mnDash").includes("ДОПУСК В СЕРИЮ (4/4)"), txt("#mnDash"));
}
t("cpk defaults 1,39 & PPM + dashed sigma_all", txt("#pCp").includes("1,39") && txt("#pCpk").includes("1,39") && !!document.querySelector("#pChart path.cy") && txt("#pPpm").includes("31"), txt("#pCp") + "/" + txt("#pPpm"));
setClick("#cpPreMg");
t("cpk Mg preset updates LSL/USL", document.querySelector("#pL")?.value === "0.05" && document.querySelector("#pU")?.value === "0.55", document.querySelector("#pL")?.value);
setClick("#cpPreT");
setv("#pS", "0.1");
t("cpk narrow sigma peak rendered", (() => {
  const d = document.querySelector("#pChart path.ac")?.getAttribute("d") || "";
  const ys = [...d.matchAll(/,(\d+(?:\.\d+)?)/g)].map(m => parseFloat(m[1]));
  return ys.length > 100 && Math.min(...ys) < 70;
})());
setv("#pS", "6");
t("casecalc Cu 2,90 & SF 1,20", txt("#ccCu").includes("2,90") && txt("#ccSf").includes("1,20"), txt("#ccCu") + "/" + txt("#ccSf"));
t("casecalc energy 148,5", txt("#ccKwh").includes("148,5"), txt("#ccKwh"));
t("casecalc actual 270,1", txt("#ccAct").includes("270,1"), txt("#ccAct"));
t("casecalc time 3,60", txt("#ccTime").includes("3,60"), txt("#ccTime"));
t("casecalc ligature by probe 5,7", txt("#ccLig").includes("5,7"), txt("#ccLig"));
t("casecalc status badge ok", txt("#ccB").includes("в окнах"), txt("#ccB"));
setClick('[data-cc="ak12m2"]');
t("casecalc AK12M2 radiator scenario 11,90 / 2,13 / 0,80 / SF 1,34 / lig 0,0", txt("#ccSi").includes("11,90") && txt("#ccCu").includes("2,13") && txt("#ccFe").includes("0,80") && txt("#ccSf").includes("1,34") && txt("#ccLig").includes("0,0") && txt("#ccB").includes("АК12М2"), txt("#ccSi") + "/" + txt("#ccFe") + "/" + txt("#ccB"));
setClick('[data-cc="46000"]');
setClick("#ccCopy");
t("casecalc copy log confirms", txt("#ccCopy").includes("Скопировано"), txt("#ccCopy"));
{
  const inp = document.querySelector('[data-widget="glossary"] #glQ');
  t("glossary input present", !!inp);
  if (inp) { inp.value = "bifilm"; inp.dispatchEvent(new window.Event("input", { bubbles: true })); }
  t("glossary EN search bifilm 2/60", txt('[data-widget="glossary"]').includes("2 из 60"), txt('[data-widget="glossary"]').slice(-80));
  setClick("#glClear");
  t("glossary clear resets 60/60", txt('[data-widget="glossary"]').includes("60 из 60"), txt('[data-widget="glossary"]').slice(-80));
}

// global search modal (including RU layout KeyK, synonyms, snippets & same-part glossary sync on part 4)
document.dispatchEvent(new window.KeyboardEvent("keydown", { ctrlKey: true, code: "KeyK", key: "л", bubbles: true }));
await new Promise(r => setTimeout(r, 80));
t("Ctrl+K RU layout opens search modal", document.querySelector("#searchModal")?.hidden === false);
setv("#smInput", "sf шлам");
await new Promise(r => setTimeout(r, 80));
t("smart search chemical synonym + snippet highlight", txt("#smResults").includes("Найдено:") && !!document.querySelector("#smResults mark"), txt("#smResults").slice(0, 140));
setv("#smInput", "Бифильм");
await new Promise(r => setTimeout(r, 80));
const glHit = [...document.querySelectorAll(".sm-item")].find(b => b.textContent.includes("Термин"));
if (glHit) glHit.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await new Promise(r => setTimeout(r, 80));
t("same-part glossary sync updates filter", document.querySelector("#glQ")?.value === "Бифильм" && txt('[data-widget="glossary"]').includes("3 из 60"), document.querySelector("#glQ")?.value + "/" + txt('[data-widget="glossary"]').slice(-80));

await goPart(1);
{
  // mastery self-check tracker
  const qBtn = document.querySelector('[data-qz="m0:0:ok"]');
  if (qBtn) qBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  t("CONTROL mastery tracker updates sidebar & persists", txt("#sideQuiz").includes("1 / 51") && JSON.parse(window.localStorage.getItem("mm-quiz-v1") || "{}")["m0:0"] === "ok", txt("#sideQuiz"));
  const gl = document.querySelector("a.gloss-link");
  t("part1 has stemmed gloss-link", !!gl);
  if (gl) gl.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 60));
  t("gloss-link opens inline popover without leaving part 1", document.querySelector("#glPop")?.hidden === false && document.body.dataset.part === "1", document.body.dataset.part);
  setClick("#gpClose");
  t("inline popover closes cleanly", document.querySelector("#glPop")?.hidden === true);
}
setClick("#searchBtn");
await new Promise(r => setTimeout(r, 80));
t("search modal opened", document.querySelector("#searchModal")?.hidden === false);
setv("#smInput", "Fergal");
await new Promise(r => setTimeout(r, 80));
t("search finds Fergal", txt("#smResults").includes("Fergal") || txt("#smResults").includes("Печи"), txt("#smResults").slice(0, 200));
document.querySelector("#smCloseBtn")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));

// beforeprint / afterprint cycle + full 4-part print on part 4
await goPart(4);
window.dispatchEvent(new window.Event("beforeprint"));
t("beforeprint opens details", [...document.querySelectorAll("details.hint")].some(d => d.open));
window.dispatchEvent(new window.Event("afterprint"));
t("afterprint restores closed details", [...document.querySelectorAll("details.hint")].every(d => !d.open));
{
  window.print = () => {};
  setClick("#printAllBtn");
  t("printAll renders all 4 parts (17+ modules)", document.body.classList.contains("print-all") && document.querySelectorAll("#printAllHost .module").length >= 20, String(document.querySelectorAll("#printAllHost .module").length));
  window.dispatchEvent(new window.Event("afterprint"));
  t("afterprint cleans printAllHost", !document.body.classList.contains("print-all") && document.querySelector("#printAllHost")?.innerHTML === "");
}

{
// ILL-06. Выбор сохраняется после печати и перехода в другую часть.
  const cutsByPart={"3": [13], "4": [15]};
  const cutPart=async id=>{
    document.querySelector(`[data-part-btn="${id}"]`).click();
    await new Promise(resolve=>setTimeout(resolve,150));
  };
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const f=document.querySelector(`#main .iCut[data-fig="${n}"]`);
      const buttons=[...f.querySelectorAll('[data-cut]')];
      const count=Math.max(1,buttons.length);
      for(const b of buttons){
        b.focus();
        b.click();
        t('ILL-06 · выбор '+n+' · '+b.textContent,document.activeElement===b &&
          b.getAttribute('aria-pressed')==='true' && f.querySelector('.iSummary strong').textContent===b.textContent);
      }
      window.dispatchEvent(new window.Event("beforeprint"));
      t('ILL-06 · печать '+n,f.querySelectorAll('.iPrint .iPair').length===count);
      window.dispatchEvent(new window.Event("afterprint"));
      t('ILL-06 · возврат '+n,!f.querySelector('.iPrint svg') &&
        (!buttons.length || buttons[count-1].getAttribute('aria-pressed')==='true'));
    }
  }
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const options=document.querySelectorAll(`#main .iCut[data-fig="${n}"] [data-cut]`);
      if(options.length)t('ILL-06 · выбор после перехода '+n,options[options.length-1].getAttribute('aria-pressed')==='true');
    }
  }
}

{
// ILL-07. Выбор сохраняется после печати и перехода в другую часть.
  const cutsByPart={"1": [1, 3], "2": [6, 7, 8, 9], "3": [10, 14]};
  const cutPart=async id=>{
    document.querySelector(`[data-part-btn="${id}"]`).click();
    await new Promise(resolve=>setTimeout(resolve,150));
  };
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const f=document.querySelector(`#main .iGraph[data-fig="${n}"]`);
      const buttons=[...f.querySelectorAll('[data-cut]')];
      const count=Math.max(1,buttons.length);
      for(const b of buttons){
        b.focus();
        b.click();
        t('ILL-07 · выбор '+n+' · '+b.textContent,document.activeElement===b &&
          b.getAttribute('aria-pressed')==='true' && f.querySelector('.iSummary strong').textContent===b.textContent);
      }
      window.dispatchEvent(new window.Event("beforeprint"));
      t('ILL-07 · печать '+n,f.querySelectorAll('.iPrint .iPair').length===count);
      window.dispatchEvent(new window.Event("afterprint"));
      t('ILL-07 · возврат '+n,!f.querySelector('.iPrint svg') &&
        (!buttons.length || buttons[count-1].getAttribute('aria-pressed')==='true'));
    }
  }
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const options=document.querySelectorAll(`#main .iGraph[data-fig="${n}"] [data-cut]`);
      if(options.length)t('ILL-07 · выбор после перехода '+n,options[options.length-1].getAttribute('aria-pressed')==='true');
    }
  }
}

{
// ILL-08. Выбор сохраняется после печати и перехода в другую часть.
  const cutsByPart={"1": [2, 4, 5]};
  const cutPart=async id=>{
    document.querySelector(`[data-part-btn="${id}"]`).click();
    await new Promise(resolve=>setTimeout(resolve,150));
  };
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const f=document.querySelector(`#main .iGraph[data-fig="${n}"]`);
      const buttons=[...f.querySelectorAll('[data-cut]')];
      const count=Math.max(1,buttons.length);
      for(const b of buttons){
        b.focus();
        b.click();
        t('ILL-08 · выбор '+n+' · '+b.textContent,document.activeElement===b &&
          b.getAttribute('aria-pressed')==='true' && f.querySelector('.iSummary strong').textContent===b.textContent);
      }
      window.dispatchEvent(new window.Event("beforeprint"));
      t('ILL-08 · печать '+n,f.querySelectorAll('.iPrint .iPair').length===count);
      window.dispatchEvent(new window.Event("afterprint"));
      t('ILL-08 · возврат '+n,!f.querySelector('.iPrint svg') &&
        (!buttons.length || buttons[count-1].getAttribute('aria-pressed')==='true'));
    }
  }
  for(const [part,numbers] of Object.entries(cutsByPart)){
    await cutPart(part);
    for(const n of numbers){
      const options=document.querySelectorAll(`#main .iGraph[data-fig="${n}"] [data-cut]`);
      if(options.length)t('ILL-08 · выбор после перехода '+n,options[options.length-1].getAttribute('aria-pressed')==='true');
    }
  }
}

{
  document.querySelector('[data-part-btn="1"]').click();
  await new Promise(resolve=>setTimeout(resolve,150));
  const f=document.querySelector('[data-ill="ML05"]');
  f.querySelector('[data-cut="1"]').click();
  setv('#hcT0','20'); setv('#hcTp','690'); setv('#hcP','75'); setv('#hcM','300');
  for(const eff of ['55','60','','55']){
    setv('#hcE',eff);
    const chart=f.querySelector('.iArt').textContent;
    const values=f.querySelector('.iData dl').textContent;
    t('GA-03 · ML05 · КПД '+eff,eff ? values.includes('КПД'+eff+' %') : values.includes('Нет расчёта')&&!values.includes('кВт'));
    t('ML05 · КПД '+eff,eff ? Math.abs(f.cutModel.input-1069.4/36/Number(eff))<1e-8 && chart.includes('0,297') : !f.cutModel && chart.includes('Нет расчёта'));
  }
}

t("ILL-09 · modules, links, widgets and print", await verifyIllustrations(document) === 16);

// GA-01/02/08. The media query above emulates the collapsible table of contents.
{
  const find = selector => document.querySelector(selector);
  const toc = find("#tocBtn"), sidebar = find("#sidebar");
  const key = (element, value) => element.dispatchEvent(new window.KeyboardEvent("keydown", {
    key: value, bubbles: true, cancelable: true
  }));
  const tabs = Array.from(document.querySelectorAll("#partTabs [data-part-btn]"));
  const folded = () => !document.body.classList.contains("toc-open") &&
    sidebar.hasAttribute("inert") && toc.getAttribute("aria-expanded") === "false";
  t("GA-08 · named disclosure", folded() && toc.getAttribute("aria-label")?.includes("Оглавление") &&
    toc.getAttribute("aria-controls") === sidebar.id);
  tabs[0].focus();
  for (const [code, index] of [["ArrowLeft", 3], ["ArrowRight", 0], ["End", 3], ["Home", 0]]) {
    key(document.activeElement, code);
    t("GA-01 · " + code, document.activeElement === tabs[index]);
  }
  for (const [index, tab] of tabs.entries()) {
    tab.focus();
    tab.click();
    t("GA-01 · part " + (index + 1), document.activeElement === tab &&
      tab.matches('.on[aria-current="page"]') && document.querySelectorAll("#partTabs [aria-current]").length === 1);
  }
  for (const action of ["Escape", "scrim", "toggle", "link"]) {
    toc.focus();
    toc.click();
    t("GA-08 · open before " + action, !sidebar.hasAttribute("inert") &&
      toc.getAttribute("aria-expanded") === "true" && sidebar.contains(document.activeElement));
    if (action === "Escape") key(document.activeElement, "Escape");
    if (action === "scrim") find("#scrim").click();
    if (action === "toggle") toc.click();
    if (action === "link") {
      const link = find('#sideNav a[data-go*="|m"]');
      link.click();
      t("GA-02 · module address", window.location.hash === link.getAttribute("href"));
    }
    t("GA-08 · " + action + " closes and restores focus", folded() && document.activeElement === toc);
  }
}

t("console clean", errors.length === 0, errors.join(" | ").slice(0, 600));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
