import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("page exposes the minimal route-aware reader controls", async () => {
  const html = await read("index.html");
  assert.match(html, /Albatross Koukairoku Script Reader/);
  assert.match(html, /href="https:\/\/jehlp\.net\/site-theme\/v2\/base\.css\?v=20261009-reading-folio"/);
  assert.match(html, /href="https:\/\/jehlp\.net\/site-theme\/v2\/reader\.css\?v=4d8e5c7"/);
  assert.match(html, /src="https:\/\/jehlp\.net\/site-theme\/v2\/theme\.js\?v=20260930-header-home"/);
  assert.match(html, /id="route-select"/);
  assert.match(html, /id="route-select"[^>]*data-ui-select/);
  assert.match(html, /href="https:\/\/jehlp\.net\/site-theme\/v2\/components\.css"/);
  assert.match(html, /src="https:\/\/jehlp\.net\/site-theme\/v2\/components\.js"/);
  assert.match(html, /value="route"/);
  assert.match(html, /English reader/);
  assert.doesNotMatch(html, /id="route-map"/);
});

test("chapter controls omit display-only identifiers without changing chapter data or routes", async () => {
  const script = await read("assets/app.js");
  const index = JSON.parse(await read("data/index.json"));
  const labelSource = script.match(/function chapterLabel\(meta\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(labelSource, "chapter labels are formatted separately from source data");
  const chapterLabel = new Function("routeMeta", `${labelSource}; return chapterLabel;`)(
    (id) => index.routes.find((route) => route.id === id),
  );
  assert.equal(chapterLabel(index.chapters[0]), "Chapter 01");
  assert.equal(chapterLabel(index.chapters.find((chapter) => chapter.slug === "2014")), "Ending · Do not release her");
  for (const meta of index.chapters) {
    assert.doesNotMatch(chapterLabel(meta), /^\d{4}\b/);
    assert.ok(chapterLabel(meta).length > 0);
  }
  assert.match(script, /option\.textContent = numbered\?\.\[1\] \?\? label/);
  assert.match(script, /option\.setAttribute\("aria-label", `\$\{route.label\}, \$\{label\}`\)/);
  for (const route of index.routes) {
    const labels = route.chapters.map(slug => chapterLabel(index.chapters.find(meta => meta.slug === slug)));
    assert.deepEqual(labels, [...labels.filter(label => /^Chapter \d+$/.test(label)), ...labels.filter(label => label.startsWith("Ending · "))]);
  }
  assert.match(script, /elements\.chapterValue\.textContent = chapterLabel\(meta\)/);
  assert.match(script, /option\.dataset\.slug = slug/);
  assert.match(script, /url\.searchParams\.set\("chapter", state\.chapter\)/);
  assert.match(script, /elements\.chapterTitle\.textContent = meta\.title/);
  assert.match(script, /window\.JehlpUI\?\.enhance\(elements\.routeSelect\)/);
});

test("chapter picker supports directional keys and returns focus after selection", async () => {
  const script = await read("assets/app.js");
  assert.match(script, /elements\.chapterButton\.addEventListener\("keydown"/);
  assert.match(script, /\["ArrowDown", "ArrowRight"\]/);
  assert.match(script, /\["ArrowUp", "ArrowLeft"\]/);
  assert.match(script, /event\.key === "Home"/);
  assert.match(script, /event\.key === "End"/);
  assert.match(script, /closeChapterMenu\(\{ restoreFocus: true \}\);\s*selectChapter\(slug\)/);
  assert.match(script, /elements\.chapterPicker\.addEventListener\("focusout"/);
});

test("empty URL hashes cannot trigger the chapter-load error state", async () => {
  const script = await read("assets/app.js");
  assert.match(script, /if \(!window\.location\.hash\) return null/);
  assert.match(script, /const hashTarget = fragmentTarget\(\)/);
  assert.doesNotMatch(script, /querySelector\(window\.location\.hash\)/);
});

test("index covers every canonical route and chapter", async () => {
  const index = JSON.parse(await read("data/index.json"));
  assert.equal(index.routes.length, 5);
  assert.equal(index.chapterCount, 84);
  assert.equal(index.chapters.length, 84);
  assert.deepEqual(index.routes.map((route) => route.id), ["common", "kuro", "twins", "rui", "final"]);
  assert.equal(new Set(index.chapters.map((chapter) => chapter.slug)).size, 84);
  assert.ok(index.lineCount > 10_000);

  for (const route of index.routes) {
    for (const slug of route.chapters) {
      assert.ok(index.chapters.some((chapter) => chapter.slug === slug), `missing ${slug}`);
    }
  }
});

test("chapter JSON and title art exist for every index entry", async () => {
  const index = JSON.parse(await read("data/index.json"));
  const chapterFiles = new Set(await readdir(new URL("data/chapters/", root)));
  const titleFiles = new Set(await readdir(new URL("assets/chapter-titles/", root)));

  for (const meta of index.chapters) {
    assert.ok(chapterFiles.has(`${meta.slug}.json`), `missing chapter ${meta.slug}`);
    assert.ok(titleFiles.has(`${meta.slug}.webp`), `missing title ${meta.slug}`);
    const chapter = JSON.parse(await read(`data/chapters/${meta.slug}.json`));
    assert.equal(chapter.lines.length, meta.lineCount);
    assert.equal(chapter.lines[0].id.slice(0, 4), meta.slug);
    assert.ok(chapter.lines.every((line) => typeof line.en === "string" && line.en.length > 0));
  }
});

test("English reader backgrounds resolve to exported game art", async () => {
  const index = JSON.parse(await read("data/index.json"));
  const backgroundFiles = new Set(await readdir(new URL("assets/backgrounds/", root)));
  let transitionCount = 0;
  for (const meta of index.chapters) {
    const chapter = JSON.parse(await read(`data/chapters/${meta.slug}.json`));
    for (const line of chapter.lines) {
      if (!line.bg) continue;
      transitionCount += 1;
      assert.match(line.bg, /^assets\/backgrounds\/\d{4}\.webp$/);
      assert.ok(backgroundFiles.has(line.bg.split("/").at(-1)), `missing ${line.bg}`);
    }
  }
  assert.ok(transitionCount > 800, `expected the full visual event stream, got ${transitionCount}`);

  const script = await read("assets/app.js");
  assert.match(script, /makeBackgroundFigure/);
  assert.match(script, /if \(line\.bg\)/);
});

test("audited adult CGs have a reproducible censorship manifest", async () => {
  const manifest = JSON.parse(await read("assets/backgrounds/censored-images.json"));
  const backgroundFiles = new Set(await readdir(new URL("assets/backgrounds/", root)));

  assert.equal(manifest.count, 140);
  assert.equal(manifest.images.length, manifest.count);
  assert.equal(new Set(manifest.images).size, manifest.count);
  assert.match(manifest.method, /12x9 mosaic/);
  assert.match(manifest.method, /Gaussian blur radius 6/);
  for (const filename of manifest.images) {
    assert.match(filename, /^\d{4}\.webp$/);
    assert.ok(backgroundFiles.has(filename), `missing censored image ${filename}`);
    const metadata = await stat(new URL(`assets/backgrounds/${filename}`, root));
    assert.ok(metadata.size < 10 * 1024, `censorship appears absent from ${filename}`);
  }
});

test("branch points identify both endings", async () => {
  const index = JSON.parse(await read("data/index.json"));
  const expected = {
    kuro: ["2014", "2015"],
    twins: ["3017", "3018"],
    rui: ["4018", "4019"],
  };
  for (const [routeId, endings] of Object.entries(expected)) {
    const route = index.routes.find((candidate) => candidate.id === routeId);
    assert.deepEqual(route.fork.choices.map((choice) => choice.chapter), endings);
  }
});

test("all local page assets referenced by the shell exist", async () => {
  const html = await read("index.html");
  for (const path of ["assets/styles.css", "assets/app.js"]) {
    assert.match(html, new RegExp(path.replace(".", "\\.")));
    assert.ok((await read(path)).length > 1_000);
  }
});

test("repository exposes the complete verified game patcher", async () => {
  const readme = await read("README.md");
  assert.match(readme, /one-click complete game patcher/);
  for (const path of [
    "tools/albatross-complete-patcher/README.md",
    "tools/albatross-complete-patcher/install_albatross_patch.py",
    "tools/albatross-complete-patcher/delta_codec.py",
    "tools/albatross-complete-patcher/Install Albatross English Patch.command",
    "tools/albatross-complete-patcher/Install Albatross English Patch.bat",
  ]) {
    assert.ok((await read(path)).length > 100, `missing patcher component ${path}`);
  }
});

test("tools page mirrors the release download shell", async () => {
  const reader = await read("index.html");
  const tools = await read("tools.html");
  assert.match(reader, /href="tools\.html">Tools<\/a>/);
  assert.match(tools, /Albatross Koukairoku Tools/);
  assert.match(tools, /id="downloads"/);
  assert.match(tools, /class="tool-card"/);
  assert.match(tools, /albatross-complete-patcher-v1\.1\.2\.zip/);
  assert.match(tools, /releases\/tag\/albatross-english-patcher-v1\.1\.2/);
  assert.match(tools, /bcfd7dd8572f2413dac3dc9e653c864caf6d15c940a69325cac15b5c659265ce/);
});


test("mastheads identify the project without duplicate or current-page links", async () => {
  for (const page of ["index.html", "tools.html"]) {
    const html = await read(page);
    const header = html.match(/<header class="site-header[^>]*>[\s\S]*?<\/header>/)?.[0];
    assert.ok(header, page);
    assert.match(header, page === "index.html" ? /<h1 class="site-title">[^<]+<\/h1>/ : /<span class="site-title">[^<]+<\/span>/);
    assert.doesNotMatch(header, /<a[^>]*class="site-title"/);
    assert.doesNotMatch(header, /aria-current="page"/);
    assert.match(header, /class="site-home"/);
    if (page !== "index.html") assert.match(header, /href="\.\.?\/">Reader<\/a>/);
  }
});
