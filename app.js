const isChinese = document.documentElement.lang === "zh-CN";
const PAGE = isChinese
  ? {
      lang: "zh",
      alternatePath: "index.html",
      pageTitle: "中国高校实体清单",
      generatedAtLabel: "爬取日期",
      loadingText: "正在加载数据...",
      noResultsText: "未找到匹配结果。",
      loadErrorText: "无法加载多语言数据，请通过本地 HTTP 服务打开页面。",
    }
  : {
      lang: "en",
      alternatePath: "index-zh.html",
      pageTitle: "China University Entity List",
      generatedAtLabel: "Scraped on",
      loadingText: "Loading data...",
      noResultsText: "No results found.",
      loadErrorText:
        "Could not load multilingual data. Open this page through a local HTTP server.",
    };

const state = { rows: [], list: null, generatedAt: null };

function getPreferredLanguage() {
  try {
    const value = localStorage.getItem("preferred-language");
    return ["en", "zh"].includes(value) ? value : null;
  } catch {
    return null;
  }
}

function savePreferredLanguage(lang) {
  try {
    localStorage.setItem("preferred-language", lang);
  } catch {}
}

function maybeRedirectToPreferredLanguage() {
  const preferred = getPreferredLanguage();
  if (!preferred || preferred === PAGE.lang) return;

  const target = PAGE.alternatePath;
  if (
    location.pathname.endsWith("/" + target) ||
    location.pathname === target
  ) return;

  location.replace(target);
}

maybeRedirectToPreferredLanguage();

const escapeHtml = (str) =>
  String(str).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

const highlight = (value, query) => {
  const escaped = escapeHtml(value);
  if (!query) return escaped;

  const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return escaped.replace(new RegExp(`(${pattern})`, "ig"), "<mark>$1</mark>");
};

const updateCount = () => {
  document.getElementById("count").textContent =
    state.list?.visibleItems.length || 0;
};

const updateGeneratedAt = () => {
  const date = state.generatedAt ? new Date(state.generatedAt) : new Date();
  const formatted = isNaN(date.getTime())
    ? String(state.generatedAt || "")
    : date.toLocaleString(isChinese ? "zh-CN" : "en-US", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });

  document.getElementById("generated-at").textContent =
    `${PAGE.generatedAtLabel}: ${formatted}`;
};

const updateStructuredData = () => {
  const node = document.getElementById("structured-data");
  if (!node) return;

  const itemListElement = state.rows.map((row, index) => ({
    "@type": "ListItem",
    position: index + 1,
    item: {
      "@type": "CollegeOrUniversity",
      name: isChinese ? row.nameZh || row.nameEn : row.nameEn,
      alternateName: isChinese
        ? row.nameZh
          ? row.nameEn
          : undefined
        : row.nameZh || undefined,
      description: row.raw,
    },
  }));

  node.textContent = JSON.stringify(
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: PAGE.pageTitle,
      inLanguage: isChinese ? "zh-CN" : "en",
      mainEntity: {
        "@type": "ItemList",
        name: PAGE.pageTitle,
        numberOfItems: itemListElement.length,
        itemListElement,
      },
    },
    null,
    2,
  );
};

const renderRows = () => {
  const query = document.querySelector(".search")?.value.trim() || "";
  state.list?.visibleItems.forEach((entry) => {
    const row = state.rows[Number(entry.values().rowIndex)];
    const displayName = isChinese ? row.nameZh || row.nameEn : row.nameEn;
    entry.elm.querySelector(".nameDisplay").innerHTML = highlight(
      displayName,
      query,
    );
    entry.elm.querySelector(".detailsDisplay").innerHTML = highlight(
      row.raw,
      query,
    );
  });
};

const fetchJson = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Failed to fetch ${path}`);
  return response.json();
};

const loadData = async () => {
  const [englishData, chineseRows] = await Promise.all([
    fetchJson("data.json"),
    fetchJson("data-cn.json"),
  ]);
  const englishRows = Array.isArray(englishData)
    ? englishData
    : englishData.entries || [];
  const chineseMap = new Map(chineseRows.map((item) => [item.name, item.zh]));

  return {
    generatedAt: Array.isArray(englishData)
      ? null
      : englishData.generatedAt || null,
    rows: englishRows.map((item) => ({
      nameEn: item.name,
      nameZh: chineseMap.get(item.name) || "",
      raw: item.raw,
    })),
  };
};

const main = async () => {
  const status = document.getElementById("status");
  const entities = document.getElementById("entities");
  const input = document.querySelector(".search");

  document.querySelectorAll("[data-lang-link]").forEach((link) => {
    link.addEventListener("click", () => {
      savePreferredLanguage(link.getAttribute("data-lang-link"));
    });
  });

  status.textContent = PAGE.loadingText;

  try {
    const data = await loadData();
    Object.assign(state, { rows: data.rows, generatedAt: data.generatedAt });
    status.textContent = "";
    updateGeneratedAt();
    updateStructuredData();

    const valueNames = isChinese
      ? ["rowIndex", "nameEn", "nameZh", "rawSearch"]
      : ["rowIndex", "nameEn", "rawSearch"];
    state.list = new List("entities", {
      valueNames,
      searchColumns: isChinese ? ["nameEn", "nameZh", "rawSearch"] : ["nameEn", "rawSearch"],
      item: `<tr><td class="name"><span class="nameDisplay"></span><span class="rowIndex search-meta"></span><span class="nameEn search-meta"></span>${isChinese ? '<span class="nameZh search-meta"></span>' : ""}</td><td class="raw"><span class="detailsDisplay"></span><span class="rawSearch search-meta"></span></td></tr>`,
    });

    state.list.add(
      state.rows.map((row, index) => ({
        rowIndex: String(index),
        nameEn: row.nameEn,
        ...(isChinese ? { nameZh: row.nameZh } : {}),
        rawSearch: row.raw,
      })),
    );

    input?.addEventListener(
      "input",
      (e) => !e.isComposing && state.list.search(e.target.value),
    );
    input?.addEventListener("compositionend", (e) =>
      state.list.search(e.target.value),
    );
    state.list.on("updated", () => {
      updateCount();
      renderRows();
      const hasResults = state.list.visibleItems.length > 0;
      entities.hidden = !hasResults;
      status.textContent = hasResults ? "" : PAGE.noResultsText;
    });

    updateCount();
    renderRows();
  } catch (error) {
    status.textContent = PAGE.loadErrorText;
  }
};

main();
