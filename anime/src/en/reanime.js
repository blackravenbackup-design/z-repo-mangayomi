const mangayomiSources = [
  {
    name: "ReAnime",
    id: 910001,
    lang: "en",
    baseUrl: "https://reanime.cz",
    apiUrl: "",
    iconUrl: "https://raw.githubusercontent.com/blackravenbackup-design/z-repo-mangayomi/main/icons/reanime.png",
    typeSource: "single",
    itemType: 1,
    isNsfw: false,
    version: "1.0.2",
    sourceCodeLanguage: 1,
    pkgPath: "anime/src/en/reanime.js",
  },
];

const DOMAINS_URL =
  "https://raw.githubusercontent.com/blackravenbackup-design/z-repo/main/domains.json";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client();
    this._cachedBaseUrl = null;
    this._domainsChecked = false;
  }

  async resolveBaseUrl() {
    if (this._domainsChecked && this._cachedBaseUrl) {
      return this._cachedBaseUrl;
    }
    this._domainsChecked = true;
    const fallback = (this.source.baseUrl || "https://reanime.cz").replace(/\/+$/, "");
    try {
      const res = await this.client.get(DOMAINS_URL, { "User-Agent": USER_AGENT });
      if (res && res.statusCode >= 200 && res.statusCode < 300 && res.body) {
        const cfg = JSON.parse(res.body);
        const list = Array.isArray(cfg.reanime) ? cfg.reanime : [];
        const valid = list
          .map((u) => String(u || "").trim().replace(/\/+$/, ""))
          .filter((u) => u.startsWith("http"));
        if (valid.length > 0) {
          this._cachedBaseUrl = valid[0];
          return this._cachedBaseUrl;
        }
      }
    } catch (_) {
      // Fall back to source.baseUrl if domains.json is unreachable
    }
    this._cachedBaseUrl = fallback;
    return fallback;
  }

  apiHeaders(baseUrl, extra = {}) {
    return {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
      ...extra,
    };
  }

  pickTitle(titleObj) {
    if (!titleObj) return "";
    return (
      (titleObj.english && titleObj.english.trim()) ||
      (titleObj.romaji && titleObj.romaji.trim()) ||
      (titleObj.native && titleObj.native.trim()) ||
      ""
    );
  }

  pickCover(coverObj) {
    if (!coverObj) return "";
    return coverObj.extra_large || coverObj.large || coverObj.medium || "";
  }

  mapSearchItems(items) {
    const out = [];
    for (const item of items || []) {
      const slug = item && item.anime_id;
      const name = this.pickTitle(item && item.title);
      if (!slug || !name) continue;
      out.push({
        name,
        imageUrl: this.pickCover(item.cover_image),
        link: `/anime/${slug}`,
      });
    }
    return out;
  }

  parseDateMs(raw) {
    if (!raw) return "0";
    const ms = Date.parse(String(raw).split("T")[0].slice(0, 10));
    return Number.isFinite(ms) ? String(ms) : "0";
  }

  // ============================== Popular ===============================

  async getPopular(page) {
    const baseUrl = await this.resolveBaseUrl();
    const offset = (page - 1) * 30;
    const url = `${baseUrl}/api/v1/search?limit=30&offset=${offset}&sort=popularity_desc`;
    const res = await this.client.get(url, this.apiHeaders(baseUrl));
    const data = JSON.parse(res.body || "{}");
    const list = this.mapSearchItems(data.results);
    return {
      list,
      hasNextPage: list.length >= 30,
    };
  }

  // =============================== Latest ===============================

  async getLatestUpdates(page) {
    const baseUrl = await this.resolveBaseUrl();
    const url = `${baseUrl}/api/v1/home/latest-aired?limit=30`;
    const res = await this.client.get(url, this.apiHeaders(baseUrl));
    const data = JSON.parse(res.body || "{}");
    const list = this.mapSearchItems(data.data);
    return {
      list,
      hasNextPage: false,
    };
  }

  // =============================== Search ===============================

  async search(query, page, filters) {
    const baseUrl = await this.resolveBaseUrl();
    const offset = (page - 1) * 30;
    const trimmed = String(query || "").trim();
    const params = [`limit=30`, `offset=${offset}`];

    if (trimmed.length > 0) {
      params.push(`q=${encodeURIComponent(trimmed)}`);
    } else {
      let sortVal = "popularity_desc";
      let parsedFilters = filters;
      if (typeof parsedFilters === "string") {
        try { parsedFilters = JSON.parse(parsedFilters); } catch (_) { parsedFilters = []; }
      }
      if (Array.isArray(parsedFilters)) {
        const sortFilter = parsedFilters.find((f) => f && f.name === "Sort");
        if (sortFilter && Array.isArray(sortFilter.values)) {
          const idx = Number(sortFilter.state) || 0;
          const selected = sortFilter.values[idx] || sortFilter.values[0];
          if (selected && selected.value) {
            sortVal = selected.value;
          }
        }
      }
      params.push(`sort=${encodeURIComponent(sortVal)}`);
    }

    const url = `${baseUrl}/api/v1/search?${params.join("&")}`;
    const res = await this.client.get(url, this.apiHeaders(baseUrl));
    const data = JSON.parse(res.body || "{}");
    const list = this.mapSearchItems(data.results);
    return {
      list,
      hasNextPage: list.length >= 30,
    };
  }

  // ======================== Details & Episodes ==========================

  async getDetail(url) {
    const baseUrl = await this.resolveBaseUrl();
    const slug = String(url || "").replace(/^\/anime\//, "").replace(/^\/+/, "");
    const headers = this.apiHeaders(baseUrl);

    const [detailRes, epRes] = await Promise.all([
      this.client.get(`${baseUrl}/api/v1/anime/${slug}`, headers),
      this.client.get(`${baseUrl}/api/v1/anime/${slug}/episodes?limit=2000`, headers),
    ]);

    const detail = JSON.parse(detailRes.body || "{}");
    const epEnv = JSON.parse(epRes.body || "{}");

    const anilistId = detail.anilist_id || 0;
    const tmdbId = detail.themoviedb_id || 0;
    const season = (detail.external_seasons && detail.external_seasons.tmdb) || 1;

    const statusUpper = String(detail.status || "").toUpperCase();
    const status =
      statusUpper === "RELEASING" ? 0 : statusUpper === "FINISHED" ? 1 : 5;

    const rawDesc = String(detail.description || "");
    const description = rawDesc.replace(/<[^>]+>/g, "").trim();

    const episodes = [];
    for (const ep of epEnv.data || []) {
      const num = ep && ep.episode_number;
      if (num === null || num === undefined) continue;
      const langs = [];
      if (ep.subbed === true) langs.push("Sub");
      if (ep.dubbed === true) langs.push("Dub");
      const cleanTitle =
        ep.title && ep.title.trim() && !ep.title.startsWith("Episode ")
          ? ep.title.trim()
          : "";
      episodes.push({
        name: cleanTitle ? `Episode ${num}: ${cleanTitle}` : `Episode ${num}`,
        url: `${slug}|${num}|${anilistId}|${tmdbId}|${season}`,
        dateUpload: this.parseDateMs(ep.aired),
        scanlator: langs.join(" / "),
      });
    }

    episodes.reverse();

    return {
      name: this.pickTitle(detail.title),
      imageUrl: this.pickCover(detail.cover_image),
      description,
      status,
      genre: Array.isArray(detail.genres) ? detail.genres : [],
      link: `/anime/${slug}`,
      episodes,
    };
  }

  // ============================ Video Links =============================

  async getVideoList(url) {
    const baseUrl = await this.resolveBaseUrl();
    const parts = String(url || "").split("|");
    const ep = parseInt(parts[1], 10) || 1;
    const anilistId = parseInt(parts[2], 10) || 0;
    const tmdbId = parseInt(parts[3], 10) || 0;
    const season = parseInt(parts[4], 10) || 1;

    const path =
      anilistId > 0
        ? `/api/flix/${anilistId}/${ep}`
        : `/api/flix/0/${ep}?tmdb=${tmdbId}&season=${season}`;

    const res = await this.client.get(
      `${baseUrl}${path}`,
      this.apiHeaders(baseUrl, { Referer: `${baseUrl}/watch/` })
    );
    const body = JSON.parse(res.body || "{}");
    if (body.success !== true || !Array.isArray(body.servers)) {
      return [];
    }

    const embeds = [];
    const seen = new Set();
    for (const srv of body.servers) {
      const link = srv && srv.dataLink;
      if (!link || !String(link).startsWith("http")) continue;
      const idMatch = String(link).match(/\/e\/([a-z0-9]+)/i);
      if (!idMatch) continue;
      const embedId = idMatch[1];
      const varMatch = String(link).match(/[?&]v=(\d+)/);
      const variant = varMatch ? parseInt(varMatch[1], 10) || 1 : 1;
      const key = `${embedId}:${variant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      embeds.push({ embedId, variant });
    }

    const flixBase = "https://flixcloud.cc";
    const flixHeaders = {
      "User-Agent": USER_AGENT,
      Origin: flixBase,
      Referer: `${flixBase}/`,
    };

    const resolved = await Promise.all(
      embeds.map(({ embedId, variant }) =>
        this.resolveFlix(embedId, variant, flixBase, flixHeaders).catch(() => null)
      )
    );

    return resolved.filter(Boolean);
  }

  async resolveFlix(embedId, variant, flixBase, flixHeaders) {
    const res = await this.client.get(
      `${flixBase}/d/${embedId}/__data.json?v=${variant}`,
      flixHeaders
    );
    if (!res || res.statusCode < 200 || res.statusCode >= 300 || !res.body) {
      return null;
    }

    const root = JSON.parse(res.body);
    const data = root && root.nodes && root.nodes[1] && root.nodes[1].data;
    if (!Array.isArray(data) || !data[0]) return null;

    const slots = data[0];
    const slot = (obj, key) => {
      if (!obj || typeof obj[key] !== "number") return null;
      return data[obj[key]];
    };

    const videoSlots = slot(slots, "video");
    const downloadSlots = slot(slots, "download");
    if (!videoSlots || !downloadSlots) return null;

    const fileId = slot(videoSlots, "fileId");
    const rawBase = slot(downloadSlots, "base");
    const base =
      rawBase && String(rawBase).startsWith("https://") ? rawBase : flixBase;
    const token = slot(downloadSlots, "token");
    const disabled = slot(downloadSlots, "disabled") === true;
    if (!fileId || !token || disabled) return null;

    const resolution = String(slot(videoSlots, "resolution") || "");
    const size = slot(videoSlots, "sizeHuman");
    const typeLabel = variant === 3 ? "Hardsub" : "Sub & Dub";
    const resMatch = resolution.match(/(\d{3,4}p)/);
    const resPart = resMatch ? resMatch[1] : "HD";
    const sizePart = size ? ` (${size})` : "";

    const streamUrl = `${base}/download/${fileId}?token=${token}`;
    return {
      url: streamUrl,
      originalUrl: streamUrl,
      quality: `ReAnime - ${typeLabel} ${resPart}${sizePart}`,
      headers: flixHeaders,
    };
  }

  // ============================== Filters ===============================

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { type_name: "SelectFilterOption", name: "Popular", value: "popularity_desc" },
          { type_name: "SelectFilterOption", name: "Trending", value: "trending_desc" },
          { type_name: "SelectFilterOption", name: "Top Rated", value: "score_desc" },
          { type_name: "SelectFilterOption", name: "Newest", value: "newest" },
        ],
      },
    ];
  }
}
