(() => {
  "use strict";

  const MAX_RESULTS = 500;
  const state = {
    index: null,
    chapter: null,
    route: null,
    scope: "chapter",
    query: "",
    mode: "parallel",
    cache: new Map(),
    searchToken: 0,
  };

  const elements = {
    parallelMode: document.querySelector("#parallel-mode"),
    englishMode: document.querySelector("#english-mode"),
    routeSelect: document.querySelector("#route-select"),
    chapterPicker: document.querySelector("#chapter-picker"),
    chapterButton: document.querySelector("#chapter-menu-button"),
    chapterValue: document.querySelector("#chapter-menu-value"),
    chapterMenu: document.querySelector("#chapter-menu"),
    chapterMenuOptions: document.querySelector("#chapter-menu-options"),
    previousChapter: document.querySelector("#previous-chapter"),
    nextChapter: document.querySelector("#next-chapter"),
    search: document.querySelector("#script-search"),
    clearSearch: document.querySelector("#clear-search"),
    chapterTitle: document.querySelector("#chapter-title"),
    chapterProgress: document.querySelector("#chapter-progress"),
    resultStatus: document.querySelector("#result-status"),
    scriptLines: document.querySelector("#script-lines"),
    emptyState: document.querySelector("#empty-state"),
    lineTemplate: document.querySelector("#line-template"),
    endOrderLabel: document.querySelector("#end-order-label"),
    endActions: document.querySelector("#end-actions"),
  };

  const number = new Intl.NumberFormat("en-US");

  function routeMeta(routeId = state.route) {
    return state.index.routes.find((route) => route.id === routeId);
  }

  function chapterMeta(slug = state.chapter) {
    return state.index.chapters.find((chapter) => chapter.slug === slug);
  }

  function chapterLabel(meta) {
    const voyage = `${routeMeta(meta.route).label} · `;
    return meta.title.startsWith(voyage)
      ? meta.title.slice(voyage.length)
      : meta.title.replace(/^.+? Ending · /, "Ending · ");
  }

  function cleanText(value) {
    return String(value || "").replace(/<[^>]+>/g, "");
  }

  function queryTerms() {
    return state.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  }

  function searchableText(line) {
    return [line.id, line.sj, line.se, line.jp, line.en]
      .map(cleanText)
      .join("\n")
      .toLocaleLowerCase();
  }

  function matches(line, terms) {
    if (!terms.length) return true;
    const haystack = searchableText(line);
    return terms.every((term) => haystack.includes(term));
  }

  function appendHighlighted(element, text, terms) {
    const value = cleanText(text);
    if (!terms.length) {
      element.append(document.createTextNode(value));
      return;
    }
    const escaped = [...new Set(terms)]
      .sort((a, b) => b.length - a.length)
      .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const expression = new RegExp(`(${escaped.join("|")})`, "giu");
    let cursor = 0;
    for (const match of value.matchAll(expression)) {
      element.append(document.createTextNode(value.slice(cursor, match.index)));
      const mark = document.createElement("mark");
      mark.textContent = match[0];
      element.append(mark);
      cursor = match.index + match[0].length;
    }
    element.append(document.createTextNode(value.slice(cursor)));
  }

  async function fetchJson(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Could not load ${path}`);
    return response.json();
  }

  function loadChapter(slug) {
    if (!state.cache.has(slug)) {
      const request = fetchJson(
        `data/chapters/${encodeURIComponent(slug)}.json?v=${encodeURIComponent(state.index.generatedAt)}`,
      ).catch((error) => {
        // An interrupted request must not poison this chapter until a page reload.
        if (state.cache.get(slug) === request) state.cache.delete(slug);
        throw error;
      });
      state.cache.set(slug, request);
    }
    return state.cache.get(slug);
  }

  function fragmentTarget() {
    if (!window.location.hash) return null;
    try {
      const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
      // A line fetched after navigation may never acquire the native :target style.
      if (target?.classList?.contains("script-line")) target.classList.add("linked-line");
      return target;
    } catch {
      // A malformed percent escape is an unknown address, not a loading failure.
      return null;
    }
  }

  function updateUrl() {
    const url = new URL(window.location.href);
    const previousChapter = url.searchParams.get("chapter");
    if (previousChapter && previousChapter !== state.chapter) url.hash = "";
    url.searchParams.set("chapter", state.chapter);
    if (state.query) url.searchParams.set("q", state.query);
    else url.searchParams.delete("q");
    if (state.scope !== "chapter") url.searchParams.set("scope", state.scope);
    else url.searchParams.delete("scope");
    if (state.mode === "english") url.searchParams.set("mode", "en");
    else url.searchParams.delete("mode");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function updateReadingMode() {
    document.body.classList.toggle("english-reader-mode", state.mode === "english");
    elements.parallelMode.setAttribute("aria-pressed", String(state.mode === "parallel"));
    elements.englishMode.setAttribute("aria-pressed", String(state.mode === "english"));
    localStorage.setItem("albatross-reader-mode", state.mode);
  }

  function routeSequence(route = routeMeta()) {
    if (!route.fork) return route.chapters;
    const endingSlugs = new Set(route.fork.choices.map((choice) => choice.chapter));
    return route.chapters.filter((slug) => !endingSlugs.has(slug));
  }

  function adjacentChapters() {
    const route = routeMeta();
    const ending = route.fork?.choices.find((choice) => choice.chapter === state.chapter);
    if (ending) return { previous: route.fork.at, next: null };
    const sequence = routeSequence(route);
    const position = sequence.indexOf(state.chapter);
    return {
      previous: position > 0 ? sequence[position - 1] : null,
      next: position >= 0 && position < sequence.length - 1 ? sequence[position + 1] : null,
    };
  }

  function selectChapter(slug, { scroll = true } = {}) {
    const meta = chapterMeta(slug);
    if (!meta) return;
    state.chapter = slug;
    state.route = meta.route;
    closeChapterMenu();
    updateChapterControls();
    updateUrl();
    renderCurrentChapter();
    if (scroll) document.querySelector("#reader-controls").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function makeNavButton(label, slug, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => selectChapter(slug));
    return button;
  }

  function updateEndNavigation() {
    const route = routeMeta();
    const adjacent = adjacentChapters();
    elements.endActions.replaceChildren();

    if (route.fork?.at === state.chapter) {
      elements.endOrderLabel.textContent = "Choose an ending";
      for (const choice of route.fork.choices) {
        elements.endActions.append(makeNavButton(`${choice.label} →`, choice.chapter, "branch-action"));
      }
      return;
    }

    if (adjacent.next) {
      elements.endOrderLabel.textContent = `Continue ${route.label}`;
      elements.endActions.append(makeNavButton(`Next: ${chapterMeta(adjacent.next).title} →`, adjacent.next));
      return;
    }

    if (state.chapter === "1021") {
      elements.endOrderLabel.textContent = "Choose a character voyage";
      for (const routeId of ["kuro", "twins", "rui"]) {
        const nextRoute = routeMeta(routeId);
        elements.endActions.append(makeNavButton(`${nextRoute.shortLabel} →`, nextRoute.chapters[0], "branch-action"));
      }
      return;
    }

    if (["kuro", "twins", "rui"].includes(route.id)) {
      elements.endOrderLabel.textContent = "Parallel voyage complete";
      const finalRoute = routeMeta("final");
      elements.endActions.append(makeNavButton("Continue to the Final Voyage →", finalRoute.chapters[0]));
      return;
    }

    elements.endOrderLabel.textContent = "End of the available translation";
  }

  function updateChapterControls() {
    const meta = chapterMeta();
    const route = routeMeta();
    const adjacent = adjacentChapters();
    elements.chapterValue.textContent = chapterLabel(meta);
    elements.previousChapter.disabled = !adjacent.previous;
    elements.nextChapter.disabled = !adjacent.next;
    elements.previousChapter.setAttribute(
      "aria-label",
      adjacent.previous ? `Previous: ${chapterMeta(adjacent.previous).title}` : "No previous chapter in this voyage",
    );
    elements.nextChapter.setAttribute(
      "aria-label",
      adjacent.next ? `Next: ${chapterMeta(adjacent.next).title}` : "Use the route choices below",
    );
    elements.chapterMenuOptions.querySelectorAll(".chapter-menu-option").forEach((option) => {
      option.setAttribute("aria-selected", String(option.dataset.slug === state.chapter));
    });
    elements.routeSelect.value = route.id;
    window.JehlpUI?.enhance(elements.routeSelect);
    updateEndNavigation();
  }

  function closeChapterMenu({ restoreFocus = false } = {}) {
    elements.chapterMenu.hidden = true;
    elements.chapterButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) elements.chapterButton.focus();
  }

  function openChapterMenu() {
    elements.chapterMenu.hidden = false;
    elements.chapterButton.setAttribute("aria-expanded", "true");
    const selected = elements.chapterMenuOptions.querySelector('[aria-selected="true"]');
    selected?.scrollIntoView({ block: "nearest" });
    selected?.focus();
  }

  function buildChapterMenu() {
    const fragment = document.createDocumentFragment();
    for (const route of state.index.routes) {
      const group = document.createElement("section");
      group.className = "chapter-menu-group";
      group.setAttribute("role", "group");
      group.setAttribute("aria-labelledby", `chapter-route-${route.id}`);
      const heading = document.createElement("h3");
      heading.className = "chapter-menu-heading";
      heading.id = `chapter-route-${route.id}`;
      heading.textContent = route.label;
      group.append(heading);

      const stops = document.createElement("div");
      stops.className = "voyage-chapters";
      group.append(stops);
      const endings = document.createElement("div");
      endings.className = "voyage-endings";
      for (const slug of route.chapters) {
        const meta = chapterMeta(slug);
        const option = document.createElement("button");
        option.type = "button";
        option.className = "chapter-menu-option";
        option.dataset.slug = slug;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        const label = chapterLabel(meta);
        const numbered = /^Chapter (\d+)$/.exec(label);
        option.setAttribute("aria-label", `${route.label}, ${label}`);
        option.textContent = numbered?.[1] ?? label;
        option.addEventListener("click", () => {
          closeChapterMenu({ restoreFocus: true });
          selectChapter(slug);
        });
        (numbered ? stops : endings).append(option);
      }
      if (endings.childElementCount) group.append(endings);
      fragment.append(group);
    }
    elements.chapterMenuOptions.append(fragment);
  }

  function buildRouteSelect() {
    for (const route of state.index.routes) {
      const option = document.createElement("option");
      option.value = route.id;
      option.textContent = route.label;
      elements.routeSelect.append(option);
    }
    elements.routeSelect.value = state.route;
    window.JehlpUI?.enhance(elements.routeSelect);
  }

  function makeChapterDivider(meta, count, shown) {
    const divider = document.createElement("div");
    divider.className = "chapter-divider";
    const title = document.createElement("h3");
    title.textContent = meta.title;
    const detail = document.createElement("span");
    detail.textContent = shown < count
      ? `${number.format(shown)} of ${number.format(count)} matches`
      : `${number.format(count)} ${count === 1 ? "match" : "matches"}`;
    divider.append(title, detail);
    return divider;
  }

  function makeLineArticle(line, meta, terms) {
    const article = elements.lineTemplate.content.firstElementChild.cloneNode(true);
    const anchorId = `line-${line.id.replace(":", "-")}`;
    article.id = anchorId;
    article.dataset.chapter = meta.slug;
    article.classList.toggle("choice-line", line.t === "choice");

    const lineNumber = article.querySelector(".line-number");
    lineNumber.href = `?chapter=${encodeURIComponent(meta.slug)}#${anchorId}`;
    lineNumber.textContent = String(line.i);
    article.classList.toggle("search-hit", terms.length > 0);
    lineNumber.setAttribute("aria-label", `Link to ${line.id}`);

    const japanese = article.querySelector(".japanese");
    appendHighlighted(japanese.querySelector(".speaker"), line.sj, terms);
    appendHighlighted(japanese.querySelector(".line-text"), line.jp, terms);

    const english = article.querySelector(".english");
    appendHighlighted(english.querySelector(".speaker"), line.se, terms);
    appendHighlighted(english.querySelector(".line-text"), line.en, terms);
    article.classList.toggle("has-speaker", Boolean(line.se));
    return article;
  }

  function makeBackgroundFigure(source, lineId) {
    const figure = document.createElement("figure");
    figure.className = "reader-background";
    const image = document.createElement("img");
    image.src = source;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.width = 800;
    image.height = 600;
    figure.dataset.beforeLine = lineId;
    figure.append(image);
    return figure;
  }

  async function renderCurrentChapter() {
    const token = ++state.searchToken;
    const meta = chapterMeta();
    const route = routeMeta();
    const routePosition = route.chapters.indexOf(state.chapter) + 1;
    elements.resultStatus.hidden = false;
    elements.resultStatus.textContent = "Loading script…";
    const terms = queryTerms();
    const grouped = terms.length > 0 && state.scope !== "chapter";
    if (grouped) {
      elements.chapterTitle.textContent = state.scope === "route" ? route.label : "All voyages";
      elements.chapterProgress.textContent = "";
    } else {
      elements.chapterTitle.textContent = meta.title;
      elements.chapterProgress.textContent = `Chapter ${routePosition} of ${route.chapters.length} · ${number.format(meta.lineCount)} translated lines`;
    }
    let chapterSlugs;
    if (!terms.length || state.scope === "chapter") chapterSlugs = [state.chapter];
    else if (state.scope === "route") chapterSlugs = route.chapters;
    else chapterSlugs = state.index.chapters.map((chapter) => chapter.slug);

    try {
      const chapters = await Promise.all(chapterSlugs.map(loadChapter));
      if (token !== state.searchToken) return;
      const results = [];
      let passage;
      let shownResults = 0;
      let totalMatches = 0;
      for (const chapter of chapters) {
        const chapterInfo = chapterMeta(chapter.slug);
        const lines = terms.length ? chapter.lines.filter(line => matches(line, terms)) : chapter.lines;
        totalMatches += lines.length;
        if (grouped && lines.length && shownResults < MAX_RESULTS) {
          results.push(makeChapterDivider(chapterInfo, lines.length, Math.min(lines.length, MAX_RESULTS - shownResults)));
        }
        for (const line of lines) {
          if (!terms.length || shownResults < MAX_RESULTS) {
            // Keep the illustration with its passage when switching reading modes.
            // Search hits stay separate from the continuous scene layout.
            if (line.bg) {
              const figure = makeBackgroundFigure(line.bg, line.id);
              if (terms.length) results.push(figure);
              else {
                const scene = document.createElement("div");
                scene.className = "reader-scene";
                passage = document.createElement("div");
                passage.className = "scene-passage";
                scene.append(figure, passage);
                results.push(scene);
              }
            }
            const article = makeLineArticle(line, chapterInfo, terms);
            if (passage) passage.append(article);
            else results.push(article);
            shownResults += 1;
          }
        }
      }
      elements.scriptLines.replaceChildren(...results);
      elements.emptyState.hidden = results.length > 0;
      const searching = terms.length > 0;
      elements.resultStatus.hidden = !searching;
      if (searching) {
        const capped = totalMatches > MAX_RESULTS ? `Showing first ${number.format(MAX_RESULTS)} of ${number.format(totalMatches)}` : `${number.format(totalMatches)} ${totalMatches === 1 ? "match" : "matches"}`;
        elements.resultStatus.textContent = capped;
      }
      updateChapterControls();
      elements.emptyState.querySelector("h2").textContent = "No matching lines";
      elements.emptyState.querySelector("p").textContent = "Try a broader search or another chapter.";
      const hashTarget = fragmentTarget();
      hashTarget?.scrollIntoView({ block: "center" });
    } catch (error) {
      if (token !== state.searchToken) return;
      elements.scriptLines.replaceChildren();
      elements.emptyState.hidden = false;
      elements.emptyState.querySelector("h2").textContent = "The script could not be loaded";
      elements.emptyState.querySelector("p").textContent = "Refresh the page to try again.";
      elements.resultStatus.hidden = true;
      console.error(error);
    }
  }

  function updateSearchPlaceholder() {
    const labels = { chapter: "Search this chapter", route: "Search this route", all: "Search all routes" };
    elements.search.placeholder = labels[state.scope];
  }

  function bindEvents() {
    window.addEventListener("hashchange", () => {
      elements.scriptLines.querySelector(".linked-line")?.classList.remove("linked-line");
      fragmentTarget();
    });
    elements.parallelMode.addEventListener("click", () => {
      state.mode = "parallel";
      updateReadingMode();
      updateUrl();
    });
    elements.englishMode.addEventListener("click", () => {
      state.mode = "english";
      updateReadingMode();
      updateUrl();
    });
    elements.routeSelect.addEventListener("change", () => {
      const route = routeMeta(elements.routeSelect.value);
      selectChapter(route.chapters[0]);
    });
    elements.chapterButton.addEventListener("click", () => {
      if (elements.chapterMenu.hidden) openChapterMenu();
      else closeChapterMenu({ restoreFocus: true });
    });
    elements.chapterButton.addEventListener("keydown", (event) => {
      if (["ArrowDown", "ArrowUp"].includes(event.key) && elements.chapterMenu.hidden) {
        event.preventDefault();
        openChapterMenu();
      }
    });
    elements.chapterMenuOptions.addEventListener("keydown", (event) => {
      const options = [...elements.chapterMenuOptions.querySelectorAll(".chapter-menu-option")];
      const position = options.indexOf(document.activeElement);
      let target;
      if (["ArrowDown", "ArrowRight"].includes(event.key)) target = options[(position + 1) % options.length];
      else if (["ArrowUp", "ArrowLeft"].includes(event.key)) target = options[(position - 1 + options.length) % options.length];
      else if (event.key === "Home") target = options[0];
      else if (event.key === "End") target = options.at(-1);
      if (target) {
        event.preventDefault();
        target.focus();
      }
    });
    elements.chapterPicker.addEventListener("focusout", (event) => {
      if (!elements.chapterPicker.contains(event.relatedTarget)) closeChapterMenu();
    });
    elements.previousChapter.addEventListener("click", () => {
      const slug = adjacentChapters().previous;
      if (slug) selectChapter(slug);
    });
    elements.nextChapter.addEventListener("click", () => {
      const slug = adjacentChapters().next;
      if (slug) selectChapter(slug);
    });
    document.querySelectorAll('input[name="search-scope"]').forEach((radio) => {
      radio.addEventListener("change", (event) => {
        state.scope = event.target.value;
        updateSearchPlaceholder();
        updateUrl();
        renderCurrentChapter();
      });
    });
    let searchTimer;
    elements.search.addEventListener("input", () => {
      state.query = elements.search.value;
      elements.clearSearch.hidden = !state.query;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        updateUrl();
        renderCurrentChapter();
      }, 180);
    });
    elements.clearSearch.addEventListener("click", () => {
      state.query = "";
      elements.search.value = "";
      elements.clearSearch.hidden = true;
      updateUrl();
      renderCurrentChapter();
      elements.search.focus();
    });
    document.addEventListener("click", (event) => {
      if (!elements.chapterPicker.contains(event.target)) closeChapterMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.chapterMenu.hidden) closeChapterMenu({ restoreFocus: true });
    });
  }

  async function initialize() {
    const params = new URLSearchParams(window.location.search);
    elements.search.value = params.get("q") || "";
    try {
      state.index = await fetchJson("data/index.json");
      const requested = params.get("chapter");
      state.chapter = chapterMeta(requested) ? requested : state.index.chapters[0].slug;
      state.route = chapterMeta().route;
      state.query = elements.search.value;
      state.scope = ["chapter", "route", "all"].includes(params.get("scope")) ? params.get("scope") : "chapter";
      const savedMode = localStorage.getItem("albatross-reader-mode");
      state.mode = params.get("mode") === "en" || (!params.has("mode") && savedMode === "english") ? "english" : "parallel";

      elements.search.value = state.query;
      elements.clearSearch.hidden = !state.query;
      const scopeRadio = document.querySelector(`input[name="search-scope"][value="${state.scope}"]`);
      scopeRadio.checked = true;

      buildChapterMenu();
      buildRouteSelect();
      updateChapterControls();
      updateSearchPlaceholder();
      updateReadingMode();
      bindEvents();
      updateUrl();
      await renderCurrentChapter();
    } catch (error) {
      elements.chapterTitle.textContent = "Reader unavailable";
      elements.chapterProgress.textContent = "The translation index could not be loaded.";
      elements.resultStatus.hidden = true;
      console.error(error);
    }
  }

  initialize();
})();
