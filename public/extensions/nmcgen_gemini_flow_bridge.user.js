// ==UserScript==
// @name         nmcGen Gemini & Flow Bridge (Safari Userscript)
// @namespace    https://nmcgen.rizdwi.workers.dev/
// @version      2.1.0
// @description  Menghubungkan nmcGen dengan tab Gemini Web dan Google Flow di Safari (iOS/iPadOS/macOS) tanpa API key dan tanpa Xcode.
// @author       nmcGen
// @match        https://nmcgen.rizdwi.workers.dev/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://gemini.google.com/*
// @match        https://labs.google/fx/tools/flow*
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
  const VERSION = "2.1.0-safari-userscript";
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
        if (msg.action === "GENERATE_IMAGE_JOB" || msg.action === "GENERATE_VIDEO_JOB") {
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

    setInterval(async () => {
      if (busy) return;
      const req = await gmGet(KEY_JOB_REQ, null);
      if (!req || req.target !== "gemini" || !req.requestId || req.requestId === lastHandledId) return;
      if (Date.now() - (req.createdAt || 0) > 60_000) return;

      busy = true;
      lastHandledId = req.requestId;
      setBadge("Memproses gambar...");
      try {
        const response = await runGeminiJob(req.payload || {});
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
  if (host === "flow.google.com" || (host === "labs.google" && location.pathname.startsWith("/fx/tools/flow"))) {
    const setBadge = createStatusBadge("Flow");
    let lastHandledId = "";
    let busy = false;

    const beat = () => gmSet(KEY_HB_FLOW, { ts: Date.now(), url: href });
    beat();
    setInterval(beat, 3000);

    function normText(el) {
      return `${el?.textContent || ""} ${el?.getAttribute?.("aria-label") || ""} ${el?.getAttribute?.("title") || ""}`
        .replace(/\s+/g, " ")
        .trim();
    }

    function findPromptInput() {
      const sels = [
        'textarea[placeholder*="prompt" i]',
        'textarea[placeholder*="describe" i]',
        'textarea[placeholder*="generate" i]',
        'textarea[placeholder*="create" i]',
        'textarea',
        '[role="textbox"][contenteditable="true"]',
        '[contenteditable="true"]',
      ];
      for (const sel of sels) {
        const list = Array.from(document.querySelectorAll(sel)).filter(isVisible);
        if (list.length > 0) return list[list.length - 1];
      }
      return null;
    }

    async function ensureFlowProjectOpen() {
      let promptEl = findPromptInput();
      if (promptEl) return promptEl;
      const newBtn = Array.from(document.querySelectorAll("button, a")).find(
        (el) => isVisible(el) && /\b(new project|proyek baru|create project)\b/i.test(normText(el)),
      );
      if (newBtn) {
        newBtn.click();
        for (let i = 0; i < 12; i++) {
          await sleep(500);
          promptEl = findPromptInput();
          if (promptEl) return promptEl;
        }
      }
      return findPromptInput();
    }

    function findClickable(re) {
      return (
        Array.from(
          document.querySelectorAll('button, [role="option"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="radio"]'),
        )
          .filter((el) => isVisible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true")
          .find((el) => re.test(normText(el))) || null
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

    async function trySelectMode(mode, hasFrames = false) {
      try {
        const targetRe =
          mode === "image"
            ? /\b(create image|images?|text to image|buat gambar)\b/i
            : hasFrames
              ? /\b(frames? to video|image to video|videos?|buat video)\b/i
              : /\b(text to video|frames? to video|videos?|buat video)\b/i;
        const direct = findClickable(targetRe);
        if (direct && !isSelected(direct)) {
          direct.click();
          await sleep(400);
          return;
        }
        const oppositeRe =
          mode === "image"
            ? /\b(text to video|frames? to video|ingredients to video|video)\b/i
            : /\b(create image|text to image|images?|nano\s*banana)\b/i;
        const trigger = Array.from(document.querySelectorAll('button[aria-haspopup], [role="combobox"], button')).find(
          (el) => isVisible(el) && oppositeRe.test(normText(el)) && normText(el).length < 44,
        );
        if (trigger) {
          trigger.click();
          await sleep(320);
          const opt = findClickable(targetRe);
          if (opt) {
            opt.click();
            await sleep(400);
          } else {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          }
        }
      } catch {
        // non-fatal
      }
    }

    async function clearPromptAttachments(promptEl) {
      try {
        const bar =
          promptEl?.closest("form, [role='region'], footer, section") ||
          promptEl?.parentElement?.parentElement;
        if (!bar) return;
        const removeBtns = Array.from(bar.querySelectorAll("button")).filter((b) => {
          if (!isVisible(b) || b.disabled) return false;
          const txt = normText(b);
          return /^(close|remove|clear|delete|x|×)$/i.test(txt) || /\b(remove|clear|delete).*(image|frame|attachment|ref)/i.test(txt);
        });
        for (const btn of removeBtns.slice(0, 4)) {
          btn.click();
          await sleep(160);
        }
      } catch {
        // ignore
      }
    }

    async function trySelectNanoBananaAndAspect(modelPreference, aspectRatio) {
      let picked = "";
      try {
        const pref = String(modelPreference || "nano-banana-2-lite").toLowerCase();
        const order = pref.includes("pro")
          ? [/nano\s*banana\s*pro/i, /nano\s*banana\s*2\s*lite/i, /nano\s*banana\s*2/i, /nano\s*banana/i]
          : pref.includes("2") && !pref.includes("lite")
            ? [/nano\s*banana\s*2(?!\s*lite)/i, /nano\s*banana\s*2\s*lite/i, /nano\s*banana/i]
            : [/nano\s*banana\s*2\s*lite/i, /nano\s*banana\s*2/i, /nano\s*banana/i];
        const aspectRe =
          aspectRatio === "9:16"
            ? /\b(9:16|portrait|vertical)\b/i
            : aspectRatio === "16:9"
              ? /\b(16:9|landscape|widescreen)\b/i
              : aspectRatio === "1:1"
                ? /\b(1:1|square)\b/i
                : aspectRatio === "3:4"
                  ? /\b(3:4|portrait)\b/i
                  : null;
        const existing = findClickable(/nano\s*banana/i);
        if (existing) picked = normText(existing);
        const triggers = Array.from(document.querySelectorAll('button[aria-haspopup], [role="combobox"], button')).filter(
          (el) =>
            isVisible(el) &&
            !el.disabled &&
            normText(el).length < 48 &&
            /\b(nano\s*banana|imagen|veo|model|settings|tune|aspect|16:9|9:16|1:1|landscape|portrait)\b/i.test(normText(el)),
        );
        for (const t of triggers.slice(0, 3)) {
          const txt = normText(t);
          if (order[0].test(txt) && (!aspectRe || aspectRe.test(txt))) continue;
          t.click();
          await sleep(300);
          for (const re of order) {
            const opt = findClickable(re);
            if (opt && opt !== t) {
              picked = normText(opt);
              if (!isSelected(opt)) {
                opt.click();
                await sleep(250);
              }
              break;
            }
          }
          if (aspectRe) {
            const aOpt = findClickable(aspectRe);
            if (aOpt && aOpt !== t && !isSelected(aOpt)) {
              aOpt.click();
              await sleep(220);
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

    function findGenerateButton() {
      return (
        Array.from(document.querySelectorAll("button"))
          .filter((b) => isVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true")
          .find((b) => /\b(generate|create|send|arrow_forward|buat|kirim)\b/i.test(normText(b)) && !/\bnew project\b/i.test(normText(b))) ||
        null
      );
    }

    async function attachFiles(inputEl, dataUrls) {
      if (!Array.isArray(dataUrls) || dataUrls.length === 0) return "none";
      const files = dataUrls.slice(0, 3).map((u, i) => dataUrlToFile(u, `nmcgen_flow_${i + 1}.jpg`)).filter(Boolean);
      if (files.length === 0) return "none";

      const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter((i) => !i.disabled);
      if (inputs.length > 0) {
        if (inputs.length >= files.length) {
          for (let i = 0; i < files.length; i++) {
            const dt = new DataTransfer();
            dt.items.add(files[i]);
            inputs[i].files = dt.files;
            inputs[i].dispatchEvent(new Event("change", { bubbles: true }));
            await sleep(700);
          }
          return "file-input-slots";
        }
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        inputs[0].files = dt.files;
        inputs[0].dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(900);
        return "file-input";
      }

      if (inputEl) {
        inputEl.focus();
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        inputEl.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
        await sleep(900);
        return "paste";
      }
      return "none";
    }

    function setPromptValue(el, value) {
      el.focus();
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return;
      }
      el.textContent = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    }

    async function runFlowJob(action, payload) {
      const promptEl = await ensureFlowProjectOpen();
      if (!promptEl) {
        return { ok: false, error: "Kolom prompt Google Flow tidak ditemukan. Buka proyek Flow (mode Image · Nano Banana) terlebih dahulu." };
      }

      if (action === "GENERATE_VIDEO_JOB") {
        const frames = Array.isArray(payload.frames) ? payload.frames : [];
        await trySelectMode("video", frames.length > 0);
        await clearPromptAttachments(promptEl);
        const beforeVids = new Set(
          Array.from(document.querySelectorAll("video"))
            .map((v) => v.currentSrc || v.src || v.querySelector("source")?.src || "")
            .filter(Boolean),
        );
        const refAttachMethod = await attachFiles(promptEl, frames);
        setPromptValue(promptEl, String(payload.prompt || "").trim());
        await sleep(400);
        const btn = findGenerateButton();
        if (btn) btn.click();
        else promptEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

        const deadline = Date.now() + Math.max(60_000, Math.min(540_000, Number(payload.timeoutMs) || 420_000));
        while (Date.now() < deadline) {
          await sleep(2000);
          const vids = Array.from(document.querySelectorAll("video")).filter((v) => {
            const src = v.currentSrc || v.src || v.querySelector("source")?.src || "";
            return Boolean(src) && !beforeVids.has(src);
          });
          if (vids.length > 0) {
            const v = vids[vids.length - 1];
            const src = v.currentSrc || v.src || v.querySelector("source")?.src || "";
            await sleep(1500);
            const fetched = src.startsWith("data:video/")
              ? { dataUrl: src, mimeType: "video/mp4" }
              : await gmFetchAsDataUrl(src, "video/mp4");
            return {
              ok: true,
              videoDataUrl: fetched.dataUrl,
              mimeType: fetched.mimeType || "video/mp4",
              src,
              width: v.videoWidth || undefined,
              height: v.videoHeight || undefined,
              durationMs: Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : undefined,
              refAttachMethod,
              usedModel: "google-flow-veo",
            };
          }
        }
        return { ok: false, code: "TIMEOUT", error: "Google Flow tidak menghasilkan video dalam batas waktu." };
      }

      // Image job on Flow (Nano Banana)
      await trySelectMode("image", false);
      const pickedModel = await trySelectNanoBananaAndAspect(payload.modelPreference, payload.aspectRatio);
      const usedModel = pickedModel ? pickedModel.toLowerCase().replace(/\s+/g, "-") : "nano-banana-2-lite";

      await clearPromptAttachments(promptEl);
      const beforeImgs = new Set(
        Array.from(document.querySelectorAll("img"))
          .map((i) => i.currentSrc || i.src || "")
          .filter(Boolean),
      );
      await attachFiles(promptEl, payload.referenceImages || []);
      setPromptValue(promptEl, String(payload.prompt || "").trim());
      await sleep(350);
      const btn = findGenerateButton();
      if (btn) btn.click();
      else promptEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));

      const deadline = Date.now() + Math.max(30_000, Math.min(220_000, Number(payload.timeoutMs) || 150_000));
      while (Date.now() < deadline) {
        await sleep(1200);
        const imgs = Array.from(document.querySelectorAll("img")).filter((img) => {
          const src = img.currentSrc || img.src || "";
          const rect = img.getBoundingClientRect();
          return (
            src &&
            !beforeImgs.has(src) &&
            img.complete &&
            img.naturalWidth >= 256 &&
            img.naturalHeight >= 256 &&
            !(rect.width > 0 && rect.width < 96 && rect.height > 0 && rect.height < 96) &&
            !/\/a\/|photo\.jpg|=s(24|32|48|64|72|96)\b|avatar|favicon|emoji/i.test(src)
          );
        });
        if (imgs.length > 0) {
          await sleep(1400);
          const latest = imgs[imgs.length - 1];
          const src = latest.currentSrc || latest.src || "";
          if (src.startsWith("data:image/")) {
            return { ok: true, image: src, usedModel };
          }
          const captured = tryCanvasCapture(latest);
          if (captured) return { ok: true, image: captured, usedModel };
          const fetched = await gmFetchAsDataUrl(src, "image/png");
          return { ok: true, image: fetched.dataUrl, usedModel };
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
