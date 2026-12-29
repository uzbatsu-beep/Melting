"""GA-01/02/03/04/07/08. Run python tests/navigation.py with Playwright and Chromium installed."""
import os
import re
from pathlib import Path


def contrast(rgb, bg):
    def luminance(values):
        def linear(x):
            c = int(x) / 255
            return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
        return sum(w * linear(c) for w, c in zip((.2126, .7152, .0722), values))
    a, b = sorted([luminance(rgb), luminance(bg)])
    return (b + .05) / (a + .05)


def check_readability(page, part):
    page.set_viewport_size({"width": 320, "height": 880})
    for light in (True, False):
        page.evaluate("v => document.body.classList.toggle('light', v)", light)
        page.evaluate("() => Promise.all(document.querySelector('.ptab.on').getAnimations({subtree:true}).map(a => a.finished.catch(() => {})))")
        ink, gradient = page.evaluate("""() => {
            const tab = document.querySelector('.ptab.on');
            return [getComputedStyle(tab.querySelector('.n')).color, getComputedStyle(tab).backgroundImage];
        }""")
        pattern = r"rgb[(]([0-9]+), *([0-9]+), *([0-9]+)[)]"
        stops = re.findall(pattern, gradient)
        assert len(stops) == 2, gradient
        for stop in stops:
            ratio = contrast(re.fullmatch(pattern, ink).groups(), stop)
            assert ratio >= 4.5, (part, light, ink, stop, ratio)

    # Test enlarged text independently from the viewport size.
    page.evaluate("""() => {
        document.documentElement.style.fontSize = '20px';
        document.querySelectorAll('#main .iData').forEach(d => d.open = true);
    }""")
    page.wait_for_function("""() => {
        const minimum = parseFloat(getComputedStyle(document.documentElement).fontSize) * .875;
        return [...document.querySelectorAll('#main .iView svg text')].every(t => {
            if (!t.getBoundingClientRect().width) return true;
            const m = t.getScreenCTM();
            return parseFloat(getComputedStyle(t).fontSize) * Math.hypot(m.a, m.b) >= minimum - .001;
        });
    }""", timeout=5000)
    assert page.evaluate("""() => [...document.querySelectorAll('#main .iFrame, #main .iData')]
        .every(f => f.scrollWidth <= f.clientWidth + 1)"""), part
    page.evaluate("""() => {
        document.querySelectorAll('#main .iData').forEach(d => d.open = false);
        document.documentElement.style.removeProperty('font-size');
    }""")


def check_heatcalc(page, width, light):
    states = page.evaluate("""() => {
        const root = document.querySelector('[data-widget="heatcalc"]');
        const input = root.querySelector("#hcE");
        const status = root.querySelector("#hcB");
        const grid = root.querySelector(".w-outs");
        const cards = [...grid.querySelectorAll(".w-out")];
        const rect = el => el.getBoundingClientRect();
        return ["55", "", "55"].map(value => {
            input.value = value;
            input.dispatchEvent(new Event("input", {bubbles: true}));
            return {
                heights: cards.map(el => rect(el).height),
                values: cards.map(el => el.querySelector(".v").textContent.trim()),
                above: rect(status).height > 0 && rect(status).bottom <= rect(grid).top,
                fits: [document.documentElement, status, grid, ...cards].every(
                    el => el.scrollWidth <= el.clientWidth + 1)
            };
        });
    }""")
    before, blank, restored = states
    assert all(s["above"] and s["fits"] for s in states), (width, light, states)
    assert before == restored and "—" not in before["values"], (width, light, states)
    assert blank["values"] == ["—"] * 5, (width, light, states)
    assert min(blank["heights"]) > 0 and blank["heights"] == before["heights"], (width, light, states)


def check_navigation(page, html):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    url = html.resolve().as_uri()
    for part, module in enumerate(MODULES, 1):
        page.set_viewport_size({"width": 360, "height": 800})
        page.goto(f"{url}#p{part}-{module}", wait_until="load")
        page.locator(f'button[data-part-btn="{part}"].on').wait_for()
        page.evaluate("() => document.fonts.ready.then(() => true)")
        for width in (320, 360, 390, 680, 681, 720, 768, 1440):
            page.set_viewport_size({"width": width, "height": 800 if width < 680 else 1024})
            for light in (False, True):
                page.evaluate("light => document.body.classList.toggle('light', light)", light)
                page.wait_for_function("""([width, module]) => {
                  const header = document.querySelector("header").getBoundingClientRect();
                  const title = document.querySelector("#" + module + " h2").getBoundingClientRect();
                  const offset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--head"));
                  return innerWidth === width && Math.abs(header.height - offset) < 1 &&
                    title.top >= header.bottom && title.top < innerHeight;
                }""", arg=[width, module], timeout=5000)
                issues = page.evaluate("""() => {
                  const right = document.documentElement.clientWidth;
                  const header = document.querySelector("header").getBoundingClientRect();
                  const buttons = [...document.querySelectorAll("header button")].filter(b => b.offsetWidth);
                  const bad = buttons.filter((b,i) => {
                    const r = b.getBoundingClientRect();
                    const overlaps = buttons.slice(0,i).some(other => {
                      const o = other.getBoundingClientRect();
                      return o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top;
                    });
                    return overlaps || r.left < 0 || r.right > right + .5 || r.bottom > header.bottom ||
                      r.top < 0 || r.height < 44 || r.width < 44 || b.scrollWidth > b.clientWidth + 1;
                  }).map(b => b.id || b.dataset.partBtn);
                  if (buttons.filter(b => b.dataset.partBtn).length !== 4) bad.push("parts");
                  for (const number of document.querySelectorAll(".ptab .n")) {
                    const range = document.createRange();
                    range.selectNodeContents(number);
                    if (range.getClientRects().length !== 1) bad.push("number wraps");
                  }
                  return bad;
                }""")
                assert not issues, (part, width, light, issues)
                if part == 1:
                    check_heatcalc(page, width, light)
        check_readability(page, part)
    page.set_viewport_size({"width": 360, "height": 800})
    toc = page.locator("#tocBtn")
    toc.wait_for()
    assert toc.get_attribute("aria-controls") == "sidebar"
    assert "Оглавление" in toc.get_attribute("aria-label")
    tabs = page.locator("#partTabs button")
    tabs.first.focus()
    for key, i in [("ArrowDown", 2), ("ArrowUp", 0), ("ArrowLeft", 3), ("Home", 0),
                   ("End", 3), ("ArrowRight", 0), ("ArrowRight", 1)]:
        page.keyboard.press(key)
        assert tabs.nth(i).evaluate("b => b === document.activeElement"), key
    page.keyboard.press("Enter")
    assert tabs.nth(1).get_attribute("aria-current") == "page"
    assert tabs.nth(1).evaluate("b => b === document.activeElement")
    for action in ("Escape", "backdrop", "toggle", "link"):
        toc.press("Space")
        assert toc.get_attribute("aria-expanded") == "true"
        page.wait_for_function("document.querySelector('#sidebar').contains(document.activeElement)")
        if action == "Escape":
            page.keyboard.press("Escape")
        elif action == "backdrop":
            page.locator("#scrim").click(position={"x": 340, "y": 300})
        elif action == "toggle":
            toc.click()
        else:
            link = page.locator('#sideNav a[data-go*="|m"]').first
            href = link.get_attribute("href")
            link.click()
            assert page.url.endswith(href)
        assert toc.get_attribute("aria-expanded") == "false"
        assert toc.evaluate("b => b === document.activeElement")
        assert page.locator("#sidebar").evaluate("el => el.hasAttribute('inert')")
    page.evaluate('document.querySelector("header").style.paddingTop = "24px"')
    page.wait_for_function("""() => Math.abs(document.querySelector("header").getBoundingClientRect().height -
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--head"))) < 1""")
    assert not errors, errors


MODULES = ["m3", "m7", "m11", "m15"]

if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            page = browser.new_page(offline=True, reduced_motion="reduce")
            check_navigation(page, Path(__file__).resolve().parents[1] / "MetalMelting.html")
            print("PASS GA-01/02/03/04/07/08")
        finally:
            browser.close()
