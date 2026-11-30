// ==UserScript==
// @name         nmcGen Gemini & Flow Bridge (Safari Userscript)
// @namespace    https://nmcgen.rizdwi.workers.dev/
// @version      2.8.0
// @description  Menghubungkan nmcGen dengan tab Gemini Web (teks/cerita & gambar) dan Google Flow di Safari (iOS/iPadOS/macOS) tanpa API key dan tanpa Xcode.
// @author       nmcGen
// @match        https://nmcgen.rizdwi.workers.dev/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://gemini.google.com/*
// @match        https://labs.google/fx/tools/flow*
// @match        https://labs.google/fx/*/tools/flow*
// @match        https://flow.google.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      lh3.googleusercontent.com
// @connect      googleusercontent.com
// @connect      storage.googleapis.com
// @connect      gemini.google.com
// @connect      labs.google
// @connect      flow.google.com
// @connect      *
// @run-at       document-start
// ==/UserScript==

(function () {
  "use strict";

  const CHANNEL = "NMCGEN_GEMINI_IMAGE_BRIDGE_V1";
  const VERSION = "2.8.0-safari-userscript";
  const KEY_HB_GEMINI = "nmcgen_hb_gemini_v1";
  const KEY_HB_FLOW = "nmcgen_hb_flow_v1";
  const KEY_JOB_REQ = "nmcgen_job_req_v1";
  const KEY_JOB_RES = "nmcgen_job_res_v1";
  const HEARTBEAT_TTL_MS = 12_000;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pageWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;

  async function gmGet(key, fallback = null) {
    try {
      if (typeof GM !== "undefined" && typeof GM.getValue === "function") {
        const val = await GM.getValue(key, fallback);
        return val === undefined ? fallback : val;
      }
      if (typeof GM_getValue === "function") {
        const val = GM_getValue(key, fallback);
        return val === undefined ? fallback : val;
      }
    } catch {
      // ignore
    }
    return fallback;
  }

  async function gmSet(key, value) {
    try {
      if (typeof GM !== "undefined" && typeof GM.setValue === "function") {
        await GM.setValue(key, value);
        return;
      }
      if (typeof GM_setValue === "function") {
        GM_setValue(key, value);
      }
    } catch {
      // ignore
    }
  }

  function gmFetchAsDataUrl(url, fallbackMime) {
    return new Promise((resolve, reject) => {
      const reqFn =
        typeof GM !== "undefined" && typeof GM.xmlHttpRequest === "function"
          ? GM.xmlHttpRequest
          : typeof GM_xmlhttpRequest === "function"
            ? GM_xmlhttpRequest
            : null;
      if (!reqFn) {
        fetch(url, { credentials: "include" })
          .then((r) => r.blob())
          .then((blob) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({ dataUrl: String(reader.result || ""), mimeType: blob.type || fallbackMime });
            reader.onerror = () => reject(new Error("Gagal membaca media."));
            reader.readAsDataURL(blob);
          })
          .catch(reject);
        return;
      }
      reqFn({
        method: "GET",
        url,
        responseType: "blob",
        onload(resp) {
          if (resp.status < 200 || resp.status >= 300 || !resp.response) {
            reject(new Error(`HTTP ${resp.status} saat mengambil media.`));
            return;
          }
          const blob = resp.response;
          const reader = new FileReader();
          reader.onload = () =>
            resolve({ dataUrl: String(reader.result || ""), mimeType: blob.type || fallbackMime });
          reader.onerror = () => reject(new Error("Gagal mengonversi blob media."));
          reader.readAsDataURL(blob);
        },
        onerror() {
          reject(new Error("Gagal mengunduh media lewat GM_xmlhttpRequest."));
        },
      });
    });
  }

  function dataUrlToFile(dataUrl, filename) {
    const match = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1];
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], filename, { type: mime });
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  function tryCanvasCapture(img) {
    try {
      if (!img.naturalWidth || !img.naturalHeight) return "";
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
      return canvas.toDataURL("image/png");
    } catch {
      return "";
    }
  }

  function createStatusBadge(label) {
    const mount = () => {
      if (document.getElementById("nmcgen-safari-badge")) return;
      const el = document.createElement("div");
      el.id = "nmcgen-safari-badge";
      el.style.cssText = [
        "position:fixed",
        "right:12px",
        "bottom:12px",
        "z-index:2147483647",
        "background:#111827",
        "color:#e5e7eb",
        "border:1px solid #374151",
        "border-radius:999px",
        "padding:6px 12px",
        "font:600 12px/1.2 -apple-system,BlinkMacSystemFont,sans-serif",
        "box-shadow:0 6px 20px rgba(0,0,0,0.35)",
        "opacity:0.9",
        "pointer-events:none",
      ].join(";");
      el.textContent = `nmcGen Bridge (${label}): Siap`;
      (document.body || document.documentElement).appendChild(el);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mount, { once: true });
    } else {
      mount();
    }
    return (text) => {
      const el = document.getElementById("nmcgen-safari-badge");
      if (el) el.textContent = `nmcGen Bridge (${label}): ${text}`;
    };
  }

  const host = location.hostname.toLowerCase();
  const href = location.href;

  // =========================================================================
  // 1. nmcGen PAGE SIDE
  // =========================================================================
  if (host === "nmcgen.rizdwi.workers.dev" || host === "localhost" || host === "127.0.0.1") {
    const markReady = () => {
      try {
        if (document.documentElement) {
          document.documentElement.setAttribute("data-gemini-image-bridge", VERSION);
        }
      } catch {
        // ignore
      }
    };
    markReady();
    document.addEventListener("DOMContentLoaded", markReady, { once: true });

    const pageOrigin =
      pageWin.location.origin && pageWin.location.origin !== "null" ? pageWin.location.origin : "*";

    function replyToPage(requestId, response) {
      pageWin.postMessage(
        {
          channel: CHANNEL,
          direction: "to-page",
          requestId,
          response,
        },
        pageOrigin,
      );
    }

    async function checkHeartbeats() {
      const now = Date.now();
      const [hbGem, hbFlow] = await Promise.all([gmGet(KEY_HB_GEMINI, null), gmGet(KEY_HB_FLOW, null)]);
      const gemOk = Boolean(hbGem && typeof hbGem.ts === "number" && now - hbGem.ts < HEARTBEAT_TTL_MS);
      const flowOk = Boolean(hbFlow && typeof hbFlow.ts === "number" && now - hbFlow.ts < HEARTBEAT_TTL_MS);
      return {
        ok: true,
        version: VERSION,
        tabConnected: gemOk,
        reason: gemOk ? "" : "Tab https://gemini.google.com/app belum terbuka atau belum aktif di Safari.",
        flowTabConnected: flowOk,
        flowReason: flowOk ? "" : "Tab https://labs.google/fx/tools/flow belum terbuka atau belum aktif di Safari.",
      };
    }

    async function dispatchJob(action, requestId, payload) {
      const target = action === "GENERATE_VIDEO_JOB" || payload.target === "flow" ? "flow" : "gemini";
      const timeoutMs = Math.max(
        45_000,
        Math.min(540_000, Number(payload.timeoutMs) || (action === "GENERATE_VIDEO_JOB" ? 420_000 : 180_000)),
      );

      await gmSet(KEY_JOB_RES, null);
      await gmSet(KEY_JOB_REQ, {
        requestId,
        action,
        target,
        payload,
        createdAt: Date.now(),
      });

      const deadline = Date.now() + timeoutMs + 30_000;
      while (Date.now() < deadline) {
        await sleep(800);
        const res = await gmGet(KEY_JOB_RES, null);
        if (res && res.requestId === requestId && res.response) {
          await gmSet(KEY_JOB_RES, null);
          return res.response;
        }
      }
      return {
        ok: false,
        code: "TIMEOUT",
        error: `Tab ${target === "flow" ? "Google Flow" : "Gemini Web"} tidak membalas dalam batas waktu. Pastikan tab tetap terbuka di Safari.`,
      };
    }

    pageWin.addEventListener("message", async (event) => {
      if (event.source !== pageWin) return;
      if (pageOrigin !== "*" && event.origin && event.origin !== pageOrigin) return;
      const msg = event.data;
      if (!msg || msg.channel !== CHANNEL || msg.direction !== "to-extension") return;
      if (!msg.requestId || !msg.action) return;

      try {
        if (msg.action === "PING_BRIDGE") {
          replyToPage(msg.requestId, await checkHeartbeats());
          return;
        }
        if (
          msg.action === "GENERATE_TEXT_JOB" ||
          msg.action === "GENERATE_IMAGE_JOB" ||
          msg.action === "GENERATE_VIDEO_JOB"
        ) {
          const response = await dispatchJob(msg.action, msg.requestId, msg.payload || {});
          replyToPage(msg.requestId, response);
          return;
        }
        replyToPage(msg.requestId, { ok: false, error: `Aksi bridge tidak dikenal: ${msg.action}` });
      } catch (err) {
        replyToPage(msg.requestId, { ok: false, error: err && err.message ? err.message : String(err) });
      }
    });
    return;
  }

  // =========================================================================
  // 2. GEMINI WEB WORKER TAB
  // =========================================================================
  if (host === "gemini.google.com") {
    const setBadge = createStatusBadge("Gemini");
    let lastHandledId = "";
    let busy = false;

    const beat = () => gmSet(KEY_HB_GEMINI, { ts: Date.now(), url: href });
    beat();
    setInterval(beat, 3000);

    function findComposer() {
      const sels = [
        'rich-textarea [contenteditable="true"]',
        'div.ql-editor[contenteditable="true"]',
        '[role="textbox"][contenteditable="true"]',
        'textarea[placeholder]',
        '[contenteditable="true"]',
      ];
      for (const sel of sels) {
        const list = Array.from(document.querySelectorAll(sel)).filter(isVisible);
        if (list.length > 0) return list[list.length - 1];
      }
      return null;
    }

    function findSendButton() {
      const sels = [
        'button[aria-label*="Send" i]',
        'button[aria-label*="Kirim" i]',
        'button.send-button',
        'button[data-test-id="send-button"]',
      ];
      for (const sel of sels) {
        const btns = Array.from(document.querySelectorAll(sel)).filter(
          (b) => isVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true",
        );
        if (btns.length > 0) return btns[btns.length - 1];
      }
      return null;
    }

    async function runGeminiJob(payload) {
      const composer = findComposer();
      if (!composer) {
        return { ok: false, error: "Kolom input Gemini Web tidak ditemukan. Pastikan sudah login." };
      }

      const beforeImgs = new Set(
        Array.from(document.querySelectorAll("img"))
          .map((i) => i.currentSrc || i.src || "")
          .filter(Boolean),
      );

      const refs = Array.isArray(payload.referenceImages) ? payload.referenceImages.slice(0, 3) : [];
      if (refs.length > 0) {
        const files = refs.map((u, idx) => dataUrlToFile(u, `nmcgen_ref_${idx + 1}.jpg`)).filter(Boolean);
        if (files.length > 0) {
          try {
            composer.focus();
            const dt = new DataTransfer();
            for (const f of files) dt.items.add(f);
            composer.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
            await sleep(900);
          } catch {
            const fileInput = Array.from(document.querySelectorAll('input[type="file"]')).find((i) => !i.disabled);
            if (fileInput) {
              const dt = new DataTransfer();
              for (const f of files) dt.items.add(f);
              fileInput.files = dt.files;
              fileInput.dispatchEvent(new Event("change", { bubbles: true }));
              await sleep(900);
            }
          }
        }
      }

      const aspectHint = payload.aspectRatio ? ` Aspect ratio: ${payload.aspectRatio}.` : "";
      const rawPrompt = String(payload.prompt || "").trim();
      const finalPrompt = /^(create|generate|draw|edit)\b/i.test(rawPrompt)
        ? `${rawPrompt}${aspectHint}`
        : `Generate a single clean image.${aspectHint} ${rawPrompt}`;

      composer.focus();
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("insertText", false, finalPrompt);
      } catch {
        composer.textContent = finalPrompt;
      }
      composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: finalPrompt }));
      await sleep(350);

      const sendBtn = findSendButton();
      if (sendBtn) sendBtn.click();
      else composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

      const timeoutMs = Math.max(30_000, Math.min(220_000, Number(payload.timeoutMs) || 150_000));
      const deadline = Date.now() + timeoutMs;

      while (Date.now() < deadline) {
        await sleep(1200);
        const imgs = Array.from(document.querySelectorAll("img")).filter((img) => {
          const src = img.currentSrc || img.src || "";
          return (
            src &&
            !beforeImgs.has(src) &&
            img.complete &&
            img.naturalWidth >= 256 &&
            img.naturalHeight >= 256 &&
            !/\/a\/|photo\.jpg|=s(24|32|48|64|72|96)\b|favicon|avatar/i.test(src) &&
            !img.closest("rich-textarea, .input-area, .input-area-container")
          );
        });
        if (imgs.length > 0) {
          await sleep(1800);
          const latest = imgs[imgs.length - 1];
          const src = latest.currentSrc || latest.src || "";
          if (src.startsWith("data:image/")) {
            return { ok: true, image: src, usedModel: "gemini-web-safari" };
          }
          const canvasData = tryCanvasCapture(latest);
          if (canvasData) {
            return { ok: true, image: canvasData, usedModel: "gemini-web-safari" };
          }
          const fetched = await gmFetchAsDataUrl(src, "image/png");
          return { ok: true, image: fetched.dataUrl, usedModel: "gemini-web-safari" };
        }
      }
      return { ok: false, code: "TIMEOUT", error: "Gemini Web tidak menghasilkan gambar dalam batas waktu." };
    }

    function isGeminiGenerating() {
      const sels = [
        'button[aria-label*="Stop" i]',
        'button[aria-label*="Hentikan" i]',
        'button[aria-label*="Berhenti" i]',
        "button.stop-button",
        'button[data-test-id="stop-button"]',
        "model-response [aria-busy='true']",
        "model-response mat-progress-bar",
        "model-response mat-spinner",
      ];
      return sels.some((s) => Array.from(document.querySelectorAll(s)).some(isVisible));
    }

    function getModelResponses() {
      const sels = [
        "model-response message-content .markdown",
        "model-response .markdown",
        "message-content .markdown",
        "model-response .response-content",
        "model-response",
      ];
      for (const s of sels) {
        const list = Array.from(document.querySelectorAll(s)).filter(
          (el) => isVisible(el) && !el.closest("rich-textarea, .input-area, .input-area-container"),
        );
        if (list.length > 0) return list;
      }
      return [];
    }

    function extractCleanText(el) {
      if (!el) return "";
      const clone = el.cloneNode(true);
      for (const s of [
        "model-thoughts",
        ".thoughts-container",
        ".thinking-block",
        ".response-footer",
        ".action-buttons",
        "button",
        "mat-icon",
        "svg",
        '[aria-hidden="true"]',
      ]) {
        for (const n of clone.querySelectorAll(s)) n.remove();
      }
      const blocks = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "PRE", "BLOCKQUOTE", "TR"]);
      const walk = (node) => {
        if (!node) return "";
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
        if (node.nodeType !== Node.ELEMENT_NODE) return "";
        if (node.tagName === "BR") return "\n";
        let out = "";
        for (const ch of node.childNodes) out += walk(ch);
        return blocks.has(node.tagName) ? `\n${out}\n` : out;
      };
      return walk(clone)
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/<think>[\s\S]*$/gi, "")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    async function runGeminiTextJob(payload) {
      const composer = findComposer();
      if (!composer) {
        return { ok: false, error: "Kolom input Gemini Web tidak ditemukan. Pastikan sudah login." };
      }
      const beforeEls = getModelResponses();
      const beforeCount = beforeEls.length;
      const beforeLast = beforeCount > 0 ? extractCleanText(beforeEls[beforeCount - 1]) : "";

      const sys = String(payload.system || "").trim();
      const prm = String(payload.prompt || "").trim();
      const fullPrompt = sys
        ? `[PERAN & ATURAN SISTEM — PATUHI KETAT]\n${sys}\n\n[TUGAS — BALAS LANGSUNG SESUAI FORMAT DIMINTA TANPA KATA PENGANTAR]\n${prm}`
        : prm;

      composer.focus();
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("delete", false);
        document.execCommand("insertText", false, fullPrompt);
      } catch {
        composer.textContent = fullPrompt;
      }
      composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: fullPrompt }));
      await sleep(350);

      const sendBtn = findSendButton();
      if (sendBtn) sendBtn.click();
      else composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

      const timeoutMs = Math.max(40_000, Math.min(200_000, Number(payload.timeoutMs) || 150_000));
      const deadline = Date.now() + timeoutMs;
      let lastSeen = "";
      let stable = 0;

      while (Date.now() < deadline) {
        await sleep(750);
        const curEls = getModelResponses();
        const curText = curEls.length > 0 ? extractCleanText(curEls[curEls.length - 1]) : "";
        const isNew = curText.length >= 4 && (curEls.length > beforeCount || curText !== beforeLast);
        if (isNew) {
          if (curText === lastSeen) stable += 1;
          else {
            lastSeen = curText;
            stable = 0;
          }
          if ((!isGeminiGenerating() && stable >= 2 && curText.length >= 6) || (stable >= 6 && curText.length >= 16)) {
            return { ok: true, text: curText.trim(), usedModel: "gemini-web-safari" };
          }
        }
      }
      if (lastSeen.length >= 20) return { ok: true, text: lastSeen.trim(), usedModel: "gemini-web-safari" };
      return { ok: false, code: "TIMEOUT", error: "Gemini Web tidak mengembalikan teks baru dalam batas waktu." };
    }

    setInterval(async () => {
      if (busy) return;
      const req = await gmGet(KEY_JOB_REQ, null);
      if (!req || req.target !== "gemini" || !req.requestId || req.requestId === lastHandledId) return;
      if (Date.now() - (req.createdAt || 0) > 60_000) return;

      busy = true;
      lastHandledId = req.requestId;
      const isText = req.action === "GENERATE_TEXT_JOB";
      setBadge(isText ? "Menulis naskah..." : "Memproses gambar...");
      try {
        const response = isText ? await runGeminiTextJob(req.payload || {}) : await runGeminiJob(req.payload || {});
        await gmSet(KEY_JOB_RES, { requestId: req.requestId, response, finishedAt: Date.now() });
        setBadge(response.ok ? "Selesai" : "Gagal");
      } catch (err) {
        await gmSet(KEY_JOB_RES, {
          requestId: req.requestId,
          response: { ok: false, error: err && err.message ? err.message : String(err) },
          finishedAt: Date.now(),
        });
        setBadge("Error");
      } finally {
        busy = false;
        setTimeout(() => setBadge("Siap"), 2500);
      }
    }, 900);
    return;
  }

  // =========================================================================
  // 3. GOOGLE FLOW WORKER TAB
  // =========================================================================
  if (host === "flow.google.com" || (host === "labs.google" && /^\/fx\/(?:[a-z-]+\/)?tools\/flow/i.test(location.pathname))) {
    const setBadge = createStatusBadge("Flow");
    let lastHandledId = "";
    let busy = false;

    const beat = () => gmSet(KEY_HB_FLOW, { ts: Date.now(), url: href });
    beat();
    setInterval(beat, 3000);

    function deepQueryAll(selector, root = document) {
      const out = [];
      const seen = new Set();
      const visit = (node) => {
        if (!node || typeof node.querySelectorAll !== "function") return;
        for (const el of node.querySelectorAll(selector)) {
          if (!seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        }
        for (const el of node.querySelectorAll("*")) {
          if (el.shadowRoot) visit(el.shadowRoot);
        }
      };
      visit(root);
      return out;
    }

    function isUsable(el) {
      if (!el || !el.isConnected || el.hidden) return false;
      if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
      try {
        const s = window.getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      } catch {
        // ignore
      }
      return true;
    }

    function isEnabledControl(el) {
      return Boolean(el && !el.disabled && el.getAttribute?.("aria-disabled") !== "true" && el.getAttribute?.("data-disabled") !== "true");
    }

    function isFlowVisible(el) {
      if (!isUsable(el)) return false;
      if (document.hidden) return true;
      try {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch {
        return true;
      }
    }

    function extractSpacedText(el) {
      if (!el) return "";
      const parts = [];
      const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          const t = String(node.nodeValue || "").trim();
          if (t) parts.push(t);
          return;
        }
        if (node.nodeType === 1) {
          const tag = String(node.tagName || "").toUpperCase();
          if (tag === "STYLE" || tag === "SCRIPT" || tag === "SVG" || tag === "NOSCRIPT") return;
          for (const child of node.childNodes) walk(child);
        }
      };
      walk(el);
      return parts.join(" ").replace(/([a-z0-9_])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim();
    }

    function normText(el) {
      if (!el) return "";
      return [
        extractSpacedText(el),
        el.getAttribute?.("aria-label") || "",
        el.getAttribute?.("title") || "",
        el.getAttribute?.("placeholder") || "",
      ]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    }

    function getIconTokens(el) {
      if (!el || typeof el.querySelectorAll !== "function") return "";
      return Array.from(el.querySelectorAll('i, [class*="icon" i], [class*="symbol" i], [class*="material" i]'))
        .map((n) => String(n.textContent || "").trim())
        .filter(Boolean)
        .join(" ");
    }

    function humanClick(el) {
      if (!el) return;
      try {
        el.focus?.({ preventScroll: true });
      } catch {
        // ignore
      }
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 10, height: 10 };
      const opts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: rect.width > 0 ? rect.left + rect.width / 2 : 12,
        clientY: rect.height > 0 ? rect.top + rect.height / 2 : 12,
        button: 0,
      };
      try {
        el.dispatchEvent(new PointerEvent("pointerdown", { ...opts, pointerId: 1, pointerType: "mouse", isPrimary: true }));
        el.dispatchEvent(new MouseEvent("mousedown", opts));
        el.dispatchEvent(new PointerEvent("pointerup", { ...opts, pointerId: 1, pointerType: "mouse", isPrimary: true }));
        el.dispatchEvent(new MouseEvent("mouseup", opts));
      } catch {
        // ignore
      }
      try {
        el.click();
      } catch {
        // ignore
      }
    }

    function findPromptInput() {
      const sels = [
        "#PINHOLE_TEXT_AREA_ELEMENT_ID",
        '[data-slate-editor="true"]',
        'textarea[placeholder*="prompt" i]',
        'textarea[placeholder*="describe" i]',
        'textarea[placeholder*="generate" i]',
        'textarea[placeholder*="create" i]',
        '[role="textbox"][contenteditable]',
        '[contenteditable="true"]',
        '[contenteditable=""]',
        '[role="textbox"]',
        "textarea",
      ];
      for (const sel of sels) {
        const list = deepQueryAll(sel).filter((el) => {
          if (!isUsable(el) || el.disabled || el.readOnly) return false;
          if (/\b(search|cari|project name|nama proyek|rename)\b/i.test(normText(el))) return false;
          return true;
        });
        if (list.length > 0) return list[list.length - 1];
      }
      return null;
    }

    async function ensureFlowProjectOpen() {
      let promptEl = findPromptInput();
      if (promptEl) return promptEl;
      const newBtn = deepQueryAll("button, a").find(
        (el) => isFlowVisible(el) && isEnabledControl(el) && /\b(new project|proyek baru|create project|create with flow)\b/i.test(normText(el)),
      );
      if (newBtn) {
        humanClick(newBtn);
        for (let i = 0; i < 12; i++) {
          await sleep(500);
          promptEl = findPromptInput();
          if (promptEl) return promptEl;
        }
      }
      return findPromptInput();
    }

    function findComposerContainer(promptEl) {
      if (!promptEl) return null;
      const semantic = promptEl.closest("form, [role='region'], footer");
      if (semantic) return semantic;
      let cur = promptEl.parentElement;
      let best = cur;
      for (let d = 0; d < 6 && cur && cur !== document.body && cur.tagName !== "MAIN"; d++) {
        const large = Array.from(cur.querySelectorAll("img")).filter((im) => im.naturalWidth >= 256 && im.naturalHeight >= 256);
        if (large.length >= 4) break;
        best = cur;
        if (cur.querySelectorAll("button").length >= 3) break;
        cur = cur.parentElement;
      }
      return best;
    }

    function findClickable(pred, root = document) {
      return (
        deepQueryAll('button, [role="option"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="radio"]', root)
          .filter((el) => isFlowVisible(el) && isEnabledControl(el))
          .find((el) => pred(el, normText(el), getIconTokens(el))) || null
      );
    }

    function isSelected(el) {
      return Boolean(
        el &&
          (el.getAttribute("aria-selected") === "true" ||
            el.getAttribute("aria-pressed") === "true" ||
            el.getAttribute("aria-checked") === "true" ||
            el.getAttribute("data-state") === "active" ||
            el.getAttribute("data-state") === "on" ||
            el.getAttribute("data-state") === "checked"),
      );
    }

    async function trySelectMode(mode, hasFrames = false, root = document) {
      try {
        const isImg = mode === "image";
        const pred = (el, txt, icons) => {
          if (isImg) {
            if (/\b(video|add|upload|attach|remove|delete|clear|download|edit|save|open|insert|reference|ref|unggah|tambah|hapus)\b/i.test(txt)) return false;
            return (
              /\b(create image|text to image|buat gambar)\b/i.test(txt) ||
              /^(image|images|gambar)$/i.test(extractSpacedText(el).trim()) ||
              (/\b(image|photo)\b/i.test(icons) && /\b(image|images|gambar)\b/i.test(txt) && txt.length < 28)
            );
          }
          return hasFrames
            ? /\b(frames? to video|image to video|videos?|buat video)\b/i.test(txt)
            : /\b(text to video|frames? to video|videos?|buat video)\b/i.test(txt);
        };
        const direct = findClickable(pred, root);
        if (direct) {
          if (!isSelected(direct)) {
            humanClick(direct);
            await sleep(360);
          }
          return true;
        }
      } catch {
        // non-fatal
      }
      return false;
    }

    async function trySelectOutputCount(n = 1, root = document) {
      try {
        const explicitRe = new RegExp(`^(x\\s*${n}|${n}\\s*x|${n}\\s*(image|images|gambar|output|outputs|result|results|hasil))$`, "i");
        const direct = findClickable((_el, txt) => explicitRe.test(txt), root);
        if (direct) {
          if (!isSelected(direct)) {
            humanClick(direct);
            await sleep(220);
          }
          return true;
        }
        const candidates = deepQueryAll('button, [role="option"], [role="menuitem"], [role="tab"], [role="radio"]', root).filter(
          (el) => isFlowVisible(el) && isEnabledControl(el),
        );
        for (const el of candidates) {
          const t = extractSpacedText(el).trim().toLowerCase();
          if (t !== String(n) && t !== `x${n}`) continue;
          const group = el.closest('[role="radiogroup"], [role="tablist"], [role="listbox"], [role="menu"], [role="group"]') || el.parentElement;
          if (!group) continue;
          const peers = Array.from(group.querySelectorAll('button, [role="option"], [role="tab"], [role="radio"]')).map((s) =>
            extractSpacedText(s).trim().toLowerCase(),
          );
          if ((peers.includes("1") && peers.includes("2")) || (peers.includes("x1") && peers.includes("x2"))) {
            if (!isSelected(el)) {
              humanClick(el);
              await sleep(220);
            }
            return true;
          }
        }
      } catch {
        // non-fatal
      }
      return false;
    }

    async function clearPromptAttachments(promptEl) {
      try {
        const bar = findComposerContainer(promptEl);
        if (!bar) return;
        const removeBtns = Array.from(bar.querySelectorAll("button")).filter((b) => {
          if (!isFlowVisible(b) || !isEnabledControl(b)) return false;
          const txt = `${normText(b)} ${getIconTokens(b)}`;
          return /^(close|remove|clear|delete|x|×)$/i.test(txt.trim()) || /\b(remove|clear|delete|close).*(image|frame|attachment|ref)/i.test(txt);
        });
        for (const btn of removeBtns.slice(0, 4)) {
          humanClick(btn);
          await sleep(160);
        }
      } catch {
        // ignore
      }
    }

    async function ensureFlowImageSettings(promptEl, modelPreference, aspectRatio, outputCount = 1) {
      let picked = "";
      try {
        const pref = String(modelPreference || "nano-banana-2-lite").toLowerCase();
        const order = pref.includes("pro")
          ? [/nano\s*banana\s*pro/i, /nano\s*banana\s*2\.1/i, /nano\s*banana\s*2\s*lite/i, /nano\s*banana\s*2/i, /nano\s*banana/i]
          : pref.includes("2") && !pref.includes("lite")
            ? [/nano\s*banana\s*2\.1/i, /nano\s*banana\s*2(?!\s*lite)/i, /nano\s*banana\s*2\s*lite/i, /nano\s*banana/i]
            : [/nano\s*banana\s*2\s*lite/i, /nano\s*banana\s*2\.1/i, /nano\s*banana\s*2/i, /nano\s*banana/i];
        const ar = String(aspectRatio || "9:16");
        const aspectRe =
          ar === "16:9"
            ? /\b(16:9|landscape|lanskap|widescreen|crop_landscape)\b/i
            : ar === "1:1"
              ? /\b(1:1|square|persegi|crop_square)\b/i
              : /\b(9:16|portrait|potret|vertical|vertikal|crop_portrait)\b/i;

        const bar = findComposerContainer(promptEl) || document;
        await trySelectMode("image", false, bar);
        await trySelectOutputCount(outputCount, bar);

        const triggers = deepQueryAll('button[aria-haspopup], [role="combobox"], button', bar).filter((el) => {
          if (!isFlowVisible(el) || !isEnabledControl(el)) return false;
          const txt = `${normText(el)} ${getIconTokens(el)}`;
          if (txt.length > 64 || /\b(arrow_forward|arrow_upward|close|delete|remove|add_2|attach|upload)\b/i.test(txt)) return false;
          return /\b(nano\s*banana|imagen|veo|model|settings|tune|aspect|16:9|9:16|1:1|landscape|portrait|potret|x[1-4]|video|image)\b/i.test(txt);
        });
        for (const t of triggers.slice(0, 3)) {
          humanClick(t);
          await sleep(300);
          await trySelectMode("image", false, document);
          const aOpt = findClickable((el, txt, icons) => el !== t && (aspectRe.test(txt) || aspectRe.test(icons)));
          if (aOpt && !isSelected(aOpt)) {
            humanClick(aOpt);
            await sleep(220);
          }
          await trySelectOutputCount(outputCount, document);
          for (const re of order) {
            const opt = findClickable((el, txt) => el !== t && re.test(txt));
            if (opt) {
              picked = extractSpacedText(opt) || normText(opt);
              if (!isSelected(opt)) {
                humanClick(opt);
                await sleep(250);
              }
              break;
            }
          }
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          await sleep(180);
        }
      } catch {
        // non-fatal
      }
      return picked;
    }

    function findGenerateButton(promptEl, includeDisabled = false) {
      const bar = findComposerContainer(promptEl);
      const scopes = bar ? [bar, document] : [document];
      for (const scope of scopes) {
        const btns = deepQueryAll('button, [role="button"]', scope).filter(
          (b) => isFlowVisible(b) && (includeDisabled || isEnabledControl(b)),
        );
        let best = null;
        let bestScore = 0;
        for (const b of btns) {
          if (b.getAttribute("aria-haspopup")) continue;
          const role = (b.getAttribute("role") || "").toLowerCase();
          if (role === "tab" || role === "combobox" || role === "option" || role === "menuitem") continue;
          const combined = `${normText(b)} ${getIconTokens(b)}`;
          if (/\b(new project|create project|create image|create video|text to image|text to video|frames? to video|settings|tune|close|remove|delete|upload|attach|add_2|mic|portrait|landscape|16:9|9:16|x[1-4]|nano\s*banana|imagen|veo)\b/i.test(combined)) {
            continue;
          }
          let score = 0;
          if (/\b(arrow_forward|arrow_upward|east|north|send|spark)\b/i.test(combined)) score += 100;
          if (b.type === "submit") score += 85;
          if (/\b(generate|create|submit|send|buat|kirim)\b/i.test(combined)) score += 75;
          if (bar && bar.contains(b)) score += 30;
          if (score >= bestScore && score >= 40) {
            bestScore = score;
            best = b;
          }
        }
        if (best) return best;
      }
      return null;
    }

    async function attachFiles(inputEl, dataUrls) {
      if (!Array.isArray(dataUrls) || dataUrls.length === 0) return "none";
      const files = dataUrls.slice(0, 3).map((u, i) => dataUrlToFile(u, `nmcgen_flow_${i + 1}.jpg`)).filter(Boolean);
      if (files.length === 0) return "none";

      const inputs = deepQueryAll('input[type="file"]').filter((i) => !i.disabled);
      if (inputs.length > 0) {
        if (inputs.length >= files.length) {
          for (let i = 0; i < files.length; i++) {
            const dt = new DataTransfer();
            dt.items.add(files[i]);
            inputs[i].files = dt.files;
            inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
            inputs[i].dispatchEvent(new Event("change", { bubbles: true }));
            await sleep(800);
          }
          return "file-input-slots";
        }
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        inputs[0].files = dt.files;
        inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
        inputs[0].dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(1000);
        return "file-input";
      }

      if (inputEl) {
        inputEl.focus();
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        inputEl.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
        await sleep(1000);
        return "paste";
      }
      return "none";
    }

    async function setPromptValue(el, value) {
      const text = String(value || "").replace(/\s*\r?\n+\s*/g, " ").trim();
      el.focus();
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
        if (setter) setter.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return;
      }
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        el.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "deleteContentBackward" }));
        document.execCommand("delete", false);
      } catch {
        // ignore
      }
      await sleep(50);
      try {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
        await sleep(80);
        if ((el.textContent || "").includes(text.slice(0, 32))) return;
      } catch {
        // fall through
      }
      try {
        if (document.execCommand("insertText", false, text) && (el.textContent || "").includes(text.slice(0, 32))) {
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
          return;
        }
      } catch {
        // fall through
      }
      el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    }

    let lastFlowMode = "";
    let lastFlowPrimaryAnchorSig = "";
    let lastFlowRefSig = "";
    let lastFlowAttachObserved = false;
    let lastFlowAspect = "";
    let lastFlowOutputCount = 1;
    let lastFlowUsedModel = "nano-banana-2-lite";
    let lastFlowVideoSubmode = "";
    let lastFlowVideoRefSig = "";
    let lastFlowVideoAttachObserved = false;

    function singleImageFingerprint(dataUrl) {
      const s = String(dataUrl || "");
      if (!s) return "";
      const mid = Math.floor(s.length / 2);
      return `${s.length}:${s.slice(0, 64)}:${s.slice(mid, mid + 64)}:${s.slice(-64)}`;
    }

    function countPromptAttachments(promptEl) {
      const bar = findComposerContainer(promptEl);
      if (!bar) return 0;
      const imgs = Array.from(bar.querySelectorAll("img")).filter((im) => {
        const src = im.currentSrc || im.src || "";
        return Boolean(src) && !/avatar|favicon|emoji|\.svg(\?|$)/i.test(src);
      });
      return imgs.length;
    }

    function extractVideoSrc(v) {
      if (!v) return "";
      const direct = v.currentSrc || v.src || v.getAttribute?.("src") || "";
      if (direct) return direct;
      const source = v.querySelector?.("source");
      return source ? source.src || source.getAttribute?.("src") || "" : "";
    }

    async function ensureFlowVideoSettings(promptEl, videoSubmode, aspectRatio, outputCount = 1) {
      const targetSubmode =
        videoSubmode === "ingredients" || videoSubmode === "frames" || videoSubmode === "text"
          ? videoSubmode
          : videoSubmode
            ? "frames"
            : "text";
      let curPrompt = promptEl;
      let curBar = findComposerContainer(curPrompt) || document;
      const refresh = () => {
        curPrompt = findPromptInput() || curPrompt;
        curBar = findComposerContainer(curPrompt) || document;
      };
      const submodeRe =
        targetSubmode === "ingredients"
          ? /\b(ingredients?\s*to\s*video|bahan\s*ke\s*video|^ingredients?$)\b/i
          : targetSubmode === "frames"
            ? /\b(frames?\s*to\s*video|image\s*to\s*video)\b/i
            : /\b(text\s*to\s*video|teks\s*ke\s*video)\b/i;

      try {
        const aspectRe =
          aspectRatio === "16:9"
            ? /\b(16:9|landscape|lanskap|widescreen|crop_landscape)\b/i
            : /\b(9:16|portrait|potret|vertical|vertikal|crop_portrait)\b/i;

        await trySelectMode("video", targetSubmode !== "text", curBar);
        refresh();

        const triggers = deepQueryAll('button[aria-haspopup], [role="combobox"], button', curBar).filter((el) => {
          if (!isFlowVisible(el) || !isEnabledControl(el)) return false;
          const txt = `${normText(el)} ${getIconTokens(el)}`;
          if (txt.length > 68 || /\b(arrow_forward|arrow_upward|close|delete|remove|add_2|attach|upload|mic)\b/i.test(txt)) return false;
          return /\b(nano\s*banana|imagen|veo|model|settings|tune|aspect|16:9|9:16|landscape|portrait|potret|x[1-4]|video|image|frames?|ingredients?)\b/i.test(txt);
        });
        for (const t of triggers.slice(0, 3)) {
          humanClick(t);
          await sleep(340);
          await trySelectMode("video", targetSubmode !== "text", document);
          const subOpt = findClickable((el, txt) => el !== t && submodeRe.test(txt));
          if (subOpt && !isSelected(subOpt)) {
            humanClick(subOpt);
            await sleep(320);
          }
          const aOpt = findClickable((el, txt, icons) => el !== t && (aspectRe.test(txt) || aspectRe.test(icons)));
          if (aOpt && !isSelected(aOpt)) {
            humanClick(aOpt);
            await sleep(220);
          }
          await trySelectOutputCount(outputCount, document);
          for (const re of [/veo\s*3\.1\s*[-–]?\s*fast/i, /veo\s*3\.1\s*[-–]?\s*lite/i, /veo\s*3\.1/i, /\bveo\b/i]) {
            const vOpt = findClickable((el, txt) => el !== t && re.test(txt) && !/\b(nano\s*banana|imagen)\b/i.test(txt));
            if (vOpt) {
              if (!isSelected(vOpt)) {
                humanClick(vOpt);
                await sleep(240);
              }
              break;
            }
          }
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          await sleep(240);
          refresh();
        }
      } catch {
        // non-fatal
      }
      refresh();
      return { promptEl: curPrompt, composerBar: curBar };
    }

    async function attachVideoFrames(promptEl, composerBar, dataUrls, videoSubmode = "frames") {
      if (!Array.isArray(dataUrls) || dataUrls.length === 0) return "none";
      const isIngredients = videoSubmode === "ingredients";
      const files = dataUrls
        .slice(0, isIngredients ? 3 : 2)
        .map((u, i) =>
          dataUrlToFile(
            u,
            isIngredients ? `nmcgen_ingredient_${i + 1}.jpg` : i === 0 ? "nmcgen_frame_start.jpg" : "nmcgen_frame_end.jpg",
          ),
        )
        .filter(Boolean);
      if (files.length === 0) return "none";

      const getInputs = () => {
        const bar = findComposerContainer(findPromptInput() || promptEl) || composerBar;
        const inBar = bar ? deepQueryAll('input[type="file"]', bar).filter((i) => !i.disabled) : [];
        return inBar.length > 0 ? inBar : deepQueryAll('input[type="file"]').filter((i) => !i.disabled);
      };
      const feed = (inp, list) => {
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(f);
        inp.files = dt.files;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        inp.dispatchEvent(new Event("change", { bubbles: true }));
      };

      const inputs = getInputs();
      if (inputs.length > 0) {
        if (files.length === 1) {
          feed(inputs[0], [files[0]]);
          await sleep(1100);
          return isIngredients ? "ingredients-single" : "file-input-single";
        }
        if (isIngredients && inputs.length === 1 && inputs[0].multiple) {
          feed(inputs[0], files);
          await sleep(1400);
          return "ingredients-multi";
        }
        const used = new Set();
        for (let i = 0; i < files.length; i++) {
          const refreshed = getInputs();
          const target =
            refreshed.find((el) => !used.has(el)) ||
            refreshed.find((el) => el.isConnected && (!el.files || el.files.length === 0)) ||
            refreshed[refreshed.length - 1];
          if (!target) break;
          used.add(target);
          feed(target, [files[i]]);
          await sleep(1250);
        }
        return isIngredients ? "ingredients-sequential" : "file-input-2slots";
      }
      return attachFiles(findPromptInput() || promptEl, dataUrls);
    }

    async function runFlowJob(action, payload) {
      let promptEl = await ensureFlowProjectOpen();
      if (!promptEl) {
        return { ok: false, error: "Kolom prompt Google Flow tidak ditemukan. Buka proyek Flow terlebih dahulu." };
      }

      let composerBar = findComposerContainer(promptEl);

      if (action === "GENERATE_VIDEO_JOB") {
        const rawFrames = Array.isArray(payload.frames) ? payload.frames.filter(Boolean) : [];
        const requestedMode = String(payload.videoMode || "").toLowerCase();
        const videoSubmode =
          requestedMode === "ingredients"
            ? rawFrames.length > 0
              ? "ingredients"
              : "text"
            : rawFrames.length > 0
              ? "frames"
              : "text";
        const frames = rawFrames.slice(0, videoSubmode === "ingredients" ? 3 : 2);
        const fullRefSig = `${payload.projectId || ""}|${frames.map(singleImageFingerprint).join("|")}`;
        const existingAttachments = countPromptAttachments(promptEl);
        const canReuseIngredients =
          videoSubmode === "ingredients" &&
          Boolean(payload.reuseAttachedRefs) &&
          frames.length > 0 &&
          lastFlowMode === "video" &&
          lastFlowVideoSubmode === "ingredients" &&
          fullRefSig === lastFlowVideoRefSig &&
          (existingAttachments > 0 || !lastFlowVideoAttachObserved || document.hidden);

        if (lastFlowMode !== "video" || lastFlowVideoSubmode !== videoSubmode) {
          const setup = await ensureFlowVideoSettings(
            promptEl,
            videoSubmode,
            String(payload.aspectRatio || "9:16"),
            Math.max(1, Math.min(4, Number(payload.outputCount) || 1)),
          );
          promptEl = setup.promptEl || findPromptInput() || promptEl;
          composerBar = setup.composerBar || findComposerContainer(promptEl);
          lastFlowVideoSubmode = videoSubmode;
        }

        lastFlowMode = "video";
        lastFlowRefSig = "";
        lastFlowPrimaryAnchorSig = "";
        lastFlowAttachObserved = false;

        const beforeVids = new Set(deepQueryAll("video").map(extractVideoSrc).filter(Boolean));
        let refAttachMethod = "none";
        if (canReuseIngredients) {
          refAttachMethod = "ingredients-reused";
        } else {
          await clearPromptAttachments(promptEl);
          await sleep(300);
          promptEl = findPromptInput() || promptEl;
          composerBar = findComposerContainer(promptEl);
          refAttachMethod = await attachVideoFrames(promptEl, composerBar, frames, videoSubmode);
          promptEl = findPromptInput() || promptEl;
          composerBar = findComposerContainer(promptEl);
          if (videoSubmode === "ingredients") {
            lastFlowVideoAttachObserved = countPromptAttachments(promptEl) > 0;
            lastFlowVideoRefSig = refAttachMethod !== "none" ? fullRefSig : "";
          } else {
            lastFlowVideoRefSig = "";
            lastFlowVideoAttachObserved = false;
          }
        }

        await setPromptValue(promptEl, String(payload.prompt || "").trim());
        await sleep(canReuseIngredients ? 400 : 700);
        let btn = null;
        for (let i = 0; i < 40; i++) {
          btn = findGenerateButton(promptEl, false);
          if (btn) break;
          await sleep(350);
        }
        if (btn) humanClick(btn);
        else promptEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

        const deadline = Date.now() + Math.max(60_000, Math.min(540_000, Number(payload.timeoutMs) || 420_000));
        while (Date.now() < deadline) {
          await sleep(2000);
          const vids = deepQueryAll("video").filter((v) => {
            if (composerBar && composerBar.contains(v)) return false;
            const src = extractVideoSrc(v);
            return Boolean(src) && !beforeVids.has(src);
          });
          if (vids.length > 0) {
            const v = vids[vids.length - 1];
            const src = extractVideoSrc(v);
            await sleep(1600);
            const settledSrc = extractVideoSrc(v) || src;
            const fetched = settledSrc.startsWith("data:video/")
              ? { dataUrl: settledSrc, mimeType: "video/mp4" }
              : await gmFetchAsDataUrl(settledSrc, "video/mp4");
            return {
              ok: true,
              videoDataUrl: fetched.dataUrl,
              mimeType: fetched.mimeType || "video/mp4",
              src: settledSrc,
              width: v.videoWidth || undefined,
              height: v.videoHeight || undefined,
              durationMs: Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : undefined,
              refAttachMethod,
              refReused: canReuseIngredients,
              videoMode: videoSubmode,
              usedModel: "google-flow-veo",
            };
          }
        }
        return { ok: false, code: "TIMEOUT", error: "Google Flow tidak menghasilkan video dalam batas waktu." };
      }

      // Image job on Flow (Nano Banana · Portrait · x1)
      lastFlowVideoSubmode = "";
      lastFlowVideoRefSig = "";
      lastFlowVideoAttachObserved = false;
      const refImages = Array.isArray(payload.referenceImages) ? payload.referenceImages.filter(Boolean) : [];
      const promptText = String(payload.prompt || "").trim();
      const aspectRatio = String(payload.aspectRatio || "9:16");
      const outputCount = Math.max(1, Math.min(4, Number(payload.outputCount) || 1));
      const isEdit = /\b(edit the attached reference image|edit image 0)\b/i.test(promptText);
      const fullRefSig = `${payload.projectId || ""}|${refImages.map(singleImageFingerprint).join("|")}`;
      const primaryAnchorSig = refImages.length > 0 ? singleImageFingerprint(refImages[0]) : "";
      const existingAttachments = countPromptAttachments(promptEl);

      const canReuseAnchor =
        !isEdit &&
        refImages.length > 0 &&
        lastFlowMode === "image" &&
        (existingAttachments > 0 || !lastFlowAttachObserved || document.hidden) &&
        ((Boolean(payload.reuseAttachedRefs) && fullRefSig === lastFlowRefSig) ||
          (primaryAnchorSig !== "" && primaryAnchorSig === lastFlowPrimaryAnchorSig));

      let usedModel = lastFlowUsedModel;
      if (lastFlowMode !== "image" || lastFlowAspect !== aspectRatio || lastFlowOutputCount !== outputCount) {
        const pickedModel = await ensureFlowImageSettings(promptEl, payload.modelPreference, aspectRatio, outputCount);
        usedModel = pickedModel ? pickedModel.toLowerCase().replace(/\s+/g, "-") : "nano-banana-2-lite";
        lastFlowUsedModel = usedModel;
        lastFlowAspect = aspectRatio;
        lastFlowOutputCount = outputCount;
        promptEl = findPromptInput() || promptEl;
        composerBar = findComposerContainer(promptEl);
      }

      let uploadedNewRef = false;
      if (!canReuseAnchor) {
        if (refImages.length === 0) {
          if (existingAttachments > 0 || lastFlowRefSig) await clearPromptAttachments(promptEl);
          lastFlowRefSig = "";
          lastFlowPrimaryAnchorSig = "";
          lastFlowAttachObserved = false;
        } else {
          await clearPromptAttachments(promptEl);
          const method = await attachFiles(promptEl, refImages);
          uploadedNewRef = method !== "none";
          await sleep(500);
          lastFlowAttachObserved = countPromptAttachments(promptEl) > 0;
          lastFlowRefSig = isEdit || !uploadedNewRef ? "" : fullRefSig;
          lastFlowPrimaryAnchorSig = isEdit || !uploadedNewRef ? "" : primaryAnchorSig;
        }
      }
      lastFlowMode = "image";

      await setPromptValue(promptEl, promptText);
      if (uploadedNewRef) await sleep(600);

      const beforeImgs = new Set(
        deepQueryAll("img")
          .map((i) => i.currentSrc || i.src || "")
          .filter(Boolean),
      );

      let btn = null;
      for (let i = 0; i < 30; i++) {
        btn = findGenerateButton(promptEl, false);
        if (btn) break;
        await sleep(300);
      }
      if (btn) humanClick(btn);
      else promptEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

      const deadline = Date.now() + Math.max(30_000, Math.min(220_000, Number(payload.timeoutMs) || 150_000));
      while (Date.now() < deadline) {
        await sleep(1200);
        const imgs = deepQueryAll("img").filter((img) => {
          if (composerBar && composerBar.contains(img)) return false;
          const src = img.currentSrc || img.src || "";
          if (!src || beforeImgs.has(src)) return false;
          if (img.loading === "lazy") {
            try {
              img.loading = "eager";
            } catch {
              // ignore
            }
          }
          if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) return false;
          if (/\/a\/|photo\.jpg|=s(24|32|48|64|72|96)\b|avatar|favicon|emoji|\.svg(\?|$)/i.test(src)) return false;
          return true;
        });
        if (imgs.length > 0) {
          await sleep(1500);
          const latest = imgs[imgs.length - 1];
          const src = latest.currentSrc || latest.src || "";
          if (src.startsWith("data:image/")) {
            return { ok: true, image: src, usedModel, refReused: canReuseAnchor };
          }
          const captured = tryCanvasCapture(latest);
          if (captured) return { ok: true, image: captured, usedModel, refReused: canReuseAnchor };
          const fetched = await gmFetchAsDataUrl(src, "image/png");
          return { ok: true, image: fetched.dataUrl, usedModel, refReused: canReuseAnchor };
        }
      }
      return { ok: false, code: "TIMEOUT", error: "Google Flow (Nano Banana) tidak menghasilkan gambar dalam batas waktu." };
    }

    setInterval(async () => {
      if (busy) return;
      const req = await gmGet(KEY_JOB_REQ, null);
      if (!req || req.target !== "flow" || !req.requestId || req.requestId === lastHandledId) return;
      if (Date.now() - (req.createdAt || 0) > 60_000) return;

      busy = true;
      lastHandledId = req.requestId;
      setBadge(req.action === "GENERATE_VIDEO_JOB" ? "Memproses video..." : "Memproses gambar...");
      try {
        const response = await runFlowJob(req.action, req.payload || {});
        await gmSet(KEY_JOB_RES, { requestId: req.requestId, response, finishedAt: Date.now() });
        setBadge(response.ok ? "Selesai" : "Gagal");
      } catch (err) {
        await gmSet(KEY_JOB_RES, {
          requestId: req.requestId,
          response: { ok: false, error: err && err.message ? err.message : String(err) },
          finishedAt: Date.now(),
        });
        setBadge("Error");
      } finally {
        busy = false;
        setTimeout(() => setBadge("Siap"), 2500);
      }
    }, 900);
  }
})();
