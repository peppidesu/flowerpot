#!/usr/bin/env node
// Drives TWO headless Chromium pages in the same room against a running server and takes screenshots.
//   BASE=http://127.0.0.1:3001 CHROMIUM=$(which chromium) PW_DIR=/path/with/node_modules/playwright-core \
//     node scripts/browser-e2e.mjs [outDir]
// playwright-core is not a repo dependency: `npm i playwright-core` somewhere and point PW_DIR at that directory.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:3001";
const OUT = process.argv[2] || "docs/screenshots";
const require = createRequire((process.env.PW_DIR || process.cwd()) + "/");
const { chromium } = require("playwright-core");
mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  ok   " : "  FAIL ") + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const room = "browser-" + Math.random().toString(36).slice(2, 7);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "chromium", args: ["--no-sandbox"] });
async function page(name) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((n) => localStorage.setItem("flowerpot:name", n), name);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => { fail++; console.log("  FAIL pageerror", name, e.message); });
  p.on("console", (m) => { if (m.type() === "error") console.log("  console.error", name, m.text()); });
  await p.goto(`${BASE}/r/${room}`);
  await p.waitForSelector(".stage");
  return p;
}
const A = await page("Alice"), B = await page("Bob");
await sleep(800);
console.log("room", room);

async function plant(p, kind, text) {
  await p.click(`.kindBtn.${kind}`);
  await p.fill("textarea", text);
  await p.click("button.plantBtnBig");
}
const plantCount = (p) => p.locator(".plantBtn").count();

console.log("\n[cursor]");
const box = await A.locator(".stage").boundingBox();
for (let i = 0; i <= 20; i++) { await A.mouse.move(box.x + box.width * (0.2 + i * 0.02), box.y + box.height * (0.3 + i * 0.01)); await sleep(30); }
await sleep(500);
const cursorInfo = await B.evaluate(() => [...document.querySelectorAll(".cursor")].map((c) => ({ tag: c.textContent, t: c.style.transform || getComputedStyle(c).transform })));
console.log("  B sees cursors:", JSON.stringify(cursorInfo));
ok(cursorInfo.some((c) => c.tag.includes("Alice")), "B shows a cursor tagged Alice after A moved");
const pos1 = cursorInfo.find((c) => c.tag.includes("Alice"))?.t;
for (let i = 0; i <= 10; i++) { await A.mouse.move(box.x + box.width * (0.7 - i * 0.02), box.y + box.height * 0.6); await sleep(30); }
await sleep(600);
const pos2 = await B.evaluate(() => [...document.querySelectorAll(".cursor")].find((c) => c.textContent.includes("Alice"))?.style.transform);
ok(pos1 !== pos2, `B's cursor for Alice moved (${pos1} -> ${pos2})`);
await B.screenshot({ path: `${OUT}/cursor-in-B.png` });

console.log("\n[plant A -> B]");
await plant(A, "flower", "Great teamwork on the release!");
await B.waitForFunction(() => document.querySelectorAll(".plantBtn").length >= 1, null, { timeout: 8000 });
ok((await plantCount(B)) === 1 && (await plantCount(A)) === 1, "plant appears in both A and B");
const label = await B.locator(".plantBtn").first().getAttribute("aria-label");
console.log("  aria-label:", label);

console.log("\n[lock + water]");
await sleep(2500); // let the grow-in animation finish so the plant is clickable
// A is the owner (first in the room): watering only opens once A locks the board
ok((await B.locator(".lockBtn").count()) === 0 && (await A.locator(".lockBtn").count()) === 1, "only A (owner) has the Lock button");
await A.click(".lockBtn");
await B.waitForSelector(".retroBar.locked", { timeout: 4000 }).then(() => ok(true, "B sees the board locked"), () => ok(false, "B sees the board locked"));
ok((await B.locator("textarea[disabled]").count()) === 1, "B's composer is disabled while locked");
await B.locator(".plantBtn").first().click({ force: true });
await sleep(600);
const wA = await A.locator(".plantBtn").first().getAttribute("aria-label");
console.log("  A aria-label after B watered:", wA);
ok(/1 water/.test(wA), "A sees water count update from B");
ok(/0\/1|0 \/1/.test((await B.textContent(".budget")).replace(/\s+/g, " ")) || /0 ?\/ ?1 left/.test((await B.textContent(".budget")).replace(/\s+/g, " ")), "B's water budget shows 0/1 left");
await A.locator(".plantBtn").first().click({ force: true });
await sleep(500);
ok(/own note/.test((await A.textContent(".toast").catch(() => "")) ?? ""), "A can't water their own note");
await A.locator(".retroBar .btn.small", { hasText: "Unlock" }).click(); // re-open the board for the rest of the run
await sleep(600);
ok((await B.locator(".retroBar.locked").count()) === 0, "board re-opened");

console.log("\n[reaction]");
await A.click('button[aria-label="Love it"]');
await B.waitForSelector(".reactEmoji svg", { timeout: 4000 }).then(() => ok(true, "B shows floating reaction"), () => ok(false, "B shows floating reaction"));

console.log("\n[typing]");
await A.click(".kindBtn.weed");
await A.fill("textarea", "typing something");
await sleep(500);
const chip = await B.locator(".typingList").innerText();
console.log("  B typing list:", JSON.stringify(chip));
ok(/Alice/.test(chip), "B shows Alice is planting");
await A.fill("textarea", "");

console.log("\n[12 varied notes]");
const notes = [
  ["flower", "Great teamwork on the release!"], // already planted; skipped below
  ["weed", "The deploy pipeline is flaky and slow"],
  ["seed", "We should pair-program with customers"],
  ["flower", "Loved the demo, the customers were thrilled"],
  ["weed", "Too many meetings that could have been emails"],
  ["seed", "What if we let users vote on the roadmap?"],
  ["flower", "Sam helped me debug at 6pm, huge thanks"],
  ["weed", "Flaky tests blocked three merges this week"],
  ["seed", "Add a dark mode and a keyboard shortcut palette"],
  ["flower", "The new onboarding doc is fantastic"],
  ["weed", "Unclear priorities, we changed direction twice"],
  ["seed", "Run a monthly hack day for tiny experiments"],
];
for (let i = 1; i < notes.length; i++) {
  const p = i % 2 ? B : A; // alternate so neither hits the 3-per-10s limit
  await plant(p, notes[i][0], notes[i][1]);
  await sleep(2300);
  if (i === 3) await A.screenshot({ path: `${OUT}/garden-4-plants.png` });
}
await sleep(2500);
const nA = await plantCount(A), nB = await plantCount(B);
ok(nA === 12 && nB === 12, `both pages show 12 plants (A=${nA}, B=${nB})`);
await A.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
await sleep(600);
await A.screenshot({ path: `${OUT}/garden-12.png` });
await B.screenshot({ path: `${OUT}/garden-12-B.png` });
await A.locator(".plantBtn").nth(4).hover({ force: true });
await sleep(500);
await A.screenshot({ path: `${OUT}/hover-card.png` });

const page3 = await browser.newContext({ viewport: { width: 390, height: 800 } });
await page3.addInitScript(() => localStorage.setItem("flowerpot:name", "Phone"));
const M = await page3.newPage();
await M.goto(`${BASE}/r/${room}`); await M.waitForSelector(".plantBtn"); await sleep(1500);
await M.screenshot({ path: `${OUT}/mobile.png`, fullPage: true });
const G = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
await G.goto(`${BASE}/#/gallery`); await sleep(1500);
await G.screenshot({ path: `${OUT}/gallery.png` });
const L = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
await L.goto(BASE); await sleep(1000);
await L.screenshot({ path: `${OUT}/landing.png` });

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
