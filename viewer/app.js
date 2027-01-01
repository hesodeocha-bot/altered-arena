(function () {
  const stripMd = s => String(s ?? "").replace(/\*\*/g, "");
  const esc = s => stripMd(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  const TIMING_JP = {
    ALL: "すべて",
    PASSIVE: "常時",
    PRE_TURN: "ターン開始",
    FREE: "予備",
    MOVE: "移動",
    ACTION: "主行動",
    ATTACK_MOD: "攻撃時",
    ON_HIT: "命中時",
    REACTION: "被弾時",
    ON_FATAL: "致命時"
  };

  const ORIGIN_JP = { common: "共通", gear: "装備", personal: "個人" };

  function fmtPfLabel(s) {
    if (s.pfMode === "free" || (s.pfCost === 0 && s.pfMode !== "weapon" && s.pfMode !== "range")) return "消費PF 0";
    if (s.pfMode === "add") return `武器PF +${s.pfCost}`;
    if (s.pfMode === "range") return `追加PF ${s.pfCost}～`;
    if (s.pfMode === "weapon") return "使用武器PF";
    return `消費PF ${s.pfCost}`;
  }

  const DB = {
    version: null, tags: [], arenas: [], gears: [], skills: [], states: [], characters: [], matches: [],
    coreMd: "", schemaMd: "",
    tagById: {}, gearById: {}, gearByName: {}, skillById: {}, skillByName: {}, stateByName: {}, charById: {}
  };

  let CURRENT_MATCH = null;
  let CURRENT_UNITS = {};
  let ACTIVE_TURN = "all";
  let ACTIVE_DB_TAB = "skills";
  let SKILL_FILTER = "ALL";
  const PICK_A = [];
  const PICK_B = [];
  let TOKEN_RE = null;

  const $ = id => document.getElementById(id);

  const fetchJson = async url => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`${url} (${r.status})`);
    return r.json();
  };
  const fetchText = async url => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`${url} (${r.status})`);
    return r.text();
  };

  async function init() {
    try {
      const [ver, tags, arenas, gears, sCom, sGear, sPer, states, charIdx, matchIdx, coreMd, schemaMd] = await Promise.all([
        fetchJson("./db/version.json"),
        fetchJson("./db/tags.json"),
        fetchJson("./db/arenas.json"),
        fetchJson("./db/gears.json"),
        fetchJson("./db/skills/common.json"),
        fetchJson("./db/skills/gear.json"),
        fetchJson("./db/skills/personal.json"),
        fetchJson("./db/states.json"),
        fetchJson("./db/characters/index.json").catch(() => []),
        fetchJson("./matches/index.json").catch(() => []),
        fetchText("./rules/core.md"),
        fetchText("./rules/schema.md")
      ]);

      DB.version = ver;
      DB.tags = tags;
      DB.arenas = arenas;
      DB.gears = gears;
      DB.skills = [...sCom, ...sGear, ...sPer];
      DB.states = states;
      DB.matches = matchIdx;
      DB.coreMd = coreMd;
      DB.schemaMd = schemaMd;

      DB.characters = await Promise.all(
        charIdx.filter(c => c.active !== false).map(c => fetchJson(`./db/characters/${c.file}`))
      );

      DB.tags.forEach(t => DB.tagById[t.id] = t);
      DB.gears.forEach(g => { DB.gearById[g.id] = g; DB.gearByName[g.name] = g; });
      DB.skills.forEach(s => { DB.skillById[s.id] = s; DB.skillByName[s.name] = s; });
      DB.states.forEach(st => DB.stateByName[st.name] = st);
      DB.characters.forEach(c => DB.charById[c.id] = c);

      const keys = [...new Set([...Object.keys(DB.skillByName), ...Object.keys(DB.stateByName)])]
        .filter(Boolean).sort((a, b) => b.length - a.length);
      TOKEN_RE = keys.length ? new RegExp("(" + keys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g") : null;

      $("dbVersionBadge").textContent = "v" + ver.version;
      renderArchiveSelect();
      renderBuilder();
      renderDb();
      renderReplay();
    } catch (e) {
      const box = $("loadError");
      box.textContent = "DB読込エラー: " + e.message;
      box.classList.remove("hidden");
    }
  }

  function fmtText(raw) {
    const s = esc(raw);
    if (!TOKEN_RE) return s;
    return s.replace(TOKEN_RE, m => {
      if (DB.skillByName[m]) return `<span class="tip" tabindex="0" data-skill="${esc(m)}">${esc(m)}</span>`;
      if (DB.stateByName[m]) return `<span class="tip-state" tabindex="0" data-state="${esc(m)}">${esc(m)}</span>`;
      return m;
    });
  }

  const skillChip = id => {
    const s = DB.skillById[id];
    if (!s) return esc(id);
    return `<span class="tip" tabindex="0" data-skill="${esc(s.name)}">${esc(s.name)}</span>`;
  };
  const gearChip = raw => {
    const [id, cnt] = String(raw).split(":");
    const g = DB.gearById[id];
    if (!g) return esc(raw);
    return `<span class="tip-gear" tabindex="0" data-gear="${esc(id)}">${esc(g.name)}${cnt ? "×" + esc(cnt) : ""}</span>`;
  };

  // Popup
  const popup = $("infoPopup");
  function showPopup(el, x, y) {
    const sk = el.dataset.skill;
    const st = el.dataset.state;
    const gr = el.dataset.gear;
    const un = el.dataset.unit;
    if (un && CURRENT_UNITS[un]) {
      const u = CURRENT_UNITS[un];
      const master = u.charId ? DB.charById[u.charId] : null;
      const statsPills = master
        ? `<span class="pop-pill">格闘 ${master.stats.melee}</span><span class="pop-pill">射撃 ${master.stats.ranged}</span><span class="pop-pill">機動 ${master.stats.mobility}</span><span class="pop-pill">感覚 ${master.stats.sense}</span><span class="pop-pill">戦術 ${master.stats.tactics}</span>`
        : String(u.stats || "").split(/\s+/).filter(Boolean).map(p => `<span class="pop-pill">${esc(p)}</span>`).join("");
      const note = master?.profile?.personality ? `<div class="pop-note">${esc(master.profile.personality)}</div>` : "";
      popup.innerHTML = `<div class="popup-title">[${esc(u.id)}] ${esc(u.name)}</div>
        <div class="pop-pf-grid">
          <div class="pop-pf-cell"><span class="pop-pf-lbl">プロテクション</span><span class="pop-pf-val">${u.pr}</span></div>
          <div class="pop-pf-cell"><span class="pop-pf-lbl">活性PF</span><span class="pop-pf-val">${u.pf}</span></div>
          <div class="pop-pf-cell"><span class="pop-pf-lbl">フィーラー</span><span class="pop-pf-val">${u.feeler ?? "-"}</span></div>
        </div>
        <div class="pop-pills">${statsPills}</div>
        <div class="pop-row"><span class="pop-lbl">装備</span>${esc(u.gear || "")}</div>
        <div class="pop-row"><span class="pop-lbl">スキル</span>${esc(u.skills || u.personal || "")}</div>${note}`;
    } else if (sk && DB.skillByName[sk]) {
      const d = DB.skillByName[sk];
      const tJp = TIMING_JP[d.timing] || d.timing;
      const altJp = d.altTiming ? ` / ${TIMING_JP[d.altTiming] || d.altTiming}` : "";
      popup.innerHTML = `<div class="popup-title">${esc(d.name)}</div>
        <div class="db-meta">${esc(ORIGIN_JP[d.origin] || d.origin)} ／ ${esc(tJp + altJp)} ／ ${esc(fmtPfLabel(d))} ／ ${d.stackable ? "重複可" : "排他"}</div>
        <div class="db-meta">条件：${esc(d.require)}</div>
        <div>${esc(d.summary)}</div>`;
    } else if (st && DB.stateByName[st]) {
      const d = DB.stateByName[st];
      popup.innerHTML = `<div class="popup-title">状態：${esc(d.name)}</div><div>${esc(d.desc)}</div>`;
    } else if (gr && DB.gearById[gr]) {
      const g = DB.gearById[gr];
      popup.innerHTML = `<div class="popup-title">${esc(g.name)}（${g.category === "melee" ? "白兵" : "射撃"}）</div>
        <div class="db-meta">威力:${g.dmg} ／ 射程:${g.range} ／ 弾速:${g.speed} ／ ガード:${g.guard} ／ 消費PF:${g.pfCost}</div>
        <div class="db-meta">スキル：${(g.skills || []).map(id => esc(DB.skillById[id]?.name || id)).join(", ")}</div>
        <div>${esc(g.desc)}</div>`;
    } else return;
    popup.classList.remove("hidden");
    const r = popup.getBoundingClientRect();
    popup.style.left = Math.min(window.innerWidth - r.width - 10, Math.max(10, x + 12)) + "px";
    popup.style.top = Math.min(window.innerHeight - r.height - 10, Math.max(10, y + 12)) + "px";
  }
  document.addEventListener("mouseover", e => {
    const t = e.target.closest("[data-unit],[data-skill],[data-state],[data-gear]");
    if (t) showPopup(t, e.clientX, e.clientY);
  });
  document.addEventListener("mouseout", e => {
    if (e.target.closest("[data-unit],[data-skill],[data-state],[data-gear]")) popup.classList.add("hidden");
  });
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-unit],[data-skill],[data-state],[data-gear]");
    if (t) showPopup(t, e.clientX, e.clientY);
    else popup.classList.add("hidden");
  });

  // Main Tabs
  document.querySelectorAll(".main-tab").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll(".main-tab").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
      btn.classList.add("active");
      $("view-" + btn.dataset.view).classList.add("active");
    };
  });

  // Archive & JSON Loader
  function renderArchiveSelect() {
    const sel = $("archiveSelect");
    sel.innerHTML = `<option value="">アーカイブ (${DB.matches.length}件)...</option>` +
      DB.matches.map(m => `<option value="${esc(m.file)}">${esc(m.date)} | ${esc(m.teamA)} vs ${esc(m.teamB)} (v${esc(m.dbVersion)})</option>`).join("");
    sel.onchange = async () => {
      if (!sel.value) return;
      try {
        CURRENT_MATCH = await fetchJson(`./matches/${sel.value}`);
        ACTIVE_TURN = "all";
        renderReplay();
      } catch (err) {
        $("jsonErr").textContent = "読込失敗: " + err.message;
      }
    };
  }

  function extractJsonString(input) {
    const s = String(input || "").trim();
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return s;
    return s.slice(start, end + 1);
  }

  $("togglePasteBtn").onclick = () => $("pasteArea").classList.toggle("hidden");
  $("clearJsonBtn").onclick = () => { $("jsonInput").value = ""; $("jsonErr").textContent = ""; };
  $("playJsonBtn").onclick = () => {
    try {
      CURRENT_MATCH = JSON.parse(extractJsonString($("jsonInput").value));
      ACTIVE_TURN = "all";
      $("jsonErr").textContent = "";
      $("pasteArea").classList.add("hidden");
      renderReplay();
    } catch (e) {
      $("jsonErr").textContent = "JSONエラー: " + e.message;
    }
  };

  // Prompt Builder
  function renderBuilder() {
    const renderSide = (elId, arr, other, cls) => {
      $(elId).innerHTML = DB.characters.map(c => {
        const picked = arr.includes(c.id);
        const blocked = other.includes(c.id) || (!picked && arr.length >= 3);
        return `<button class="char-chip ${picked ? cls : ""} ${blocked ? "disabled" : ""}" data-id="${esc(c.id)}" ${blocked ? "disabled" : ""}>
          <div class="c-name">${esc(c.callName)}</div>
          <div class="c-sub">${esc((c.tags || []).join(" / "))}</div>
        </button>`;
      }).join("");
      $(elId).querySelectorAll(".char-chip").forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.id;
          const i = arr.indexOf(id);
          if (i >= 0) arr.splice(i, 1);
          else if (arr.length < 3 && !other.includes(id)) arr.push(id);
          renderBuilder();
        };
      });
    };
    renderSide("pickTeamA", PICK_A, PICK_B, "sel-a");
    renderSide("pickTeamB", PICK_B, PICK_A, "sel-b");

    const aSel = $("arenaSelect");
    const prev = aSel.value;
    aSel.innerHTML = `<option value="RANDOM">ランダム</option>` +
      DB.arenas.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("");
    if (prev) aSel.value = prev;
  }

  $("randMatchBtn").onclick = () => {
    PICK_A.length = 0; PICK_B.length = 0;
    const pool = [...DB.characters].sort(() => Math.random() - 0.5).slice(0, 6);
    pool.slice(0, 3).forEach(c => PICK_A.push(c.id));
    pool.slice(3, 6).forEach(c => PICK_B.push(c.id));
    renderBuilder();
  };
  $("resetMatchBtn").onclick = () => { PICK_A.length = 0; PICK_B.length = 0; renderBuilder(); $("promptPreview").value = ""; };

  function buildPromptParts() {
    const selectedChars = [...PICK_A, ...PICK_B].map(id => DB.charById[id]).filter(Boolean);
    const gearIds = new Set();
    const skillIds = new Set(DB.skills.filter(s => s.origin === "common").map(s => s.id));
    selectedChars.forEach(c => {
      (c.gears || []).forEach(g => gearIds.add(String(g).split(":")[0]));
      (c.skills || []).forEach(s => skillIds.add(s));
    });
    const usedGears = [...gearIds].map(id => DB.gearById[id]).filter(Boolean);
    usedGears.forEach(g => (g.skills || []).forEach(s => skillIds.add(s)));
    const usedSkills = [...skillIds].map(id => DB.skillById[id]).filter(Boolean);

    const aVal = $("arenaSelect").value;
    const targetArenas = aVal === "RANDOM" ? DB.arenas : DB.arenas.filter(a => a.id === aVal);
    const tagIds = new Set();
    targetArenas.forEach(a => (a.tags || []).forEach(t => tagIds.add(t)));
    const usedTags = [...tagIds].map(id => DB.tagById[id]).filter(Boolean);

    const sys = [
      DB.coreMd.trim(),
      "\n## 状態定義\n" + DB.states.map(s => `- ${s.name}: ${s.desc}`).join("\n"),
      "\n" + DB.schemaMd.trim()
    ].join("\n\n");

    const rawA = ($("teamAName").value || "").trim();
    const rawB = ($("teamBName").value || "").trim();
    const autoA = !rawA || rawA === "スクワッドA";
    const autoB = !rawB || rawB === "スクワッドB";

    const now = new Date();
    const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;

    const cardObj = {
      date: today,
      dbVersion: DB.version.version,
      teamA: { name: autoA ? "AUTO（メンバー構成に合うカタカナ12文字程度のオリジナル名を即興命名）" : rawA, members: PICK_A.map(id => DB.charById[id]) },
      teamB: { name: autoB ? "AUTO（メンバー構成に合うカタカナ12文字程度のオリジナル名を即興命名）" : rawB, members: PICK_B.map(id => DB.charById[id]) },
      arenaChoice: aVal === "RANDOM" ? "下記から1つランダム選出" : aVal,
      memo: $("matchMemo").value || ""
    };

    const card = [
      "# 試合リクエスト（DB v" + DB.version.version + "）",
      "以下のデータだけを使い、JSONコードブロック1つで試合結果を出力すること。",
      "## 対戦カード\n" + JSON.stringify(cardObj),
      "## 対象エリア\n" + targetArenas.map(a => JSON.stringify(a)).join("\n"),
      "## 適用タグ\n" + usedTags.map(t => JSON.stringify(t)).join("\n"),
      "## 使用オルタギア\n" + usedGears.map(g => JSON.stringify(g)).join("\n"),
      "## 適用スキル\n" + usedSkills.map(s => JSON.stringify(s)).join("\n")
    ].join("\n\n");

    return { sys, card, full: sys + "\n\n---\n\n" + card };
  }

  async function copyOut(text, label) {
    $("promptPreview").value = text;
    try {
      await navigator.clipboard.writeText(text);
      $("copyStatus").textContent = `✓ ${label} をコピーしました（${text.length.toLocaleString()}文字）`;
    } catch {
      $("promptPreview").select();
      $("copyStatus").textContent = `下の欄からコピーしてください（${text.length.toLocaleString()}文字）`;
    }
  }

  $("copySysPromptBtn").onclick = () => copyOut(buildPromptParts().sys, "共通部");
  $("copyCardPromptBtn").onclick = () => {
    if (PICK_A.length !== 3 || PICK_B.length !== 3) { $("copyStatus").textContent = "※ Squad A・Bそれぞれ3人選んでください"; return; }
    copyOut(buildPromptParts().card, "差分部");
  };
  $("copyFullPromptBtn").onclick = () => {
    if (PICK_A.length !== 3 || PICK_B.length !== 3) { $("copyStatus").textContent = "※ Squad A・Bそれぞれ3人選んでください"; return; }
    copyOut(buildPromptParts().full, "フルプロンプト");
  };

  // Database View
  document.querySelectorAll(".sub-tab").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll(".sub-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      ACTIVE_DB_TAB = btn.dataset.db;
      renderDb();
    };
  });

  function renderDb() {
    const f = $("dbFilters");
    const box = $("dbContainer");
    if (ACTIVE_DB_TAB === "skills") {
      const timings = ["ALL", "PASSIVE", "PRE_TURN", "FREE", "MOVE", "ACTION", "ATTACK_MOD", "ON_HIT", "REACTION", "ON_FATAL"];
      f.innerHTML = timings.map(t => `<button class="sub-tab ${SKILL_FILTER === t ? "active" : ""}" data-t="${t}">${esc(TIMING_JP[t])}</button>`).join("");
      f.querySelectorAll("button").forEach(b => b.onclick = () => { SKILL_FILTER = b.dataset.t; renderDb(); });
      const list = SKILL_FILTER === "ALL" ? DB.skills : DB.skills.filter(s => s.timing === SKILL_FILTER || s.altTiming === SKILL_FILTER);
      box.innerHTML = list.map(s => {
        const tJp = TIMING_JP[s.timing] || s.timing;
        const altJp = s.altTiming ? ` / ${TIMING_JP[s.altTiming] || s.altTiming}` : "";
        return `<div class="db-card">
          <div class="db-card-head"><span class="db-name">${esc(s.name)}</span><span class="badge t-${esc(s.timing)}">${esc(tJp + altJp)}</span></div>
          <div class="db-meta">${esc(ORIGIN_JP[s.origin] || s.origin)} ／ ${esc(fmtPfLabel(s))} ／ ${s.stackable ? "重複可" : "排他"}</div>
          <div class="db-meta">条件：${esc(s.require)}</div>
          <div>${esc(s.summary)}</div>
        </div>`;
      }).join("");
    } else if (ACTIVE_DB_TAB === "gears") {
      f.innerHTML = "";
      box.innerHTML = DB.gears.map(g => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(g.name)}</span><span class="badge">${g.category === "melee" ? "白兵" : "射撃"}</span></div>
        <div class="stat-mini">
          <span class="stat-pill">威力 ${g.dmg}</span><span class="stat-pill">射程 ${g.range}</span>
          <span class="stat-pill">弾速 ${g.speed}</span><span class="stat-pill">ガード ${g.guard}</span>
          <span class="stat-pill">消費PF ${g.pfCost}</span>${g.movePen ? `<span class="stat-pill">移動ペナ ${g.movePen}</span>` : ""}
        </div>
        <div class="db-meta">スキル：${(g.skills || []).map(skillChip).join("、")}</div>
        <div>${esc(g.desc)}</div>
      </div>`).join("");
    } else if (ACTIVE_DB_TAB === "characters") {
      f.innerHTML = "";
      box.innerHTML = DB.characters.map(c => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(c.name)}</span><span class="badge">${esc((c.tags || []).join(" / "))}</span></div>
        <div class="stat-table">
          <div class="stat-cell"><span class="stat-cell-lbl">プロテクション</span><span class="stat-cell-val">${c.pf.pr}</span></div>
          <div class="stat-cell"><span class="stat-cell-lbl">活性PF</span><span class="stat-cell-val">${c.pf.pf}</span></div>
          <div class="stat-cell"><span class="stat-cell-lbl">フィーラー</span><span class="stat-cell-val">${c.pf.feeler}</span></div>
        </div>
        <div class="stat-mini">
          <span class="stat-pill">格闘 ${c.stats.melee}</span>
          <span class="stat-pill">射撃 ${c.stats.ranged}</span>
          <span class="stat-pill">機動 ${c.stats.mobility}</span>
          <span class="stat-pill">感覚 ${c.stats.sense}</span>
          <span class="stat-pill">戦術 ${c.stats.tactics}</span>
        </div>
        <div class="db-meta">装備：${(c.gears || []).map(gearChip).join("、")}</div>
        <div class="db-meta">スキル：${(c.skills || []).map(skillChip).join("、")}</div>
      </div>`).join("");
    } else if (ACTIVE_DB_TAB === "arenas") {
      f.innerHTML = "";
      box.innerHTML = DB.arenas.map(a => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(a.name)}</span><span class="badge">${a.gimmick ? "ギミック有" : "通常"}</span></div>
        <div class="stat-mini">${(a.tags || []).map(t => `<span class="stat-pill">${esc(DB.tagById[t]?.name || t)}</span>`).join("")}</div>
        ${a.gimmick ? `<div class="db-meta">ギミック：${esc(a.gimmick.name)}（${a.gimmick.cycle === "even" ? "偶数ターン" : "毎ターン"}） ／ 回避条件：${a.gimmick.pass.map(p => `${({ sense: "感覚", mobility: "機動", tactics: "戦術", feeler: "フィーラー" }[p.stat] || p.stat)}${p.min}以上`).join(" または ")}</div>` : ""}
        <div>${esc(a.desc)}</div>
      </div>`).join("");
    } else {
      f.innerHTML = "";
      box.innerHTML = DB.states.map(s => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(s.name)}</span></div>
        <div>${esc(s.desc)}</div>
      </div>`).join("");
    }
  }

  // Replay Helpers
  const coordXY = c => {
    const m = String(c).trim().match(/^([A-H])([1-8])$/);
    return m ? ["ABCDEFGH".indexOf(m[1]) * 100 + 50, (Number(m[2]) - 1) * 100 + 50] : null;
  };
  const cellCls = t => ({ "..": "t-plain", "##": "t-wall", "^^": "t-high", "~~": "t-gimmick", "XX": "t-out", "@@": "t-smoke", "!!": "t-trap" }[t] || "t-plain");

  function applyOverlays(grid, overlays) {
    Object.entries(overlays || {}).forEach(([k, v]) => {
      if (/^[A-H][1-8]$/.test(k) && typeof v === "string") {
        const cm = k.match(/^([A-H])([1-8])$/);
        grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = v;
      } else if (Array.isArray(v)) {
        v.forEach(c => {
          const cm = String(c).match(/^([A-H])([1-8])$/);
          if (cm) grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = k;
        });
      } else if (typeof v === "string" && /^[A-H][1-8]$/.test(v)) {
        const cm = v.match(/^([A-H])([1-8])$/);
        grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = k;
      }
    });
  }

  function renderMoveSvg(moves) {
    if (!moves || !moves.length) return "";
    const lines = moves.map(mv => {
      const pts = (mv.path || []).map(coordXY).filter(Boolean);
      if (pts.length < 2) return "";
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const dx = last[0] - prev[0];
      const dy = last[1] - prev[1];
      const len = Math.hypot(dx, dy);
      if (len > 40) {
        pts[pts.length - 1] = [Math.round(last[0] - (dx / len) * 28), Math.round(last[1] - (dy / len) * 28)];
      }
      const isA = String(mv.id).startsWith("A");
      const color = isA ? "#334155" : "#c05621";
      const marker = isA ? "arrow-a" : "arrow-b";
      return `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="${color}" stroke-width="5.5" stroke-opacity="0.85" stroke-dasharray="12 6" marker-end="url(#${marker})" />`;
    }).join("");
    return `<svg class="path-svg" viewBox="0 0 800 800" preserveAspectRatio="none">
      <defs>
        <marker id="arrow-a" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#334155"/></marker>
        <marker id="arrow-b" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#c05621"/></marker>
      </defs>
      ${lines}
    </svg>`;
  }

  function renderQuoteBlock(arr, uByName) {
    if (!Array.isArray(arr) || !arr.length) return "";
    return `<div class="quote-block">${arr.map(q => {
      const raw = stripMd(q).trim();
      const m = raw.match(/^([^「『]+?)\s*(「[\s\S]*」|『[\s\S]*』)$/);
      if (m) {
        const sp = m[1].trim();
        const body = m[2].trim();
        const u = uByName[sp];
        const sideCls = u ? (u.side === "A" ? "side-a" : "side-b") : "";
        const unitAttr = u ? ` data-unit="${esc(u.id)}" tabindex="0"` : "";
        return `<div class="quote-bubble-row">
          <div class="quote-speaker-badge ${sideCls}"${unitAttr}>${esc(sp)}</div>
          <div class="quote-bubble ${sideCls}">${esc(body)}</div>
        </div>`;
      }
      return `<div class="quote-bubble-row"><div class="quote-bubble">${esc(raw)}</div></div>`;
    }).join("")}</div>`;
  }

  function parseEventHtml(ev) {
    const txt = stripMd(ev.text || "");
    if (/PROTECTION DEPLETED|BOUNDARY VIOLATION/i.test(txt) || ev.type === "down") {
      return `<div class="sys-voice">${esc(txt)}</div>`;
    }
    const rawTy = ev.under ? "under" : (/^クラック(?:成否)?判定/.test(txt) ? "crack" : (ev.type || "act"));
    const lines = txt.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const head = lines[0] || "";
    const body = lines.slice(1);
    const lblMap = { move: "MOVE", hit: "HIT", miss: "MISS", state: "STATE", act: "ACT", action: "ACT", prep: "PREP", scan: "SCAN", env: "ENV", ambush: "AMBUSH", guard: "GUARD", intercept: "INTERCEPT", counter: "COUNTER", crack: "CRACK", trap: "TRAP", under: "UNDER" };
    const badgeLbl = lblMap[rawTy] || rawTy.toUpperCase();

    const flags = [];
    if (ev.ghost) flags.push(`<span class="ev-flag f-ghost">GHOST</span>`);
    if (ev.ambush && rawTy !== "ambush") flags.push(`<span class="ev-flag f-ambush">AMBUSH</span>`);
    if (ev.leak) flags.push(`<span class="ev-flag f-leak">GHOST LEAK</span>`);
    if (ev.counter && rawTy !== "counter") flags.push(`<span class="ev-flag">COUNTER</span>`);
    if (ev.crack && rawTy !== "crack") flags.push(`<span class="ev-flag f-crack">CRACK!!</span>`);
    const isSpecial = Boolean(ev.ghost || ev.ambush || ev.leak || ev.counter || ev.crack);

    const details = body.map((line, i) => {
      const isLast = i === body.length - 1;
      if (!isLast && /【[^】]+】/.test(line)) {
        const pm = line.match(/^([\s\S]*?)\s*[｜|]\s*([\s\S]+)$/);
        const core = (pm ? pm[1] : line).trim();
        const apply = pm ? pm[2].trim() : "";
        const coreHtml = fmtText(core).replace(/【([^】]+)】/g, (_, v) => `<span class="judge-val">${esc(v)}</span>`);
        const applyHtml = apply ? `<span class="judge-apply"><span class="apply-lbl">適用</span>${apply.split(/[・,、]/).map(x => x.trim()).filter(Boolean).map(p => `<span class="apply-chip">${fmtText(p)}</span>`).join("")}</span>` : "";
        return `<div class="ev-line-judge"><span class="judge-core">${coreHtml}</span>${applyHtml}</div>`;
      }
      if (isLast && !/^【/.test(line)) {
        const resHtml = fmtText(line.replace(/^結果[\s：:]+/, ""))
          .replace(/(PR\s*-\d+(?:ダメージ)?)/g, '<span class="dmg-hi">$1</span>');
        return `<div class="ev-line-res">${resHtml}</div>`;
      }
      return `<div>${fmtText(line)}</div>`;
    }).join("");

    return `<div class="ev-row type-${esc(rawTy)}${isSpecial ? " is-special" : ""}">
      <div class="ev-head">
        <span class="ev-badge ${esc(rawTy)}">${esc(badgeLbl)}</span>
        ${flags.join("")}
        <span class="ev-title">${fmtText(head)}</span>
        ${ev.pf ? `<span class="pf-chip">${esc(ev.pf)}</span>` : ""}
      </div>
      ${details ? `<div class="ev-details">${details}</div>` : ""}
    </div>`;
  }

  function renderRoster(team, side) {
    return `<div class="roster-col ${side}">
      <div class="roster-title">${esc(team.name)} 編成一覧</div>
      ${(team.roster || []).map(u => `<div class="roster-card">
        <div class="roster-head"><span><span class="tip-unit" tabindex="0" data-unit="${esc(u.id)}">[${esc(u.id)}]</span> <span class="tip-unit" tabindex="0" data-unit="${esc(u.id)}">${esc(u.name)}</span></span><span>PR:${u.pr} / PF:${u.pf} / フィーラー:${u.feeler ?? "-"}</span></div>
        <div class="roster-meta">能力：${esc(u.stats || "")}<br>装備：${esc(u.gear || "")}<br>個人スキル：${fmtText(u.skills || u.personal || "")}</div>
      </div>`).join("")}
    </div>`;
  }

  function renderReplay() {
    const root = $("replayContainer");
    const m = CURRENT_MATCH;
    if (!m) {
      CURRENT_UNITS = {};
      root.innerHTML = `<div class="empty">試合データがありません。アーカイブを選ぶか、「JSON貼付」から試合JSONを読み込んでください。</div>`;
      return;
    }

    const uMap = {};
    const uByName = {};
    const register = (team, side) => (team?.roster || []).forEach(u => {
      const obj = { ...u, side };
      uMap[u.id] = obj;
      if (u.name) uByName[u.name] = obj;
      if (u.callName) uByName[u.callName] = obj;
      if (u.firstName) uByName[u.firstName] = obj;
    });
    register(m.teamA, "A");
    register(m.teamB, "B");
    CURRENT_UNITS = uMap;

    const livePr = {};
    const livePf = {};
    const liveDown = {};
    const prevEnd = {};
    let prevStats = {};
    Object.values(uMap).forEach(u => { livePr[u.id] = u.pr; livePf[u.id] = u.pf; liveDown[u.id] = false; });

    const destroyed = new Set();
    let lastOverlays = {};
    const baseMap = m.arena?.baseMap || [];

    const arenaTags = (m.arena?.tags || []).map(t => `<span class="arena-tag-chip">${esc(DB.tagById[t]?.name || t)}</span>`).join("");

    let html = `<div class="header-card">
      <div class="title-sub">ALTERED ARENA 戦術リプレイ</div>
      <div class="match-title"><span class="badge-a">${esc(m.teamA.name)}</span><span>VS</span><span class="badge-b">${esc(m.teamB.name)}</span></div>
      <div class="brief-arena">
        <div class="arena-sel-head">戦闘エリア：${esc(m.arena?.name || "")}（DB v${esc(m.dbVersion || DB.version?.version || "?")}）</div>
        ${arenaTags ? `<div class="arena-tags">${arenaTags}</div>` : ""}
        <div class="brief-sub">${esc(m.arena?.effects || "")}</div>
      </div>
      <div class="roster-grid">
        ${renderRoster(m.teamA, "a")}
        ${renderRoster(m.teamB, "b")}
      </div>
    </div>
    <div class="nav-bar">
      <button class="turn-btn ${ACTIVE_TURN === "all" ? "active" : ""}" data-t="all">全ターン表示</button>
      ${(m.turns || []).map(t => `<button class="turn-btn ${ACTIVE_TURN === String(t.turn) ? "active" : ""}" data-t="${t.turn}">第${t.turn}ターン</button>`).join("")}
      <button class="turn-btn ${ACTIVE_TURN === "res" ? "active" : ""}" data-t="res">試合結果</button>
    </div>`;

    (m.turns || []).forEach(t => {
      const byId = {};
      (t.stats || []).forEach(s => byId[s.id] = s);
      const moveStart = {};
      (t.moves || []).forEach(mv => { if (mv.path?.length >= 2 && !moveStart[mv.id]) moveStart[mv.id] = mv.path[0]; });

      const startStats = ["A-1", "A-2", "A-3", "B-1", "B-2", "B-3"].map(id => {
        const base = uMap[id];
        if (!base) return null;
        const prev = prevStats[id];
        const cur = byId[id];
        const down = Boolean(liveDown[id]);
        const rawSt = cur?.states !== undefined ? cur.states : (cur?.state !== undefined ? cur.state : (prev?.state ?? "平常"));
        const stateStr = Array.isArray(rawSt) ? (rawSt.length ? rawSt.join(", ") : "平常") : (rawSt || "平常");
        const startPos = down ? "脱落" : (moveStart[id] || prevEnd[id] || cur?.pos || prev?.pos || "-");
        return {
          id,
          name: base.name,
          side: base.side,
          pos: startPos,
          pr: down ? 0 : livePr[id],
          maxPr: base.pr,
          pf: cur?.pf !== undefined ? Number(cur.pf) : (livePf[id] ?? base.pf),
          maxPf: base.pf,
          equipped: cur?.equipped ?? prev?.equipped ?? "",
          stored: cur?.stored ?? prev?.stored ?? [],
          state: down ? "脱落" : stateStr,
          down
        };
      }).filter(Boolean);

      prevStats = Object.fromEntries(startStats.map(s => [s.id, s]));

      const logsHtml = (t.logs || []).map(l => {
        const actorUnit = uMap[l.actor];
        const side = actorUnit?.side === "A" ? "a" : "b";
        const pre = Array.isArray(l.quotes) ? [] : (l.quotes?.pre || []);
        const post = Array.isArray(l.quotes) ? l.quotes : (l.quotes?.post || []);

        const prChanges = [];
        (l.events || []).forEach(ev => {
          if (!ev?.pr) return;
          const items = Array.isArray(ev.pr[0]) ? ev.pr : [ev.pr];
          items.forEach(it => {
            if (!Array.isArray(it) || it.length < 2) return;
            const tid = String(it[0]);
            const tu = uMap[tid];
            if (!tu) return;
            const before = livePr[tid];
            const after = it.length === 2 ? Math.max(0, Math.min(tu.pr, before + Number(it[1]))) : Math.max(0, Number(it[2]));
            livePr[tid] = after;
            if (after <= 0) liveDown[tid] = true;
            prChanges.push({ name: tu.name, before, after, max: tu.pr });
          });
        });

        const prPanelHtml = prChanges.length ? `<div class="pr-panel">
          <div class="pr-panel-title">プロテクション変動</div>
          ${prChanges.map(pc => {
            const diff = pc.before - pc.after;
            const remPct = Math.max(0, pc.after / pc.max * 100);
            const lostPct = Math.max(0, diff / pc.max * 100);
            return `<div>
              <div class="pr-change-head"><span>${esc(pc.name)}</span><span class="pr-change-val">PR ${pc.before} → ${pc.after} (${diff >= 0 ? "-" + diff : "+" + Math.abs(diff)})</span></div>
              <div class="pr-gauge-track"><div class="pr-gauge-rem" style="width:${remPct}%"></div><div class="pr-gauge-lost" style="width:${lostPct}%"></div></div>
            </div>`;
          }).join("")}
        </div>` : "";

        return `<div class="log-item log-${side}">
          <div class="log-actor"><span class="tip-unit" tabindex="0" data-unit="${esc(l.actor)}">[${esc(l.actor)}] ${esc(actorUnit?.name || "")}</span></div>
          ${l.plan ? `<div class="log-plan-box"><span class="log-meta-lbl">方針：</span>${fmtText(l.plan)}</div>` : ""}
          ${l.prep ? `<div class="log-meta-line"><span class="log-meta-lbl">準備：</span>${fmtText(l.prep)}</div>` : ""}
          ${renderQuoteBlock(pre, uByName)}
          <div class="ev-list">${(l.events || []).map(parseEventHtml).join("")}</div>
          ${prPanelHtml}
          ${renderQuoteBlock(post, uByName)}
          ${l.voice ? `<div class="sys-voice">${esc(l.voice)}</div>` : ""}
        </div>`;
      }).join("");

startStats.forEach(s => { livePf[s.id] = s.pf; });
      (t.endPhase?.pfRecovery || []).forEach(r => {
        if (!r || !r.id || !uMap[r.id]) return;
        if (r.after != null) livePf[r.id] = Number(r.after);
        else if (r.gain != null) livePf[r.id] = Math.min(uMap[r.id].pf, livePf[r.id] + Number(r.gain));
      });
      (t.moves || []).forEach(mv => { if (mv.path?.length) prevEnd[mv.id] = mv.path[mv.path.length - 1]; });
      (t.destroyed || []).forEach(c => destroyed.add(c));
      if (t.overlays !== undefined && t.overlays !== null) lastOverlays = t.overlays;
      
      if (ACTIVE_TURN === "all" || ACTIVE_TURN === String(t.turn)) {
        const grid = Array.from({ length: 8 }, (_, r) => {
          const line = String(baseMap[r] || "").replace(/^\d+\s*:\s*/, "");
          const cols = line.split(",").map(x => x.trim());
          while (cols.length < 8) cols.push("..");
          return cols.slice(0, 8);
        });
        destroyed.forEach(c => {
          const cm = String(c).match(/^([A-H])([1-8])$/);
          if (cm) grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = "..";
        });
        applyOverlays(grid, lastOverlays);
        const unitAt = {};
        startStats.forEach(s => { if (!s.down) unitAt[s.pos] = s.id; });

        const boardHtml = grid.map((row, r) => row.map((tok, c) => {
          const coord = "ABCDEFGH"[c] + (r + 1);
          const uid = unitAt[coord];
          return `<div class="cell ${cellCls(tok)}">${uid ? `<div class="${uid.startsWith("A") ? "unit-a" : "unit-b"}" tabindex="0" data-unit="${uid}">${uid}</div>` : esc(tok)}</div>`;
        }).join("")).join("");

        const ordHtml = (t.order || []).map(o => {
          const id = typeof o === "string" ? o : o.id;
          const u = uMap[id];
          const label = u?.callName || id;
          return `<span class="order-chip ${id.startsWith("A") ? "a" : "b"}" tabindex="0" data-unit="${esc(id)}">${esc(label)}${typeof o === "object" && o.tactics ? `<span class="order-tac">(戦術${o.tactics})</span>` : ""}</span>`;
        }).join(`<span class="order-sep">▶</span>`);

        const ep = t.endPhase || {};
        const failedList = ep.gimmickFailed || [];
        const failedIds = new Set((failedList.join(" ").match(/[AB]-[1-3]/g) || []));

        html += `<div class="turn-card">
          <div class="turn-head"><span class="turn-num">第${t.turn}ターン</span><span class="env-tag">${esc(m.arena?.name || "")} / ${esc(t.env || "")}</span></div>
          <div class="order-box"><span class="order-lbl">行動順</span>${ordHtml}</div>
          <div class="turn-body">
            <div>
              <div class="map-wrap">
                <div class="map-caption"><span>ターン開始時配置</span><span>矢印：移動経路</span></div>
                <div class="map-grid-outer">
                  <div></div><div class="col-headers">${[..."ABCDEFGH"].map(c => `<div class="coord-lbl">${c}</div>`).join("")}</div>
                  <div class="row-headers">${[1,2,3,4,5,6,7,8].map(n => `<div class="coord-lbl">${n}</div>`).join("")}</div>
                  <div class="board-wrap"><div class="board-cells">${boardHtml}</div>${renderMoveSvg(t.moves)}</div>
                </div>
                <div class="legend"><span>..平地</span><span>##遮蔽</span><span>^^高台</span><span>~~ギミック</span><span>XX場外</span><span>@@煙幕</span><span>!!罠</span></div>
              </div>
              <div class="status-list">${startStats.map(s => `<div class="unit-stat side-${s.side.toLowerCase()} ${s.down ? "down" : ""}">
                <div class="stat-top">
                  <span class="stat-name tip-unit" tabindex="0" data-unit="${s.id}">[${s.id}] ${esc(s.name)}${s.down ? "" : ` (${esc(s.pos)})`}</span>
                  ${s.down ? `<span class="stat-state down-badge">脱落</span>` : (s.state && s.state !== "平常" ? `<span class="stat-state" data-state="${esc(s.state.split(",")[0].trim())}">${esc(s.state)}</span>` : "")}
                </div>
                ${!s.down && s.equipped ? `<div class="stat-gear-row"><div>装着：${esc(s.equipped)}</div>${s.stored?.length ? `<div class="gear-stored">格納：${esc(s.stored.join(", "))}</div>` : ""}</div>` : ""}
                <div class="bars">
                  <div>PR ${s.pr}/${s.maxPr}<div class="bar-bg"><div class="bar-pr" style="width:${Math.max(0, s.pr / s.maxPr * 100)}%"></div></div></div>
                  <div>PF ${s.pf}/${s.maxPf}<div class="bar-bg"><div class="bar-pf" style="width:${Math.max(0, s.pf / s.maxPf * 100)}%"></div></div></div>
                </div>
              </div>`).join("")}</div>
            </div>
            <div class="log-section">
              ${t.turn === 1 ? `<div class="sys-voice">FIELD GENERATION COMPLETE. STANDBY. / FIGHTERS DEPLOYED. COMBAT START!</div>` : ""}
              ${logsHtml}
              <div class="end-phase-box">
                <div class="end-phase-title">ターン終了処理（活性PF自然回復）</div>
                ${ep.gimmick ? `<div>環境ギミック：${fmtText(ep.gimmick)}</div>` : ""}
                ${failedList.length ? `<div class="gimmick-alert-box"><div class="gimmick-alert-head">環境ギミック判定失敗（PF自然回復半減）</div>${failedList.map(x => `<div>${fmtText(x)}</div>`).join("")}</div>` : ""}
                ${(ep.pfRecovery || []).length ? `<div class="pf-rec-list">${ep.pfRecovery.map(r => `<span class="pf-chip ${failedIds.has(r.id) ? "pf-warn" : ""}">${esc(r.id)} ${esc(uMap[r.id]?.callName || "")}: +${r.gain}（回復後 ${r.after}/${uMap[r.id]?.pf ?? 100}）</span>`).join("")}</div>` : ""}
              </div>
              ${t.commentary ? `<div class="commentary-wrap"><div class="commentary-speaker">第${t.turn}ターン<br>実況</div><div class="novel-box">${fmtText(t.commentary)}</div></div>` : ""}
            </div>
          </div>
        </div>`;
      }
    });

    if ((ACTIVE_TURN === "all" || ACTIVE_TURN === "res") && m.result) {
      const r = m.result;
      html += `<div class="result-card">
        <div class="sys-voice">${esc(r.voice || "")}</div>
        <div class="match-title">勝利スクワッド：${esc(r.winner)}（${esc(r.endTurn || "")}）</div>
        <div class="roster-grid">
          <div class="roster-col a"><div class="roster-title">生存ユニット</div><div class="res-list">${(r.survivors || []).map(x => `<div class="res-item">${fmtText(x)}</div>`).join("")}</div></div>
          <div class="roster-col b"><div class="roster-title">脱落記録</div><div class="res-list">${(r.fallen || []).map(x => `<div class="res-item">${fmtText(x)}</div>`).join("")}</div></div>
        </div>
        ${(r.comments || []).length ? `<div class="comment-grid">${r.comments.map(c => `<div class="comment-card ${c.side === "A" ? "a" : "b"}"><div class="comment-name"><span class="tip-unit" tabindex="0" data-unit="${esc(c.id)}">[${esc(c.id)}] ${esc(c.name)}</span></div><div>「${esc(c.text)}」</div></div>`).join("")}</div>` : ""}
        ${r.summary ? `<div class="commentary-wrap" style="margin-top:14px"><div class="commentary-speaker">試合総評<br>MVP</div><div class="novel-box">${fmtText(r.summary)}</div></div>` : ""}
      </div>`;
    }

    root.innerHTML = html;
    root.querySelectorAll(".turn-btn").forEach(b => b.onclick = () => { ACTIVE_TURN = b.dataset.t; renderReplay(); });
  }

  init();
})();
