(function () {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  const DB = {
    version: null, tags: [], arenas: [], gears: [], skills: [], states: [], characters: [], matches: [],
    coreMd: "", schemaMd: "",
    tagById: {}, gearById: {}, skillById: {}, skillByName: {}, stateByName: {}, charById: {}
  };

  let CURRENT_MATCH = null;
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

      const chars = await Promise.all(
        charIdx.filter(c => c.active !== false).map(c => fetchJson(`./db/characters/${c.file}`))
      );
      DB.characters = chars;

      DB.tags.forEach(t => DB.tagById[t.id] = t);
      DB.gears.forEach(g => DB.gearById[g.id] = g);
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
      box.textContent = "DB読込エラー: " + e.message + "（GitHub Pagesまたはローカルサーバー経由で開いてください）";
      box.classList.remove("hidden");
    }
  }

  function fmtText(raw) {
    const s = esc(raw);
    if (!TOKEN_RE) return s;
    return s.replace(TOKEN_RE, m => {
      if (DB.skillByName[m]) return `<span class="tip" data-skill="${esc(m)}">${esc(m)}</span>`;
      if (DB.stateByName[m]) return `<span class="tip-state" data-state="${esc(m)}">${esc(m)}</span>`;
      return m;
    });
  }

  // Popup
  const popup = $("infoPopup");
  function showPopup(el, x, y) {
    const sk = el.dataset.skill;
    const st = el.dataset.state;
    if (sk && DB.skillByName[sk]) {
      const d = DB.skillByName[sk];
      popup.innerHTML = `<div class="popup-title">${esc(d.name)} [${esc(d.timing)}${d.stackable ? " / 重複可" : ""}]</div><div>PF: ${esc(d.pfCost)} (${esc(d.pfMode)}) / ${esc(d.require)}</div><div style="margin-top:4px">${esc(d.summary)}</div>`;
    } else if (st && DB.stateByName[st]) {
      const d = DB.stateByName[st];
      popup.innerHTML = `<div class="popup-title">状態：${esc(d.name)}</div><div>${esc(d.desc)}</div>`;
    } else return;
    popup.classList.remove("hidden");
    const r = popup.getBoundingClientRect();
    popup.style.left = Math.min(window.innerWidth - r.width - 10, Math.max(10, x + 10)) + "px";
    popup.style.top = Math.min(window.innerHeight - r.height - 10, Math.max(10, y + 12)) + "px";
  }
  document.addEventListener("mouseover", e => {
    const t = e.target.closest("[data-skill],[data-state]");
    if (t) showPopup(t, e.clientX, e.clientY);
  });
  document.addEventListener("mouseout", e => {
    if (e.target.closest("[data-skill],[data-state]")) popup.classList.add("hidden");
  });
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-skill],[data-state]");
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

    const cardObj = {
      dbVersion: DB.version.version,
      teamA: { name: $("teamAName").value || "スクワッドA", members: PICK_A.map(id => DB.charById[id]) },
      teamB: { name: $("teamBName").value || "スクワッドB", members: PICK_B.map(id => DB.charById[id]) },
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
      $("copyStatus").textContent = `自動コピー不可のため下の欄へ出力しました。全選択してコピーしてください（${text.length.toLocaleString()}文字）`;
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
      f.innerHTML = timings.map(t => `<button class="sub-tab ${SKILL_FILTER === t ? "active" : ""}" data-t="${t}">${t}</button>`).join("");
      f.querySelectorAll("button").forEach(b => b.onclick = () => { SKILL_FILTER = b.dataset.t; renderDb(); });
      const list = SKILL_FILTER === "ALL" ? DB.skills : DB.skills.filter(s => s.timing === SKILL_FILTER || s.altTiming === SKILL_FILTER);
      box.innerHTML = list.map(s => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(s.name)}</span><span class="badge t-${esc(s.timing)}">${esc(s.timing)}</span></div>
        <div class="db-meta">${esc(s.origin)} / PF:${esc(s.pfCost)} (${esc(s.pfMode)}) / ${s.stackable ? "重複可" : "排他"}</div>
        <div class="db-meta">条件：${esc(s.require)}</div>
        <div>${esc(s.summary)}</div>
      </div>`).join("");
    } else if (ACTIVE_DB_TAB === "gears") {
      f.innerHTML = "";
      box.innerHTML = DB.gears.map(g => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(g.name)}</span><span class="badge">${esc(g.category.toUpperCase())}</span></div>
        <div class="stat-mini">
          <span class="stat-pill">Dmg ${g.dmg}</span><span class="stat-pill">射程 ${g.range}</span>
          <span class="stat-pill">弾速 ${g.speed}</span><span class="stat-pill">Guard ${g.guard}</span>
          <span class="stat-pill">PF ${g.pfCost}</span>${g.movePen ? `<span class="stat-pill">移動ペナ ${g.movePen}</span>` : ""}
        </div>
        <div class="db-meta">スキル：${(g.skills || []).map(id => esc(DB.skillById[id]?.name || id)).join(", ")}</div>
        <div>${esc(g.desc)}</div>
      </div>`).join("");
    } else if (ACTIVE_DB_TAB === "characters") {
      f.innerHTML = "";
      box.innerHTML = DB.characters.map(c => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(c.name)}</span><span class="badge">${esc((c.tags || []).join("/"))}</span></div>
        <div class="stat-mini">
          <span class="stat-pill">PR ${c.pf.pr}</span><span class="stat-pill">PF ${c.pf.pf}</span><span class="stat-pill">F ${c.pf.feeler}</span>
        </div>
        <div class="db-meta">格${c.stats.melee} 射${c.stats.ranged} 機${c.stats.mobility} 感${c.stats.sense} 戦${c.stats.tactics}</div>
        <div class="db-meta">ギア：${(c.gears || []).map(g => { const [id, n] = String(g).split(":"); return esc((DB.gearById[id]?.name || id) + (n ? "×" + n : "")); }).join(", ")}</div>
        <div class="db-meta">スキル：${(c.skills || []).map(s => esc(DB.skillById[s]?.name || s)).join(", ")}</div>
      </div>`).join("");
    } else if (ACTIVE_DB_TAB === "arenas") {
      f.innerHTML = "";
      box.innerHTML = DB.arenas.map(a => `<div class="db-card">
        <div class="db-card-head"><span class="db-name">${esc(a.name)}</span><span class="badge">${a.gimmick ? "GIMMICK" : "STANDARD"}</span></div>
        <div class="stat-mini">${(a.tags || []).map(t => `<span class="stat-pill">${esc(DB.tagById[t]?.name || t)}</span>`).join("")}</div>
        ${a.gimmick ? `<div class="db-meta">ギミック：${esc(a.gimmick.name)} (${esc(a.gimmick.cycle)}) / 通過：${a.gimmick.pass.map(p => `${p.stat}≥${p.min}`).join(" or ")}</div>` : ""}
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

  // Replay Renderer
  const coordXY = c => {
    const m = String(c).match(/^([A-H])([1-8])$/);
    return m ? ["ABCDEFGH".indexOf(m[1]) * 100 + 50, (Number(m[2]) - 1) * 100 + 50] : null;
  };
  const cellCls = t => ({ "..": "t-plain", "##": "t-wall", "^^": "t-high", "~~": "t-gimmick", "XX": "t-out", "@@": "t-smoke", "!!": "t-trap" }[t] || "t-plain");

  function applyOverlays(grid, overlays) {
    Object.entries(overlays || {}).forEach(([k, v]) => {
      if (/^[A-H][1-8]$/.test(k) && typeof v === "string") {
        // 形式A: { "D2": "!!" }
        const cm = k.match(/^([A-H])([1-8])$/);
        grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = v;
      } else if (Array.isArray(v)) {
        // 形式B: { "!!": ["D2", "E2"] }
        v.forEach(c => {
          const cm = String(c).match(/^([A-H])([1-8])$/);
          if (cm) grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = k;
        });
      } else if (typeof v === "string" && /^[A-H][1-8]$/.test(v)) {
        // 形式C: { "!!": "D2" }
        const cm = v.match(/^([A-H])([1-8])$/);
        grid[Number(cm[2]) - 1]["ABCDEFGH".indexOf(cm[1])] = k;
      }
    });
  }

  function renderReplay() {
    const root = $("replayContainer");
    const m = CURRENT_MATCH;
    if (!m) { root.innerHTML = `<div class="empty">試合データがありません。アーカイブを選ぶか、「JSON貼付」から試合JSONを読み込んでください。</div>`; return; }

    const uMap = {};
    (m.teamA?.roster || []).forEach(u => uMap[u.id] = { ...u, side: "A" });
    (m.teamB?.roster || []).forEach(u => uMap[u.id] = { ...u, side: "B" });

    let prevStats = {};
    let prevEnd = {};
    const destroyed = new Set();
    let lastOverlays = {};
    const baseMap = m.arena?.baseMap || [];

    const nav = `<div class="turn-nav">
      <button class="turn-btn ${ACTIVE_TURN === "all" ? "active" : ""}" data-t="all">ALL</button>
      ${(m.turns || []).map(t => `<button class="turn-btn ${ACTIVE_TURN === String(t.turn) ? "active" : ""}" data-t="${t.turn}">T${t.turn}</button>`).join("")}
      <button class="turn-btn ${ACTIVE_TURN === "res" ? "active" : ""}" data-t="res">RESULT</button>
    </div>`;

    let html = `<div class="match-hero">
      <div class="vs-line"><span class="vs-a">${esc(m.teamA.name)}</span><span>VS</span><span class="vs-b">${esc(m.teamB.name)}</span></div>
      <div class="db-meta" style="margin-top:6px">ARENA: ${esc(m.arena?.name || "")} / DB v${esc(m.dbVersion || DB.version?.version || "?")} / ${esc(m.arena?.effects || "")}</div>
    </div>${nav}`;

    (m.turns || []).forEach(t => {
      const byId = {};
      (t.stats || []).forEach(s => byId[s.id] = s);
      const stats = ["A-1", "A-2", "A-3", "B-1", "B-2", "B-3"].map(id => {
        const base = uMap[id];
        const prev = prevStats[id];
        const cur = byId[id];
        if (!base && !prev && !cur) return null;
        const down = Boolean(cur?.down || (cur?.pr != null && cur.pr <= 0) || prev?.down);
        const rawSt = cur?.states !== undefined ? cur.states : (cur?.state !== undefined ? cur.state : (prev?.state ?? "平常"));
        const stateStr = Array.isArray(rawSt) ? (rawSt.length ? rawSt.join(", ") : "平常") : (rawSt || "平常");
        return {
          id,
          name: base?.name || id,
          side: id.startsWith("A") ? "A" : "B",
          pos: down ? "脱落" : (cur?.pos ?? prevEnd[id] ?? prev?.pos ?? "-"),
          pr: down ? 0 : (cur?.pr ?? prev?.pr ?? base?.pr ?? 100),
          maxPr: base?.pr ?? 100,
          pf: cur?.pf ?? prev?.pf ?? base?.pf ?? 100,
          maxPf: base?.pf ?? 100,
          equipped: cur?.equipped ?? prev?.equipped ?? "",
          state: down ? "脱落" : stateStr,
          down
        };
      }).filter(Boolean);
      prevStats = Object.fromEntries(stats.map(s => [s.id, s]));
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
        stats.forEach(s => { if (!s.down) unitAt[s.pos] = s.id; });

        const svgLines = (t.moves || []).map(mv => {
          const pts = (mv.path || []).map(coordXY).filter(Boolean);
          if (pts.length < 2) return "";
          const col = mv.id.startsWith("A") ? "#45d1e8" : "#f27846";
          return `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="${col}" stroke-width="7" stroke-dasharray="14 8" opacity="0.85"/>`;
        }).join("");

        const boardHtml = grid.map((row, r) => row.map((tok, c) => {
          const coord = "ABCDEFGH"[c] + (r + 1);
          const uid = unitAt[coord];
          return `<div class="cell ${cellCls(tok)}">${uid ? `<div class="${uid.startsWith("A") ? "u-a" : "u-b"}">${uid}</div>` : esc(tok)}</div>`;
        }).join("")).join("");

        const ord = (t.order || []).map(o => {
          const id = typeof o === "string" ? o : o.id;
          const label = uMap[id]?.callName || id;
          return `<span class="ord-chip ${id.startsWith("A") ? "a" : "b"}">${esc(label)}${typeof o === "object" && o.tactics ? `(${o.tactics})` : ""}</span>`;
        }).join("▸");

        html += `<div class="turn-card">
          <div class="turn-head"><span class="turn-title">TURN ${t.turn}</span><span class="badge">${esc(t.env || "")}</span></div>
          <div class="order-line">${ord}</div>
          <div class="turn-grid">
            <div>
              <div class="map-box">
                <div class="map-outer">
                  <div></div><div class="col-hdr">${[..."ABCDEFGH"].map(c => `<div class="coord">${c}</div>`).join("")}</div>
                  <div class="row-hdr">${[1,2,3,4,5,6,7,8].map(n => `<div class="coord">${n}</div>`).join("")}</div>
                  <div class="board"><div class="cells">${boardHtml}</div><svg class="svg-layer" viewBox="0 0 800 800">${svgLines}</svg></div>
                </div>
              </div>
              <div class="unit-list">${stats.map(s => `<div class="u-card ${s.side.toLowerCase()} ${s.down ? "down" : ""}">
                <div><strong>[${s.id}] ${esc(s.name)}</strong> (${esc(s.pos)}) ${s.state && s.state !== "平常" ? `<span class="badge">${esc(s.state)}</span>` : ""}</div>
                ${s.equipped ? `<div class="db-meta">装着: ${esc(s.equipped)}</div>` : ""}
                <div class="bar-row">
                  <div>PR ${s.pr}/${s.maxPr}<div class="bar"><div class="bar-pr" style="width:${Math.max(0, s.pr / s.maxPr * 100)}%"></div></div></div>
                  <div>PF ${s.pf}/${s.maxPf}<div class="bar"><div class="bar-pf" style="width:${Math.max(0, s.pf / s.maxPf * 100)}%"></div></div></div>
                </div>
              </div>`).join("")}</div>
            </div>
            <div class="logs">
              ${(t.logs || []).map(l => {
                const side = String(l.actor || "").startsWith("A") ? "a" : "b";
                const qHtml = arr => (arr || []).map(q => `<div class="quote ${side}">${esc(q)}</div>`).join("");
                const pre = Array.isArray(l.quotes) ? [] : (l.quotes?.pre || []);
                const post = Array.isArray(l.quotes) ? l.quotes : (l.quotes?.post || []);
                return `<div class="log-card ${side}">
                  <div class="log-actor">[${esc(l.actor)}] ${esc(uMap[l.actor]?.name || "")}</div>
                  ${l.plan ? `<div class="log-plan">${fmtText(l.plan)}</div>` : ""}
                  ${l.prep ? `<div class="db-meta">準備: ${fmtText(l.prep)}</div>` : ""}
                  ${qHtml(pre)}
                  ${(l.events || []).map(ev => {
                    const ty = ev.under ? "under" : (ev.type || "act");
                    if (ty === "down") return `<div class="sys-voice">${esc(ev.text || "")}</div>`;
                    const lines = String(ev.text || "").split(/\r?\n/).filter(Boolean);
                    const head = lines[0] || "";
                    const body = lines.slice(1);
                    return `<div class="ev">
                      <div class="ev-head"><span class="ev-tag ${esc(ty)}">${esc(ty.toUpperCase())}</span><span class="ev-title">${fmtText(head)}</span>${ev.pf ? `<span class="pf-pill">${esc(ev.pf)}</span>` : ""}</div>
                      ${body.length ? `<div class="ev-body">${body.map((b, i) => `<div class="${i === body.length - 1 ? "ev-res" : ""}">${fmtText(b)}</div>`).join("")}</div>` : ""}
                    </div>`;
                  }).join("")}
                  ${qHtml(post)}
                  ${l.voice ? `<div class="sys-voice">${esc(l.voice)}</div>` : ""}
                </div>`;
              }).join("")}
              ${t.endPhase && (t.endPhase.gimmick || (t.endPhase.pfRecovery || []).length) ? `<div class="end-box"><strong>END PHASE</strong>${t.endPhase.gimmick ? `<div>${fmtText(t.endPhase.gimmick)}</div>` : ""}${(t.endPhase.pfRecovery || []).length ? `<div class="stat-mini">${t.endPhase.pfRecovery.map(r => `<span class="stat-pill">${esc(r.id)} +${r.gain} (${r.after})</span>`).join("")}</div>` : ""}</div>` : ""}
              ${t.commentary ? `<div class="commentary">${fmtText(t.commentary)}</div>` : ""}
            </div>
          </div>
        </div>`;
      }
    });

    if ((ACTIVE_TURN === "all" || ACTIVE_TURN === "res") && m.result) {
      const r = m.result;
      html += `<div class="turn-card">
        <div class="sys-voice">${esc(r.voice || "")}</div>
        <div class="vs-line" style="margin:10px 0">WINNER: <span class="vs-a">${esc(r.winner)}</span> (${esc(r.endTurn || "")})</div>
        <div class="builder-grid">
          <div class="db-card"><strong>生存</strong>${(r.survivors || []).map(x => `<div>${esc(x)}</div>`).join("")}</div>
          <div class="db-card"><strong>脱落</strong>${(r.fallen || []).map(x => `<div>${esc(x)}</div>`).join("")}</div>
        </div>
        ${(r.comments || []).map(c => `<div class="quote ${c.side === "A" ? "a" : "b"}"><strong>${esc(c.name)}</strong>「${esc(c.text)}」</div>`).join("")}
        ${r.summary ? `<div class="commentary">${fmtText(r.summary)}</div>` : ""}
      </div>`;
    }

    root.innerHTML = html;
    root.querySelectorAll(".turn-btn").forEach(b => b.onclick = () => { ACTIVE_TURN = b.dataset.t; renderReplay(); });
  }

  init();
})();
