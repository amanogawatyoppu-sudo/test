// ストーリーモードの動作テスト（ブラウザ）。実行: node tests/story.smoke.mjs
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import assert from "node:assert";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require(execSync("npm root -g").toString().trim() + "/playwright")); }

const port = 8700 + Math.floor(Math.random() * 200);
const server = spawn("python3", ["-m", "http.server", String(port)], { cwd: new URL("..", import.meta.url).pathname, stdio: "ignore" });
await new Promise(r => setTimeout(r, 800));
const url = `http://localhost:${port}/`;
const browser = await chromium.launch();
let failed = 0;
async function check(name, fn) {
  const page = await browser.newPage({ locale: "ja-JP" });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  try {
    await page.goto(url); await page.waitForTimeout(500);
    await page.evaluate(() => { try { closeHowTo(); } catch (e) {} });
    await fn(page);
    assert.deepStrictEqual(errors, [], "page errors");
    console.log("ok   " + name);
  } catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message.split("\n")[0]); }
  await page.close();
}
const clearStory = (page) => page.evaluate(() => {
  window.startStoryStage = () => {};
  for (const id of StoryCore.stageOrder(STORY_CHAPTERS)) {
    StoryUI.playStage(id);
    document.getElementById("storyDlg").classList.remove("open");
    StoryUI.onStageEnd({ grade: "A", rate: 0.9 });
    // 会話を最後まで進める（好みの選択は最初の選択肢）
    for (let k = 0; k < 50 && document.getElementById("storyDlg").classList.contains("open"); k++) {
      const c = document.querySelector("#storyDlg .sdChoices button");
      if (c) c.click(); else document.querySelector("#storyDlg .sdSkip").click();
    }
  }
});
const hidden = (page, sel) => page.evaluate(s => { const el = document.querySelector(s); return !el || el.offsetParent === null || getComputedStyle(el).display === "none"; }, sel);

await check("title has story button", async (page) => {
  assert.ok(await page.evaluate(() => !!document.getElementById("tsStoryBtn")));
});
await check("gacha and collection locked on fresh storage", async (page) => {
  await page.evaluate(() => { profile = { coins: 0, chars: {}, selected: "", plays: 0 }; switchScreen("mypage"); renderMyPage(); });
  assert.strictEqual(await page.evaluate(() => storyGachaUnlocked()), false);
  assert.ok(await hidden(page, "#gacha1Btn"), "gacha button visible");
  assert.ok(await hidden(page, "#mpCollection"), "collection visible");
  assert.ok(await page.evaluate(() => document.getElementById("mpStoryLock").textContent.includes("福井めぐり")));
});
await check("pullGacha does nothing while locked", async (page) => {
  const called = await page.evaluate(async () => { profile = { coins: 999, chars: {} }; let n = 0; const orig = playerAction; playerAction = async () => { n++; return null; }; await pullGacha(1); playerAction = orig; return n; });
  assert.strictEqual(called, 0);
});
await check("clearing the story (logged out) unlocks gacha and shows guide link", async (page) => {
  await clearStory(page);
  assert.strictEqual(await page.evaluate(() => storyGachaUnlocked()), true);
  const href = await page.evaluate(() => document.getElementById("stGuideLink") && document.getElementById("stGuideLink").href);
  assert.strictEqual(href, await page.evaluate(() => STORY_GUIDE_URL));
  assert.ok(await page.evaluate(() => StoryCore.tasteTypeId(StorySave.load().prefs) === "thin_mild"));
  await page.evaluate(() => { profile = { coins: 0, chars: {}, selected: "", plays: 0 }; switchScreen("mypage"); renderMyPage(); });
  assert.ok(!(await hidden(page, "#gacha1Btn")), "gacha still hidden after clear");
});
await check("chapter-end quiz checks answers and shows the score", async (page) => {
  const texts = await page.evaluate(() => {
    window.startStoryStage = () => {};
    let st = StorySave.load(); st = StoryCore.recordClear(st, "1-1", 0.9, "A").state; st = StoryCore.recordClear(st, "1-2", 0.9, "A").state; StorySave.save(st);
    const quiz = STORY_CHAPTERS[0].stages[2].quiz;
    StoryUI.playStage("1-3");
    document.getElementById("storyDlg").classList.remove("open");
    StoryUI.onStageEnd({ grade: "A", rate: 0.9 });
    const seen = []; let qi = 0;
    for (let k = 0; k < 40 && document.getElementById("storyDlg").classList.contains("open"); k++) {
      const btns = [...document.querySelectorAll("#storyDlg .sdChoices button")];
      seen.push(document.querySelector("#storyDlg .sdText").textContent);
      if (btns.length) {
        // 1問目は正解、2問目はわざと間違える
        const want = quiz.qs[qi].a[0].ja;
        const b = qi === 0 ? btns.find(x => x.textContent === want) : btns.find(x => x.textContent !== want);
        qi++; b.click();
      } else document.querySelector("#storyDlg .sdBox").click();
    }
    return seen;
  });
  assert.ok(texts.some(t => t.includes("豆知識クイズ（1/2）")), "quiz not shown");
  assert.ok(texts.includes("⭕ 正解！"), "no correct feedback");
  assert.ok(texts.some(t => t.startsWith("❌ おしい！")), "no wrong feedback");
  assert.ok(texts.some(t => t.includes("2問中1問正解")), "no score");
});
await check("players who already own characters keep the gacha", async (page) => {
  await page.evaluate(() => { profile = { coins: 0, chars: { minarai: 1 }, selected: "", plays: 0 }; });
  assert.strictEqual(await page.evaluate(() => storyGachaUnlocked()), true);
});
await check("title characters limited to met characters while locked", async (page) => {
  const ids = await page.evaluate(() => { const seen = new Set(); for (let i = 0; i < 40; i++) seen.add(tsNextChar([])); return [...seen].sort(); });
  assert.deepStrictEqual(ids, ["minarai", "shokunin"]);
});
await check("title never repeats the left character when every option is skipped", async (page) => {
  const r = await page.evaluate(() => [tsNextChar(["minarai", "shokunin"]), tsNextChar(["shokunin", "minarai"])]);
  assert.deepStrictEqual(r, ["shokunin", "minarai"]);
});
await check("story song does not leak into Rhythm Mode after returning to the title", async (page) => {
  const key = await page.evaluate(async () => {
    startStoryStage(STORY_CHAPTERS[0].stages[0]); running = false; endGame();
    const d = document.getElementById("storyDlg"); if (d) d.classList.remove("open");
    StoryUI.open(); await new Promise(r => setTimeout(r, 400));
    document.querySelector('#story [data-act="back"]').click();
    openRhythm(); return rhythmSong().key;
  });
  assert.ok(!key.startsWith("story_"), "rhythm song is " + key);
});
await check("result card label for a story stage names the stage", async (page) => {
  const label = await page.evaluate(() => modeLabelOf("story_1-1"));
  assert.ok(label.includes("1-1") && !label.includes("秒"), label);
});
await check("final screen asks for a taste pick that was never saved", async (page) => {
  await clearStory(page);
  await page.evaluate(() => { const s = StorySave.load(); s.prefs = { noodle: null, spice: "hot" }; StorySave.save(s); StoryUI.showResult(); });
  assert.ok(await page.evaluate(() => !!document.querySelector("#storyDlg.open .sdChoices")), "no choice shown");
  await page.evaluate(() => document.querySelectorAll("#storyDlg .sdChoices button")[1].click());
  assert.strictEqual(await page.evaluate(() => StoryCore.tasteTypeId(StorySave.load().prefs)), "thick_hot");
});
await check("masked lines hide the name and picture", async (page) => {
  const r = await page.evaluate(() => {
    StoryUI.dialogue([{ who: "kaneko", mask: true, ja: "…", en: "..." }]);
    return { who: document.querySelector("#storyDlg .sdWho").textContent, img: !!document.querySelector("#storyDlg .sdImg") };
  });
  assert.deepStrictEqual(r, { who: "京都から来たそば職人", img: false });
});
await check("corrupt save loads as a fresh story", async (page) => {
  await page.evaluate(() => localStorage.setItem("sobamichi_story", "garbage"));
  await page.reload(); await page.waitForTimeout(500);
  await page.evaluate(() => { try { closeHowTo(); } catch (e) {} StoryUI.open(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelectorAll("#story .m3Label")[0].click());
  assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll("#story .stStage:not(:disabled)")].map(b => b.dataset.stage)), ["1-1"]);
});
await check("english after language switch", async (page) => {
  await page.evaluate(() => localStorage.setItem("sobamichi_lang", "en"));
  await page.reload(); await page.waitForTimeout(500);
  await page.evaluate(() => { try { closeHowTo(); } catch (e) {} StoryUI.open(); });
  assert.ok(await page.evaluate(() => document.querySelector("#story h1").textContent.includes("Fukui Journey")));
});

await check("3D map: pins show progress and only open chapters can be entered", async (page) => {
  await page.evaluate(() => StorySave.save({ v: 1, cleared: { "1-1": "A", "1-2": "A", "1-3": "B", "2-1": "S" }, prefs: { noodle: null, spice: null }, finished: false }));
  await page.evaluate(() => StoryUI.open()); await page.waitForTimeout(500);
  assert.ok(await page.evaluate(() => document.getElementById("story").classList.contains("st3d")), "3D map not shown");
  const cls = await page.evaluate(() => [...document.querySelectorAll("#story .m3Label")].map(l => l.className.replace("m3Label", "").trim()));
  assert.deepStrictEqual(cls, ["done", "now", "locked", "locked", "locked", "locked"]);
  await page.evaluate(() => document.querySelectorAll("#story .m3Label")[2].click());
  assert.strictEqual(await page.evaluate(() => document.querySelectorAll("#story .m3Sheet .stStage").length), 0);
  await page.evaluate(() => document.querySelectorAll("#story .m3Label")[1].click());
  assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll("#story .m3Sheet .stStage:not(:disabled)")].map(b => b.dataset.stage)), ["2-1", "2-2"]);
  assert.strictEqual(await page.evaluate(() => localStorage.getItem("sobamichi_story_mappos")), "1");
});
await check("3D map: list view and back", async (page) => {
  await page.evaluate(() => StoryUI.open()); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('#story [data-act="list"]').click());
  assert.strictEqual(await page.evaluate(() => document.querySelectorAll("#story .stChapter").length), 6);
  await page.evaluate(() => document.getElementById("stMap3dBtn").click()); await page.waitForTimeout(300);
  assert.strictEqual(await page.evaluate(() => document.querySelectorAll("#story .m3Label").length), 6);
});

await browser.close(); server.kill();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
