// server.ts
import "dotenv/config";
import dns from "dns/promises";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

// src/utils/fontUtils.ts
function sanitizeFontFamily(raw) {
  return raw.trim().replace(/['"`<>\\;{}()]/g, "").replace(/\s+/g, " ").slice(0, 80);
}
function buildGoogleFontCssUrl(family) {
  const safe = sanitizeFontFamily(family);
  const encoded = encodeURIComponent(safe).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,700;1,400;1,700&subset=cyrillic,latin&display=swap`;
}
function buildGoogleFontSimpleCssUrl(family) {
  const safe = sanitizeFontFamily(family);
  const encoded = encodeURIComponent(safe).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`;
}
function hasCyrillicUnicodeRange(cssText) {
  return /\/\*\s*cyrillic(?:-ext)?\s*\*\//i.test(cssText) || /U\+0400|U\+0401|U\+0301|U\+04[0-9A-F]{2}/i.test(cssText);
}
function extractJsonObject(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
  }
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
    }
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}
function filterBlocksBySfxPreference(blocks, translateSfx) {
  if (translateSfx) return blocks;
  return blocks.filter((b) => b.type !== "sfx");
}

// src/utils/scraperParser.ts
var JUNK_PATH_PATTERNS = [
  /favicon/i,
  /apple-touch-icon/i,
  /\/icons?\//i,
  /\/logo/i,
  /logo[-_.]/i,
  /avatar/i,
  /gravatar/i,
  /emoji/i,
  /smilie/i,
  /sticker/i,
  /banner/i,
  /badge/i,
  /button/i,
  /spinner/i,
  /loading/i,
  /loader/i,
  /placeholder/i,
  /pixel\.gif/i,
  /1x1/i,
  /blank\./i,
  /discord/i,
  /patreon/i,
  /paypal/i,
  /ko-fi/i,
  /telegram/i,
  /doubleclick/i,
  /googlesyndication/i,
  /analytics/i,
  /ads?\//i,
  /\/promo/i,
  /\.svg(\?|$|#)/i,
  /\.ico(\?|$|#)/i,
  /thumb(nail)?s?\/(?:small|mini|xs)/i,
  /cover[-_.]?(small|thumb)/i
];
var BLOCKED_HOSTNAMES = /* @__PURE__ */ new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "0.0.0.0",
  "::1",
  "[::1]"
]);
var ALLOWED_IMAGE_MIME_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif"
]);
function isPrivateOrReservedIp(rawIp) {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (mapped.includes(".")) {
      return isPrivateOrReservedIp(mapped);
    }
  }
  if (ip.includes(":")) {
    if (ip === "::" || ip === "::1") return true;
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(ip)) return true;
    return false;
  }
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}
function validateExternalHttpUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443 \u043D\u0430 \u0433\u043B\u0430\u0432\u0443 \u043C\u0430\u043D\u0445\u0432\u044B." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u0441\u0441\u044B\u043B\u043A\u0430. \u0410\u0434\u0440\u0435\u0441 \u0434\u043E\u043B\u0436\u0435\u043D \u043D\u0430\u0447\u0438\u043D\u0430\u0442\u044C\u0441\u044F \u0441 https:// \u0438\u043B\u0438 http://" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u0441\u0441\u044B\u043B\u043A\u0438 http:// \u0438 https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "\u0421\u0441\u044B\u043B\u043A\u0438 \u0441 \u0432\u0441\u0442\u0440\u043E\u0435\u043D\u043D\u044B\u043C \u043B\u043E\u0433\u0438\u043D\u043E\u043C/\u043F\u0430\u0440\u043E\u043B\u0435\u043C \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, error: "\u0414\u043E\u0441\u0442\u0443\u043F \u043A \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u043C \u0438 \u0441\u043B\u0443\u0436\u0435\u0431\u043D\u044B\u043C \u0430\u0434\u0440\u0435\u0441\u0430\u043C \u0437\u0430\u043F\u0440\u0435\u0449\u0451\u043D." };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: "\u0414\u043E\u0441\u0442\u0443\u043F \u043A \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u043C \u0438 \u043F\u0440\u0438\u0432\u0430\u0442\u043D\u044B\u043C IP-\u0430\u0434\u0440\u0435\u0441\u0430\u043C \u0437\u0430\u043F\u0440\u0435\u0449\u0451\u043D." };
    }
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { ok: false, error: "\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 \u0430\u0434\u0440\u0435\u0441\u0430 \u0441\u0430\u0439\u0442\u0430." };
  }
  return { ok: true, url: parsed };
}
function isAllowedImageContentType(rawContentType) {
  if (!rawContentType) return false;
  const mime = rawContentType.split(";")[0].trim().toLowerCase();
  return ALLOWED_IMAGE_MIME_TYPES.has(mime);
}
function parseChapterIdFromMangaDexUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!/(^|\.)mangadex\.org$/i.test(u.hostname)) return null;
    const match = u.pathname.match(/\/chapter\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}
function decodeHtmlEntities(input) {
  return input.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}
function extractAttribute(tag, attrName) {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(regex);
  if (!match) return null;
  const raw = match[1] ?? match[2] ?? match[3] ?? "";
  return decodeHtmlEntities(raw.trim());
}
function pickBestSrcFromSrcset(srcset) {
  const parts = srcset.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  let bestUrl = "";
  let bestScore = -1;
  for (const part of parts) {
    const tokens = part.split(/\s+/);
    const url = tokens[0];
    if (!url) continue;
    const descriptor = tokens[1] || "";
    let score = 0;
    if (descriptor.endsWith("w")) {
      score = parseFloat(descriptor) || 0;
    } else if (descriptor.endsWith("x")) {
      score = (parseFloat(descriptor) || 1) * 1e3;
    } else {
      score = 1;
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl || null;
}
function unescapeJsonUrl(raw) {
  return raw.replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/\\u002f/gi, "/").replace(/\\u003a/gi, ":").replace(/\\u003d/gi, "=").replace(/\\u003f/gi, "?").trim();
}
function resolveCandidateUrl(raw, baseUrl) {
  const cleaned = unescapeJsonUrl(decodeHtmlEntities(raw)).trim();
  if (!cleaned) return null;
  if (cleaned.startsWith("data:") || cleaned.startsWith("blob:") || cleaned.startsWith("javascript:")) {
    return null;
  }
  try {
    const resolved = cleaned.startsWith("//") ? new URL(`https:${cleaned}`) : new URL(cleaned, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    return resolved.toString();
  } catch {
    return null;
  }
}
function isLikelyJunkImageUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const full = `${u.hostname}${u.pathname}${u.search}`;
    for (const pattern of JUNK_PATH_PATTERNS) {
      if (pattern.test(full)) return true;
    }
    const wParam = Number(u.searchParams.get("w") || u.searchParams.get("width") || 0);
    const hParam = Number(u.searchParams.get("h") || u.searchParams.get("height") || 0);
    if (wParam > 0 && wParam < 200 || hParam > 0 && hParam < 200) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}
function hasImageExtension(urlStr) {
  try {
    const u = new URL(urlStr);
    return /\.(jpe?g|png|webp|avif|gif)$/i.test(u.pathname);
  } catch {
    return false;
  }
}
function deriveFileNameFromUrl(urlStr, index, totalDigits = 3) {
  const pad = String(index + 1).padStart(totalDigits, "0");
  try {
    const u = new URL(urlStr);
    const base = u.pathname.split("/").pop() || "";
    const extMatch = base.match(/\.(jpe?g|png|webp|avif|gif)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
    const stem = base.replace(/\.(jpe?g|png|webp|avif|gif)$/i, "").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 32);
    return stem ? `${pad}_${stem}.${ext}` : `page_${pad}.${ext}`;
  } catch {
    return `page_${pad}.jpg`;
  }
}
function extractPageTitleFromHtml(html) {
  const ogMatch = html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["'][^>]*>/i) || html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["'][^>]*>/i);
  if (ogMatch && ogMatch[1]) {
    return decodeHtmlEntities(ogMatch[1]).replace(/\s+/g, " ").trim();
  }
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    return decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim();
  }
  return "";
}
function detectAntiBotChallenge(html, status) {
  const lower = html.toLowerCase();
  if ((status === 403 || status === 503 || status === 429) && (lower.includes("cloudflare") || lower.includes("cf-browser-verification") || lower.includes("challenge-platform") || lower.includes("ddos-guard") || lower.includes("just a moment") || lower.includes("attention required"))) {
    return true;
  }
  if (lower.includes("__cf_chl_opt") || lower.includes("cf-challenge-running")) {
    return true;
  }
  return false;
}
function extractImagesFromHtml(html, baseUrl, options) {
  const seen = /* @__PURE__ */ new Set();
  const rawList = [];
  const pushUrl = (raw, sourceKind) => {
    if (!raw) return;
    const resolved = resolveCandidateUrl(raw, baseUrl);
    if (!resolved) return;
    if (seen.has(resolved)) return;
    if (isLikelyJunkImageUrl(resolved)) return;
    if (!options?.includeUnknownExt && sourceKind === "script-json" && !hasImageExtension(resolved)) {
      return;
    }
    seen.add(resolved);
    rawList.push({ url: resolved, sourceKind });
  };
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags) {
    const dataAttrs = [
      "data-full-url",
      "data-original",
      "data-lazy-src",
      "data-src",
      "data-url",
      "data-echo",
      "data-image",
      "data-pagespeed-lazy-src"
    ];
    let foundLazy = false;
    for (const attr of dataAttrs) {
      const val = extractAttribute(tag, attr);
      if (val && !val.startsWith("data:")) {
        pushUrl(val, "data-attr");
        foundLazy = true;
        break;
      }
    }
    if (!foundLazy) {
      const srcset = extractAttribute(tag, "data-srcset") || extractAttribute(tag, "srcset");
      if (srcset) {
        const best = pickBestSrcFromSrcset(srcset);
        if (best) {
          pushUrl(best, "srcset");
          continue;
        }
      }
      const src = extractAttribute(tag, "src");
      if (src) pushUrl(src, "img");
    }
  }
  const sourceTags = html.match(/<source\b[^>]*>/gi) || [];
  for (const tag of sourceTags) {
    const srcset = extractAttribute(tag, "data-srcset") || extractAttribute(tag, "srcset");
    if (srcset) {
      const best = pickBestSrcFromSrcset(srcset);
      if (best) pushUrl(best, "srcset");
    }
  }
  if (rawList.length < 3) {
    const scripts = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
    const jsonUrlRegex = /https?:\/\/[^"'<>\s\\)]+\.(?:jpe?g|png|webp|avif)(?:\?[^"'<>\s\\)]*)?/gi;
    for (const script of scripts) {
      const normalizedScript = unescapeJsonUrl(script);
      const matches = normalizedScript.match(jsonUrlRegex) || [];
      for (const m of matches) {
        pushUrl(m, "script-json");
      }
    }
  }
  const digits = Math.max(3, String(rawList.length).length);
  return rawList.map((item, idx) => ({
    id: `scan-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
    index: idx,
    url: item.url,
    fileName: deriveFileNameFromUrl(item.url, idx, digits),
    sourceKind: item.sourceKind,
    selected: true
  }));
}
function inferChapterMetaFromTitleAndUrl(rawTitle, rawUrl) {
  const cleanedTitle = rawTitle.replace(/\s*[|–—•·]\s*(читать.*|read.*|онлайн.*|online.*|mangadex|remanga|mangalib|webtoons?.*)$/i, "").replace(/\bчитать\s+онлайн\b/gi, "").replace(/\bread\s+online\b/gi, "").replace(/\s+/g, " ").trim();
  let chapterNumber = "";
  const chTitleMatch = cleanedTitle.match(/(?:глава|гл\.?|chapter|chap\.?|ch\.?|ep\.?|эпизод)\s*[-:#]?\s*(\d+(?:\.\d+)?)/i) || cleanedTitle.match(/#\s*(\d+(?:\.\d+)?)/);
  if (chTitleMatch?.[1]) {
    chapterNumber = chTitleMatch[1];
  } else {
    const chUrlMatch = rawUrl.match(/(?:chapter|ch|glava|v\d+[-_]c|ep)[-_/:]?(\d+(?:\.\d+)?)/i);
    if (chUrlMatch?.[1]) {
      chapterNumber = chUrlMatch[1];
    }
  }
  let seriesTitle = cleanedTitle.replace(/[-–—:|]?\s*(?:том|vol\.?|volume)\s*\d+\s*/gi, " ").replace(/[-–—:|]?\s*(?:глава|гл\.?|chapter|chap\.?|ch\.?|ep\.?|эпизод)\s*[-:#]?\s*\d+(?:\.\d+)?.*$/i, "").replace(/[-–—:|]\s*$/, "").replace(/\s+/g, " ").trim();
  if (!seriesTitle) {
    try {
      const u = new URL(rawUrl);
      const slug = u.pathname.split("/").filter((seg) => seg && !/^(read|manga|manhwa|chapter|ch|viewer|ru|en|comic|\d+)$/i.test(seg))[0];
      if (slug) {
        seriesTitle = decodeURIComponent(slug).replace(/[-_]+/g, " ").trim();
      }
    } catch {
    }
  }
  return {
    seriesTitle: seriesTitle || "\u041C\u0430\u043D\u0445\u0432\u0430",
    chapterNumber: chapterNumber || "1"
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var IS_PROD = process.env.NODE_ENV === "production";
var ALLOWED_MODELS = [
  "gemini-helium",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen"
];
var MODEL_INFO = [
  {
    id: "gemini-helium",
    name: "Gemini Helium \u2014 \u0421\u0431\u0430\u043B\u0430\u043D\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u0430\u044F",
    description: "\u0422\u043E\u0447\u043D\u044B\u0439 OCR \u0434\u043B\u044F \u043F\u0443\u0437\u044B\u0440\u0435\u0439 \u0438 \u0444\u043E\u043D\u043E\u0432\u044B\u0445 \u043D\u0430\u0434\u043F\u0438\u0441\u0435\u0439, \u0435\u0441\u0442\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u044B\u0439 \u043F\u0435\u0440\u0435\u0432\u043E\u0434.",
    speedLabel: "\u0411\u044B\u0441\u0442\u0440\u043E"
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite \u2014 \u0421\u043A\u043E\u0440\u043E\u0441\u0442\u043D\u0430\u044F",
    description: "\u041C\u043E\u043B\u043D\u0438\u0435\u043D\u043E\u0441\u043D\u043E\u0435 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0432\u0430\u043D\u0438\u0435 \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u043E\u0432 \u0438 \u043F\u0430\u043A\u0435\u0442\u043D\u044B\u0439 \u0441\u043A\u0430\u043D \u0434\u043B\u0438\u043D\u043D\u044B\u0445 \u0433\u043B\u0430\u0432.",
    speedLabel: "\u041E\u0447\u0435\u043D\u044C \u0431\u044B\u0441\u0442\u0440\u043E"
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen \u2014 \u041B\u0438\u0442\u0435\u0440\u0430\u0442\u0443\u0440\u043D\u0430\u044F",
    description: "\u0413\u043B\u0443\u0431\u043E\u043A\u0438\u0439 \u043A\u043E\u043D\u0442\u0435\u043A\u0441\u0442, \u0430\u0434\u0430\u043F\u0442\u0430\u0446\u0438\u044F \u0438\u0434\u0438\u043E\u043C, \u0442\u043E\u0447\u043D\u043E\u0435 \u0441\u043E\u0431\u043B\u044E\u0434\u0435\u043D\u0438\u0435 \u0445\u0430\u0440\u0430\u043A\u0442\u0435\u0440\u043E\u0432 \u0438 \u0433\u043B\u043E\u0441\u0441\u0430\u0440\u0438\u044F.",
    speedLabel: "\u0413\u043B\u0443\u0431\u043E\u043A\u043E"
  }
];
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw Object.assign(
      new Error("\u041A\u043B\u044E\u0447 GEMINI_API_KEY \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D. \u0414\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u0435\u0433\u043E \u0432 \u043F\u0430\u043D\u0435\u043B\u0438 Settings > Secrets."),
      { statusCode: 503 }
    );
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function mapGeminiError(err) {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCode = typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number" ? err.statusCode : typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : 500;
  if (statusCode === 503 || raw.includes("GEMINI_API_KEY")) {
    return { status: 503, message: "\u041A\u043B\u044E\u0447 GEMINI_API_KEY \u043D\u0435 \u0437\u0430\u0434\u0430\u043D. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0430\u043D\u0435\u043B\u044C Settings > Secrets." };
  }
  if (raw.includes("API_KEY_INVALID") || raw.includes("PERMISSION_DENIED") || statusCode === 403) {
    return { status: 403, message: "\u041D\u0435\u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u0438\u043B\u0438 \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D\u043D\u044B\u0439 API-\u043A\u043B\u044E\u0447 Gemini. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 Settings > Secrets." };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || statusCode === 429) {
    return { status: 429, message: "\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D\u0430 \u043A\u0432\u043E\u0442\u0430 Gemini API. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u043C\u043E\u0434\u0435\u043B\u044C Flash Lite \u0438\u043B\u0438 \u043F\u043E\u0434\u043E\u0436\u0434\u0438\u0442\u0435 \u043C\u0438\u043D\u0443\u0442\u0443." };
  }
  return { status: statusCode >= 400 && statusCode < 600 ? statusCode : 500, message: `\u041E\u0448\u0438\u0431\u043A\u0430 \u043D\u0435\u0439\u0440\u043E\u0441\u0435\u0442\u0438: ${raw}` };
}
var GlossarySchema = z.array(
  z.object({
    source: z.string().min(1).max(160),
    target: z.string().min(1).max(160),
    category: z.string().max(40).optional(),
    note: z.string().max(240).optional()
  })
).max(200);
var ScanTranslateRequestSchema = z.object({
  imageBase64: z.string().min(16).max(2e7),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  sourceLang: z.enum(["auto", "ko", "ja", "en", "zh"]).default("auto"),
  targetLang: z.enum(["ru", "en", "uk"]).default("ru"),
  modelId: z.enum(ALLOWED_MODELS).default("gemini-helium"),
  readingDirection: z.enum(["ltr", "rtl"]).default("ltr"),
  tone: z.enum(["natural", "colloquial", "dramatic", "formal"]).default("natural"),
  translateSfx: z.boolean().default(true),
  glossary: GlossarySchema.optional().default([])
});
var RetranslateBlockRequestSchema = z.object({
  originalText: z.string().min(1).max(2e3),
  currentTranslation: z.string().max(2e3).optional().default(""),
  blockType: z.enum(["speech", "thought", "narration", "sfx", "sign"]).default("speech"),
  contextLines: z.array(z.string().max(400)).max(12).optional().default([]),
  targetLang: z.enum(["ru", "en", "uk"]).default("ru"),
  modelId: z.enum(ALLOWED_MODELS).default("gemini-helium"),
  tone: z.enum(["natural", "colloquial", "dramatic", "formal"]).default("natural"),
  instruction: z.string().max(300).optional().default(""),
  glossary: GlossarySchema.optional().default([])
});
var LANG_LABEL = {
  auto: "\u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0438 \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 (\u043A\u043E\u0440\u0435\u0439\u0441\u043A\u0438\u0439, \u044F\u043F\u043E\u043D\u0441\u043A\u0438\u0439, \u0430\u043D\u0433\u043B\u0438\u0439\u0441\u043A\u0438\u0439 \u0438\u043B\u0438 \u043A\u0438\u0442\u0430\u0439\u0441\u043A\u0438\u0439)",
  ko: "\u043A\u043E\u0440\u0435\u0439\u0441\u043A\u0438\u0439 (\u043C\u0430\u043D\u0445\u0432\u0430)",
  ja: "\u044F\u043F\u043E\u043D\u0441\u043A\u0438\u0439 (\u043C\u0430\u043D\u0433\u0430)",
  en: "\u0430\u043D\u0433\u043B\u0438\u0439\u0441\u043A\u0438\u0439",
  zh: "\u043A\u0438\u0442\u0430\u0439\u0441\u043A\u0438\u0439 (\u043C\u0430\u043D\u044C\u0445\u0443\u0430)",
  ru: "\u0440\u0443\u0441\u0441\u043A\u0438\u0439",
  uk: "\u0443\u043A\u0440\u0430\u0438\u043D\u0441\u043A\u0438\u0439"
};
var TONE_LABEL = {
  natural: "\u0436\u0438\u0432\u043E\u0439, \u0435\u0441\u0442\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u044B\u0439, \u043A\u0430\u043A \u0432 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u043E\u043C \u043E\u0444\u0438\u0446\u0438\u0430\u043B\u044C\u043D\u043E\u043C \u043F\u0435\u0440\u0435\u0432\u043E\u0434\u0435 \u043A\u043E\u043C\u0438\u043A\u0441\u043E\u0432",
  colloquial: "\u0440\u0430\u0437\u0433\u043E\u0432\u043E\u0440\u043D\u044B\u0439, \u043B\u0435\u0433\u043A\u0438\u0439, \u0441 \u0443\u043C\u0435\u0441\u0442\u043D\u044B\u043C \u0441\u043B\u0435\u043D\u0433\u043E\u043C \u0434\u043B\u044F \u0441\u043E\u0432\u0440\u0435\u043C\u0435\u043D\u043D\u044B\u0445 \u0432\u0435\u0431\u0442\u0443\u043D\u043E\u0432",
  dramatic: "\u0432\u044B\u0440\u0430\u0437\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0439, \u043D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u043D\u044B\u0439 \u0438 \u0434\u0440\u0430\u043C\u0430\u0442\u0438\u0447\u043D\u044B\u0439",
  formal: "\u0441\u0434\u0435\u0440\u0436\u0430\u043D\u043D\u044B\u0439, \u043A\u043D\u0438\u0436\u043D\u044B\u0439, \u043B\u0438\u0442\u0435\u0440\u0430\u0442\u0443\u0440\u043D\u044B\u0439"
};
var app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "25mb" }));
app.get("/api/models", (_req, res) => {
  res.json({ models: MODEL_INFO });
});
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()) });
});
app.post("/api/scan-translate", async (req, res) => {
  const parsed = ScanTranslateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0437\u0430\u043F\u0440\u043E\u0441\u0430.", details: parsed.error.flatten() });
    return;
  }
  const {
    imageBase64,
    mimeType,
    sourceLang,
    targetLang,
    modelId,
    readingDirection,
    tone,
    translateSfx,
    glossary
  } = parsed.data;
  try {
    const ai = getGeminiClient();
    const glossarySection = glossary.length > 0 ? `
\u0413\u041B\u041E\u0421\u0421\u0410\u0420\u0418\u0419 (\u0441\u0442\u0440\u043E\u0433\u043E \u0441\u043E\u0431\u043B\u044E\u0434\u0430\u0439 \u044D\u0442\u0438 \u043F\u0435\u0440\u0435\u0432\u043E\u0434\u044B \u0442\u0435\u0440\u043C\u0438\u043D\u043E\u0432 \u0438 \u0438\u043C\u0435\u043D):
${glossary.map((g) => `- "${g.source}" -> "${g.target}"${g.note ? ` (${g.note})` : ""}`).join("\n")}` : "";
    const sfxTargetList = translateSfx ? "\u0440\u0435\u043F\u043B\u0438\u043A\u0438 \u0432 \u0431\u0430\u0431\u043B\u0430\u0445, \u043C\u044B\u0441\u043B\u0438, \u0430\u0432\u0442\u043E\u0440\u0441\u043A\u0438\u0439 \u0442\u0435\u043A\u0441\u0442, \u0432\u044B\u0432\u0435\u0441\u043A\u0438 \u0438 \u043A\u0440\u0443\u043F\u043D\u044B\u0435 \u0437\u0432\u0443\u043A\u043E\u0432\u044B\u0435 \u044D\u0444\u0444\u0435\u043A\u0442\u044B SFX" : "\u0440\u0435\u043F\u043B\u0438\u043A\u0438 \u0432 \u0431\u0430\u0431\u043B\u0430\u0445, \u043C\u044B\u0441\u043B\u0438, \u0430\u0432\u0442\u043E\u0440\u0441\u043A\u0438\u0439 \u0442\u0435\u043A\u0441\u0442 \u0438 \u0441\u043C\u044B\u0441\u043B\u043E\u0432\u044B\u0435 \u0432\u044B\u0432\u0435\u0441\u043A\u0438 (\u041F\u041E\u041B\u041D\u041E\u0421\u0422\u042C\u042E \u041F\u0420\u041E\u041F\u0423\u0421\u041A\u0410\u042F \u0437\u0432\u0443\u043A\u043E\u0432\u044B\u0435 \u044D\u0444\u0444\u0435\u043A\u0442\u044B SFX)";
    const sfxRuleLine = translateSfx ? "7. \u0414\u043B\u044F \u0437\u0432\u0443\u043A\u043E\u0432 (sfx) \u043F\u043E\u0434\u0431\u0438\u0440\u0430\u0439 \u0432\u044B\u0440\u0430\u0437\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u0440\u0443\u0441\u0441\u043A\u0438\u0439 \u044D\u043A\u0432\u0438\u0432\u0430\u043B\u0435\u043D\u0442 (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440: \u0412\u0416\u0423\u0425, \u0422\u0420\u0415\u0421\u041A, \u0411\u0410\u041C, \u0428\u0415\u041B\u0415\u0421\u0422)." : "7. \u0417\u0432\u0443\u043A\u043E\u0432\u044B\u0435 \u044D\u0444\u0444\u0435\u043A\u0442\u044B \u0438 \u043E\u043D\u043E\u043C\u0430\u0442\u043E\u043F\u0435\u044E (sfx \u2014 \u0440\u0438\u0441\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u0437\u0432\u0443\u043A\u0438 \u0432\u0440\u043E\u0434\u0435 \u0432\u0436\u0443\u0445, \u0433\u0440\u043E\u0445\u043E\u0442, \u0448\u0430\u0433\u0438, \u0432\u0437\u0434\u043E\u0445\u0438 \u043D\u0430 \u0444\u043E\u043D\u0435) \u041D\u0415 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0432\u0430\u0439 \u0438 \u041D\u0415 \u0432\u043A\u043B\u044E\u0447\u0430\u0439 \u0432 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442, \u043E\u0441\u0442\u0430\u0432\u043B\u044F\u044F \u0438\u0445 \u043D\u0430 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u044C\u043D\u043E\u043C \u0430\u0440\u0442\u0435.";
    const systemInstruction = `\u0422\u044B \u2014 \u043E\u043F\u044B\u0442\u043D\u044B\u0439 \u0441\u0442\u0430\u0440\u0448\u0438\u0439 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440 \u0438 \u0442\u0430\u0439\u043F\u0441\u0435\u0442\u0442\u0435\u0440 \u0441\u043A\u0430\u043D\u043B\u0435\u0439\u0442\u0430 \u043C\u0430\u043D\u0433\u0438 \u0438 \u043C\u0430\u043D\u0445\u0432\u044B.
\u0422\u0432\u043E\u044F \u0437\u0430\u0434\u0430\u0447\u0430: \u0432\u043D\u0438\u043C\u0430\u0442\u0435\u043B\u044C\u043D\u043E \u043F\u0440\u043E\u0441\u043A\u0430\u043D\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B, \u043D\u0430\u0439\u0442\u0438 \u0412\u0421\u0415 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0435 \u0431\u043B\u043E\u043A\u0438 (${sfxTargetList}), \u0442\u043E\u0447\u043D\u043E \u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0438\u0442\u044C \u0438\u0445 \u043A\u043E\u043E\u0440\u0434\u0438\u043D\u0430\u0442\u044B \u0438 \u0432\u044B\u043F\u043E\u043B\u043D\u0438\u0442\u044C \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u044B\u0439 \u043F\u0435\u0440\u0435\u0432\u043E\u0434 \u043D\u0430 ${LANG_LABEL[targetLang]}.

\u041F\u0440\u0430\u0432\u0438\u043B\u0430:
1. \u041A\u043E\u043E\u0440\u0434\u0438\u043D\u0430\u0442\u044B box_2d \u0443\u043A\u0430\u0437\u044B\u0432\u0430\u0439 \u0441\u0442\u0440\u043E\u0433\u043E \u0432 \u0444\u043E\u0440\u043C\u0430\u0442\u0435 [ymin, xmin, ymax, xmax] \u0432 \u043D\u043E\u0440\u043C\u0430\u043B\u0438\u0437\u043E\u0432\u0430\u043D\u043D\u043E\u0439 \u0448\u043A\u0430\u043B\u0435 \u043E\u0442 0 \u0434\u043E 1000. \u0420\u0430\u043C\u043A\u0430 \u0434\u043E\u043B\u0436\u043D\u0430 \u043F\u043B\u043E\u0442\u043D\u043E \u043E\u0445\u0432\u0430\u0442\u044B\u0432\u0430\u0442\u044C \u0438\u043C\u0435\u043D\u043D\u043E \u0442\u0435\u043A\u0441\u0442 (\u0432\u043D\u0443\u0442\u0440\u0438 \u0431\u0430\u0431\u043B\u0430, \u043D\u0435 \u0437\u0430\u0445\u0432\u0430\u0442\u044B\u0432\u0430\u044F \u0441\u0430\u043C \u0447\u0435\u0440\u043D\u044B\u0439 \u043A\u043E\u043D\u0442\u0443\u0440 \u043F\u0443\u0437\u044B\u0440\u044F, \u0447\u0442\u043E\u0431\u044B \u0435\u0433\u043E \u0431\u044B\u043B\u043E \u0443\u0434\u043E\u0431\u043D\u043E \u043E\u0447\u0438\u0441\u0442\u0438\u0442\u044C).
2. \u0421\u0442\u0438\u043B\u044C \u043F\u0435\u0440\u0435\u0432\u043E\u0434\u0430: ${TONE_LABEL[tone]}. \u0422\u0435\u043A\u0441\u0442 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u043B\u0430\u043A\u043E\u043D\u0438\u0447\u043D\u044B\u043C, \u0447\u0442\u043E\u0431\u044B \u043A\u0440\u0430\u0441\u0438\u0432\u043E \u043F\u043E\u043C\u0435\u0449\u0430\u043B\u0441\u044F \u0432 \u043F\u0443\u0437\u044B\u0440\u044C.
3. \u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u044F\u0437\u044B\u043A: ${LANG_LABEL[sourceLang]}.
4. \u041F\u043E\u0440\u044F\u0434\u043E\u043A \u0447\u0442\u0435\u043D\u0438\u044F \u0431\u043B\u043E\u043A\u043E\u0432: ${readingDirection === "rtl" ? "\u0441\u043F\u0440\u0430\u0432\u0430 \u043D\u0430\u043B\u0435\u0432\u043E, \u0441\u0432\u0435\u0440\u0445\u0443 \u0432\u043D\u0438\u0437 (\u043C\u0430\u043D\u0433\u0430)" : "\u0441\u0432\u0435\u0440\u0445\u0443 \u0432\u043D\u0438\u0437, \u0441\u043B\u0435\u0432\u0430 \u043D\u0430\u043F\u0440\u0430\u0432\u043E (\u043C\u0430\u043D\u0445\u0432\u0430 / \u0432\u0435\u0431\u0442\u0443\u043D)"}.
5. \u0414\u043B\u044F \u043A\u0430\u0436\u0434\u043E\u0433\u043E \u0431\u043B\u043E\u043A\u0430 \u043E\u0446\u0435\u043D\u0438 estimatedBgHex \u2014 \u0434\u043E\u043C\u0438\u043D\u0438\u0440\u0443\u044E\u0449\u0438\u0439 \u0446\u0432\u0435\u0442 \u0444\u043E\u043D\u0430 \u043F\u043E\u0434 \u0442\u0435\u043A\u0441\u0442\u043E\u043C (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440 #FFFFFF \u0434\u043B\u044F \u0431\u0435\u043B\u043E\u0433\u043E \u043F\u0443\u0437\u044B\u0440\u044F \u0438\u043B\u0438 #121212 \u0434\u043B\u044F \u0447\u0435\u0440\u043D\u043E\u0433\u043E).
6. \u0414\u043B\u044F \u043A\u0430\u0436\u0434\u043E\u0433\u043E \u0431\u043B\u043E\u043A\u0430 \u0443\u043A\u0430\u0436\u0438 isLightText (true \u0435\u0441\u043B\u0438 \u0442\u0435\u043A\u0441\u0442 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0431\u0435\u043B\u044B\u043C/\u0441\u0432\u0435\u0442\u043B\u044B\u043C \u043D\u0430 \u0442\u0435\u043C\u043D\u043E\u043C \u0444\u043E\u043D\u0435, \u0438\u043D\u0430\u0447\u0435 false).
${sfxRuleLine}${glossarySection}`;
    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction: systemInstruction,
      input: [
        {
          type: "image",
          mime_type: mimeType,
          data: imageBase64
        },
        {
          type: "text",
          text: translateSfx ? "\u041D\u0430\u0439\u0434\u0438 \u0432\u0441\u0435 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0435 \u0431\u043B\u043E\u043A\u0438 \u043D\u0430 \u044D\u0442\u043E\u0439 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u043C\u0430\u043D\u0433\u0438/\u043C\u0430\u043D\u0445\u0432\u044B, \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0439 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B \u0438 \u043F\u0435\u0440\u0435\u0432\u0435\u0434\u0438 \u043A\u0430\u0436\u0434\u044B\u0439 \u0431\u043B\u043E\u043A. \u0412\u0435\u0440\u043D\u0438 \u0441\u0442\u0440\u043E\u0433\u043E JSON \u043F\u043E \u0437\u0430\u0434\u0430\u043D\u043D\u043E\u0439 \u0441\u0445\u0435\u043C\u0435." : "\u041D\u0430\u0439\u0434\u0438 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0435 \u0431\u043B\u043E\u043A\u0438 \u0434\u0438\u0430\u043B\u043E\u0433\u043E\u0432, \u043C\u044B\u0441\u043B\u0435\u0439, \u043D\u0430\u0440\u0440\u0430\u0442\u0438\u0432\u0430 \u0438 \u0432\u044B\u0432\u0435\u0441\u043E\u043A (\u0431\u0435\u0437 \u0437\u0432\u0443\u043A\u043E\u0432\u044B\u0445 \u044D\u0444\u0444\u0435\u043A\u0442\u043E\u0432 SFX), \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0439 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B \u0438 \u043F\u0435\u0440\u0435\u0432\u0435\u0434\u0438 \u0438\u0445. \u0412\u0435\u0440\u043D\u0438 \u0441\u0442\u0440\u043E\u0433\u043E JSON \u043F\u043E \u0437\u0430\u0434\u0430\u043D\u043D\u043E\u0439 \u0441\u0445\u0435\u043C\u0435."
        }
      ],
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            detectedLanguage: { type: "string", description: "\u041E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D\u043D\u044B\u0439 \u044F\u0437\u044B\u043A \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u0430 (ko, ja, en, zh \u0438\u043B\u0438 unknown)" },
            blocks: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  originalText: { type: "string" },
                  translatedText: { type: "string" },
                  type: { type: "string", enum: ["speech", "thought", "narration", "sfx", "sign"] },
                  box_2d: {
                    type: "array",
                    items: { type: "number" },
                    description: "[ymin, xmin, ymax, xmax] normalized 0..1000"
                  },
                  alignment: { type: "string", enum: ["left", "center", "right"] },
                  estimatedBgHex: { type: "string", description: "Hex color e.g. #FFFFFF" },
                  isLightText: { type: "boolean" },
                  notes: { type: "string" }
                },
                required: ["originalText", "translatedText", "type", "box_2d"]
              }
            }
          },
          required: ["detectedLanguage", "blocks"]
        }
      }
    });
    const rawText = interaction.output_text?.trim() || "{}";
    let json;
    try {
      json = JSON.parse(rawText);
    } catch {
      res.status(502).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u0442\u044C \u043E\u0442\u0432\u0435\u0442 \u043D\u0435\u0439\u0440\u043E\u0441\u0435\u0442\u0438. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0441\u043D\u043E\u0432\u0430 \u0438\u043B\u0438 \u0441\u043C\u0435\u043D\u0438\u0442\u0435 \u043C\u043E\u0434\u0435\u043B\u044C." });
      return;
    }
    const rawBlocks = Array.isArray(json.blocks) ? json.blocks : [];
    const safeBlocks = rawBlocks.map((item) => {
      if (!item || typeof item !== "object") return null;
      const b = item;
      const coords = Array.isArray(b.box_2d) ? b.box_2d.map(Number) : [];
      if (coords.length !== 4 || coords.some((n) => !Number.isFinite(n))) return null;
      const ymin = Math.max(0, Math.min(990, Math.min(coords[0], coords[2])));
      const xmin = Math.max(0, Math.min(990, Math.min(coords[1], coords[3])));
      const ymax = Math.max(ymin + 15, Math.min(1e3, Math.max(coords[0], coords[2])));
      const xmax = Math.max(xmin + 15, Math.min(1e3, Math.max(coords[1], coords[3])));
      const rawBg = typeof b.estimatedBgHex === "string" && /^#[0-9a-fA-F]{6}$/.test(b.estimatedBgHex) ? b.estimatedBgHex : "#FFFFFF";
      const validTypes = ["speech", "thought", "narration", "sfx", "sign"];
      const blockType = typeof b.type === "string" && validTypes.includes(b.type) ? b.type : "speech";
      const validAlign = ["left", "center", "right"];
      const alignment = typeof b.alignment === "string" && validAlign.includes(b.alignment) ? b.alignment : "center";
      return {
        originalText: typeof b.originalText === "string" ? b.originalText.trim() : "",
        translatedText: typeof b.translatedText === "string" ? b.translatedText.trim() : "",
        type: blockType,
        box: { ymin, xmin, ymax, xmax },
        alignment,
        estimatedBgHex: rawBg,
        isLightText: Boolean(b.isLightText),
        notes: typeof b.notes === "string" ? b.notes.trim() : ""
      };
    }).filter((x) => x !== null && Boolean(x.originalText || x.translatedText));
    const filteredBlocks = filterBlocksBySfxPreference(safeBlocks, translateSfx);
    res.json({
      modelUsed: modelId,
      detectedLanguage: typeof json.detectedLanguage === "string" ? json.detectedLanguage : sourceLang,
      blocks: filteredBlocks
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});
app.post("/api/retranslate-block", async (req, res) => {
  const parsed = RetranslateBlockRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u0431\u043B\u043E\u043A\u0430.", details: parsed.error.flatten() });
    return;
  }
  const { originalText, currentTranslation, blockType, contextLines, targetLang, modelId, tone, instruction, glossary } = parsed.data;
  try {
    const ai = getGeminiClient();
    const glossarySection = glossary.length > 0 ? `
\u0413\u043B\u043E\u0441\u0441\u0430\u0440\u0438\u0439:
${glossary.map((g) => `- "${g.source}" -> "${g.target}"`).join("\n")}` : "";
    const contextSection = contextLines.length > 0 ? `
\u0421\u043E\u0441\u0435\u0434\u043D\u0438\u0435 \u0440\u0435\u043F\u043B\u0438\u043A\u0438 \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u0434\u043B\u044F \u043A\u043E\u043D\u0442\u0435\u043A\u0441\u0442\u0430:
${contextLines.map((l, i) => `${i + 1}. ${l}`).join("\n")}` : "";
    const prompt = `\u041F\u0435\u0440\u0435\u0432\u0435\u0434\u0438 \u0440\u0435\u043F\u043B\u0438\u043A\u0443 \u043A\u043E\u043C\u0438\u043A\u0441\u0430 (\u0442\u0438\u043F: ${blockType}) \u043D\u0430 ${LANG_LABEL[targetLang]}.
\u0421\u0442\u0438\u043B\u044C: ${TONE_LABEL[tone]}.
\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B: "${originalText}"
${currentTranslation ? `\u0422\u0435\u043A\u0443\u0449\u0438\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442 (\u0443\u043B\u0443\u0447\u0448\u0438 \u0435\u0433\u043E): "${currentTranslation}"` : ""}
${instruction ? `\u0414\u043E\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0435 \u043F\u043E\u0436\u0435\u043B\u0430\u043D\u0438\u0435 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0430: "${instruction}"` : ""}${contextSection}${glossarySection}

\u0412\u0435\u0440\u043D\u0438 \u043E\u0441\u043D\u043E\u0432\u043D\u043E\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442 \u0438 \u0435\u0449\u0435 2 \u0430\u043B\u044C\u0442\u0435\u0440\u043D\u0430\u0442\u0438\u0432\u043D\u044B\u0445 \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0445 \u0432\u0430\u0440\u0438\u0430\u043D\u0442\u0430 \u0434\u043B\u044F \u0442\u0430\u0439\u043F\u0441\u0435\u0442\u0442\u0435\u0440\u0430.`;
    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction: "\u0422\u044B \u043F\u0440\u043E\u0444\u0435\u0441\u0441\u0438\u043E\u043D\u0430\u043B\u044C\u043D\u044B\u0439 \u043F\u0435\u0440\u0435\u0432\u043E\u0434\u0447\u0438\u043A \u043C\u0430\u043D\u0433\u0438 \u0438 \u043C\u0430\u043D\u0445\u0432\u044B. \u0414\u0430\u0432\u0430\u0439 \u043B\u0430\u043A\u043E\u043D\u0438\u0447\u043D\u044B\u0435 \u0438 \u0432\u044B\u0440\u0430\u0437\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0435 \u043F\u0435\u0440\u0435\u0432\u043E\u0434\u044B, \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0435 \u0434\u043B\u044F \u0432\u0441\u0442\u0430\u0432\u043A\u0438 \u0432 \u043F\u0443\u0437\u044B\u0440\u044C.",
      input: prompt,
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            translatedText: { type: "string" },
            alternatives: {
              type: "array",
              items: { type: "string" }
            },
            note: { type: "string" }
          },
          required: ["translatedText", "alternatives"]
        }
      }
    });
    const rawText = interaction.output_text?.trim() || "{}";
    const json = JSON.parse(rawText);
    res.json({
      modelUsed: modelId,
      translatedText: typeof json.translatedText === "string" ? json.translatedText.trim() : currentTranslation,
      alternatives: Array.isArray(json.alternatives) ? json.alternatives.filter((s) => typeof s === "string" && s.trim().length > 0).slice(0, 3) : [],
      note: typeof json.note === "string" ? json.note.trim() : ""
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});
var MatchFontRequestSchema = z.object({
  imageBase64: z.string().min(16).max(12e6),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  blockType: z.enum(["speech", "thought", "narration", "sfx", "sign"]).default("speech"),
  originalText: z.string().max(500).optional().default(""),
  translatedText: z.string().max(500).optional().default(""),
  targetLang: z.enum(["ru", "en", "uk"]).default("ru"),
  modelId: z.enum(ALLOWED_MODELS).default("gemini-helium")
});
var VerifyFontRequestSchema = z.object({
  family: z.string().min(1).max(80)
});
async function fetchGoogleFontInfo(rawFamily) {
  const family = sanitizeFontFamily(rawFamily);
  if (!family) {
    return { verified: false, family: "", hasCyrillic: false, cssUrl: "" };
  }
  const cssUrl = buildGoogleFontCssUrl(family);
  const simpleUrl = buildGoogleFontSimpleCssUrl(family);
  const browserUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  for (const url of [cssUrl, simpleUrl]) {
    const parsedUrl = new URL(url);
    if (parsedUrl.hostname !== "fonts.googleapis.com") {
      continue;
    }
    try {
      const resp = await fetch(parsedUrl.toString(), {
        headers: { "User-Agent": browserUa },
        signal: AbortSignal.timeout(8e3)
      });
      if (resp.ok) {
        const cssText = await resp.text();
        if (cssText.includes("@font-face")) {
          return {
            verified: true,
            family,
            hasCyrillic: hasCyrillicUnicodeRange(cssText),
            cssUrl: url,
            cssText
          };
        }
      }
    } catch {
    }
  }
  return { verified: false, family, hasCyrillic: false, cssUrl: "" };
}
app.post("/api/verify-font", async (req, res) => {
  const parsed = VerifyFontRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u043E\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0448\u0440\u0438\u0444\u0442\u0430." });
    return;
  }
  const info = await fetchGoogleFontInfo(parsed.data.family);
  if (!info.verified) {
    res.status(404).json({
      error: `\u0428\u0440\u0438\u0444\u0442 \xAB${sanitizeFontFamily(parsed.data.family)}\xBB \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u0432 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0435 Google Fonts.`
    });
    return;
  }
  res.json({
    ok: true,
    family: info.family,
    hasCyrillic: info.hasCyrillic,
    cssUrl: info.cssUrl
  });
});
app.get("/api/font-download", async (req, res) => {
  const rawFamily = typeof req.query.family === "string" ? req.query.family : "";
  const family = sanitizeFontFamily(rawFamily);
  if (!family || !/^[A-Za-z0-9 \-]+$/.test(family)) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u043E\u0435 \u0438\u043C\u044F \u0448\u0440\u0438\u0444\u0442\u0430." });
    return;
  }
  try {
    const cssUrl = new URL(buildGoogleFontSimpleCssUrl(family));
    if (cssUrl.hostname !== "fonts.googleapis.com") {
      res.status(400).json({ error: "\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u0448\u0440\u0438\u0444\u0442\u0430." });
      return;
    }
    const cssResp = await fetch(cssUrl.toString(), {
      headers: { "User-Agent": "InkShift-FontDownloader/1.0" },
      signal: AbortSignal.timeout(8e3)
    });
    if (!cssResp.ok) {
      res.status(404).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043D\u0430\u0439\u0442\u0438 \u0444\u0430\u0439\u043B \u0448\u0440\u0438\u0444\u0442\u0430 \u0432 Google Fonts." });
      return;
    }
    const cssText = await cssResp.text();
    const urlMatch = cssText.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.(?:ttf|woff2|otf))\)/i);
    if (!urlMatch || !urlMatch[1]) {
      res.status(404).json({ error: "\u041F\u0440\u044F\u043C\u043E\u0439 \u0444\u0430\u0439\u043B \u0448\u0440\u0438\u0444\u0442\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D." });
      return;
    }
    const fileUrl = new URL(urlMatch[1]);
    if (fileUrl.hostname !== "fonts.gstatic.com" || fileUrl.protocol !== "https:") {
      res.status(400).json({ error: "\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u0445\u043E\u0441\u0442 \u0444\u0430\u0439\u043B\u0430 \u0448\u0440\u0438\u0444\u0442\u0430." });
      return;
    }
    const fileResp = await fetch(fileUrl.toString(), { signal: AbortSignal.timeout(12e3) });
    if (!fileResp.ok) {
      res.status(502).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u0444\u0430\u0439\u043B \u0448\u0440\u0438\u0444\u0442\u0430." });
      return;
    }
    const ext = fileUrl.pathname.endsWith(".woff2") ? "woff2" : fileUrl.pathname.endsWith(".otf") ? "otf" : "ttf";
    const contentType = ext === "woff2" ? "font/woff2" : ext === "otf" ? "font/otf" : "font/ttf";
    const safeFileName = family.replace(/\s+/g, "_") + "." + ext;
    const buffer = Buffer.from(await fileResp.arrayBuffer());
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
    res.send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u043A\u0430\u0447\u0438\u0432\u0430\u043D\u0438\u044F \u0448\u0440\u0438\u0444\u0442\u0430.";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/match-font", async (req, res) => {
  const parsed = MatchFontRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u0431\u043B\u043E\u043A\u0430 \u0434\u043B\u044F \u043F\u043E\u0434\u0431\u043E\u0440\u0430 \u0448\u0440\u0438\u0444\u0442\u0430." });
    return;
  }
  const { imageBase64, mimeType, blockType, originalText, translatedText, targetLang, modelId } = parsed.data;
  try {
    const ai = getGeminiClient();
    const needCyrillic = targetLang === "ru" || targetLang === "uk";
    const prompt = `\u041F\u043E\u0441\u043C\u043E\u0442\u0440\u0438 \u043D\u0430 \u044D\u0442\u043E\u0442 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B \u043C\u0430\u043D\u0433\u0438/\u043C\u0430\u043D\u0445\u0432\u044B (\u0442\u0438\u043F \u0431\u043B\u043E\u043A\u0430: ${blockType}, \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B: "${originalText}", \u043F\u0435\u0440\u0435\u0432\u043E\u0434: "${translatedText}").
\u041F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u0443\u0439 \u0432\u0438\u0437\u0443\u0430\u043B\u044C\u043D\u044B\u0439 \u0441\u0442\u0438\u043B\u044C \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u0448\u0440\u0438\u0444\u0442\u0430 / \u043B\u0435\u0442\u0442\u0435\u0440\u0438\u043D\u0433\u0430: \u0442\u043E\u043B\u0449\u0438\u043D\u0430 \u0448\u0442\u0440\u0438\u0445\u0430, \u0437\u0430\u0441\u0435\u0447\u043A\u0438 (serif / sans-serif), \u043E\u043A\u0440\u0443\u0433\u043B\u043E\u0441\u0442\u044C, \u0440\u0443\u043A\u043E\u043F\u0438\u0441\u043D\u043E\u0441\u0442\u044C, \u043D\u0430\u043A\u043B\u043E\u043D, \u0448\u0438\u0440\u0438\u043D\u0430, \u043A\u043E\u043C\u0438\u043A\u0441\u043D\u044B\u0439 \u0438\u043B\u0438 \u0434\u0440\u0430\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u0445\u0430\u0440\u0430\u043A\u0442\u0435\u0440, \u0434\u0435\u043A\u043E\u0440\u0430\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u044C (\u0434\u043B\u044F SFX).

\u041D\u0430\u0439\u0434\u0438 \u0432 \u0438\u043D\u0442\u0435\u0440\u043D\u0435\u0442\u0435 \u0447\u0435\u0440\u0435\u0437 \u043F\u043E\u0438\u0441\u043A Google ${needCyrillic ? "\u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u0411\u0415\u0421\u041F\u041B\u0410\u0422\u041D\u042B\u0415 \u0448\u0440\u0438\u0444\u0442\u044B \u0438\u0437 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430 Google Fonts \u0421 \u041F\u041E\u0414\u0414\u0415\u0420\u0416\u041A\u041E\u0419 \u041A\u0418\u0420\u0418\u041B\u041B\u0418\u0426\u042B (Cyrillic)" : "\u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u0431\u0435\u0441\u043F\u043B\u0430\u0442\u043D\u044B\u0435 \u0448\u0440\u0438\u0444\u0442\u044B \u0438\u0437 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430 Google Fonts"}, \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u043E \u043F\u043E\u0445\u043E\u0436\u0438\u0435 \u043D\u0430 \u0441\u0442\u0438\u043B\u044C \u043B\u0435\u0442\u0442\u0435\u0440\u0438\u043D\u0433\u0430 \u043D\u0430 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0438!
\u041F\u0440\u0435\u0434\u043B\u043E\u0436\u0438 4\u20135 \u0420\u0410\u0417\u041D\u042B\u0425 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0439 \u0441\u0435\u043C\u0435\u0439\u0441\u0442\u0432 \u0438\u0437 Google Fonts (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440 \u0438\u0437 \u0441\u0442\u0438\u043B\u0435\u0439 \u0432\u0440\u043E\u0434\u0435: Neucha, Pangolin, Amatic SC, Kelly Slab, Russo One, Oswald, Rubik, Playfair Display, Cormorant Garamond, Marck Script, Lobster, Pacifico, Press Start 2P, Shantell Sans, Yanone Kaffeesatz, Cuprum, Sofia Sans Condensed, Dela Gothic One, Bellota, Alice, Poiret One, Seymour One, Prosto One, Kurale, El Messiri, Bad Script, Caveat, Comfortaa, Montserrat, Roboto Condensed).

\u0412\u0435\u0440\u043D\u0438 \u0421\u0422\u0420\u041E\u0413\u041E JSON-\u043E\u0431\u044A\u0435\u043A\u0442 \u0431\u0435\u0437 \u043B\u0438\u0448\u043D\u0435\u0433\u043E \u0442\u0435\u043A\u0441\u0442\u0430 (\u0432\u043D\u0443\u0442\u0440\u0438 markdown json \u0431\u043B\u043E\u043A\u0430 \u0438\u043B\u0438 \u0447\u0438\u0441\u0442\u044B\u0439 JSON):
{
  "visualAnalysis": "\u041A\u0440\u0430\u0442\u043A\u043E\u0435 \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u0435 \u0441\u0442\u0438\u043B\u044F \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u043B\u0435\u0442\u0442\u0435\u0440\u0438\u043D\u0433\u0430 \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C (1 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0435)",
  "candidates": [
    {
      "family": "\u0422\u043E\u0447\u043D\u043E\u0435 \u0430\u043D\u0433\u043B\u0438\u0439\u0441\u043A\u043E\u0435 \u0438\u043C\u044F \u0441\u0435\u043C\u0435\u0439\u0441\u0442\u0432\u0430 \u0432 Google Fonts",
      "category": "comic | sans | serif | handwriting | display",
      "reason": "\u041F\u043E\u0447\u0435\u043C\u0443 \u043F\u043E\u0434\u0445\u043E\u0434\u0438\u0442 (\u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C, \u043A\u0440\u0430\u0442\u043A\u043E)",
      "bold": true,
      "italic": false,
      "uppercase": true
    }
  ]
}`;
    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction: "\u0422\u044B \u044D\u043A\u0441\u043F\u0435\u0440\u0442 \u043F\u043E \u0442\u0438\u043F\u043E\u0433\u0440\u0430\u0444\u0438\u043A\u0435 \u043A\u043E\u043C\u0438\u043A\u0441\u043E\u0432, \u043C\u0430\u043D\u0433\u0438 \u0438 \u0432\u0435\u0431\u0442\u0443\u043D\u043E\u0432. \u041F\u043E\u0434\u0431\u0438\u0440\u0430\u0439 \u0442\u043E\u043B\u044C\u043A\u043E \u0440\u0435\u0430\u043B\u044C\u043D\u043E \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u044E\u0449\u0438\u0435 \u0431\u0435\u0441\u043F\u043B\u0430\u0442\u043D\u044B\u0435 \u0448\u0440\u0438\u0444\u0442\u044B \u0438\u0437 Google Fonts \u0441 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u043E\u0439 \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u044B (\u0435\u0441\u043B\u0438 \u044F\u0437\u044B\u043A \u0440\u0443\u0441\u0441\u043A\u0438\u0439 \u0438\u043B\u0438 \u0443\u043A\u0440\u0430\u0438\u043D\u0441\u043A\u0438\u0439).",
      input: [
        {
          type: "image",
          mime_type: mimeType,
          data: imageBase64
        },
        {
          type: "text",
          text: prompt
        }
      ],
      tools: [{ type: "google_search" }],
      store: false
    });
    const sources = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === "model_output") {
        for (const block of step.content ?? []) {
          if (block.type === "text") {
            for (const ann of block.annotations ?? []) {
              if (ann.type === "url_citation" && ann.url) {
                sources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }
    const parsedJson = extractJsonObject(interaction.output_text || "");
    const rawCandidates = Array.isArray(parsedJson?.candidates) ? parsedJson.candidates : [];
    const seen = /* @__PURE__ */ new Set();
    const uniqueCandidates = rawCandidates.map((c) => ({
      family: sanitizeFontFamily(String(c.family || "")),
      category: c.category === "serif" || c.category === "sans" || c.category === "handwriting" || c.category === "display" ? c.category : "comic",
      reason: typeof c.reason === "string" ? c.reason.trim() : "\u0411\u043B\u0438\u0437\u043E\u043A \u043F\u043E \u0445\u0430\u0440\u0430\u043A\u0442\u0435\u0440\u0443 \u0438 \u0432\u0435\u0441\u0443 \u0448\u0442\u0440\u0438\u0445\u0430",
      bold: Boolean(c.bold ?? true),
      italic: Boolean(c.italic ?? false),
      uppercase: Boolean(c.uppercase ?? (blockType === "speech" || blockType === "sfx"))
    })).filter((c) => {
      if (!c.family) return false;
      const k = c.family.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 6);
    const verifiedResults = await Promise.all(
      uniqueCandidates.map(async (c) => {
        const info = await fetchGoogleFontInfo(c.family);
        if (!info.verified) return null;
        if (needCyrillic && !info.hasCyrillic) return null;
        return {
          ...c,
          family: info.family,
          hasCyrillic: info.hasCyrillic,
          cssUrl: info.cssUrl,
          sourceUrl: `https://fonts.google.com/specimen/${encodeURIComponent(info.family).replace(/%20/g, "+")}`
        };
      })
    );
    const matches = verifiedResults.filter((x) => x !== null).slice(0, 4);
    if (matches.length === 0) {
      res.status(404).json({
        error: "\u041D\u0435\u0439\u0440\u043E\u0441\u0435\u0442\u044C \u043D\u0435 \u043D\u0430\u0448\u043B\u0430 \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0445 \u0448\u0440\u0438\u0444\u0442\u043E\u0432 \u0441 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u043E\u0439 \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u044B \u0432 Google Fonts. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0441\u043D\u043E\u0432\u0430."
      });
      return;
    }
    res.json({
      modelUsed: modelId,
      visualAnalysis: typeof parsedJson?.visualAnalysis === "string" ? parsedJson.visualAnalysis.trim() : "",
      matches,
      sources: sources.slice(0, 4)
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});
var SCRAPE_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
var MAX_HTML_BYTES = 8 * 1024 * 1024;
var MAX_IMAGE_BYTES = 20 * 1024 * 1024;
var MAX_REDIRECTS = 4;
async function assertSafePublicDestination(rawUrl) {
  const validated = validateExternalHttpUrl(rawUrl);
  if (!validated.ok) {
    throw Object.assign(new Error(validated.error), { statusCode: 400 });
  }
  const url = validated.url;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
  if (!isIpLiteral) {
    let records;
    try {
      records = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw Object.assign(new Error(`\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043D\u0430\u0439\u0442\u0438 \u0434\u043E\u043C\u0435\u043D \xAB${host}\xBB. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0440\u0430\u0432\u0438\u043B\u044C\u043D\u043E\u0441\u0442\u044C \u0441\u0441\u044B\u043B\u043A\u0438.`), {
        statusCode: 502
      });
    }
    if (!records || records.length === 0) {
      throw Object.assign(new Error(`\u0414\u043E\u043C\u0435\u043D \xAB${host}\xBB \u043D\u0435 \u0432\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u0442 IP-\u0430\u0434\u0440\u0435\u0441.`), { statusCode: 502 });
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw Object.assign(new Error("\u0414\u043E\u0441\u0442\u0443\u043F \u043A \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u043C \u0438 \u043F\u0440\u0438\u0432\u0430\u0442\u043D\u044B\u043C IP-\u0430\u0434\u0440\u0435\u0441\u0430\u043C \u0437\u0430\u043F\u0440\u0435\u0449\u0451\u043D."), {
          statusCode: 400
        });
      }
    }
  }
  return url;
}
async function safeFetchWithRedirects(rawUrl, init, timeoutMs = 15e3) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicDestination(currentUrl);
    const resp = await fetch(safeUrl.toString(), {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location");
      if (!location) {
        return { response: resp, finalUrl: safeUrl.toString() };
      }
      if (hop === MAX_REDIRECTS) {
        throw Object.assign(new Error("\u0421\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u043F\u0435\u0440\u0435\u043D\u0430\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0439 \u043F\u0440\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B."), {
          statusCode: 502
        });
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    return { response: resp, finalUrl: safeUrl.toString() };
  }
  throw Object.assign(new Error("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443."), { statusCode: 502 });
}
async function readResponseBytesWithLimit(resp, maxBytes) {
  const contentLength = Number(resp.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    throw Object.assign(new Error(`\u0424\u0430\u0439\u043B \u043F\u0440\u0435\u0432\u044B\u0448\u0430\u0435\u0442 \u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043B\u0438\u043C\u0438\u0442 (${Math.round(maxBytes / 1024 / 1024)} \u041C\u0411).`), {
      statusCode: 413
    });
  }
  if (!resp.body) {
    const arr = await resp.arrayBuffer();
    if (arr.byteLength > maxBytes) {
      throw Object.assign(new Error("\u0420\u0430\u0437\u043C\u0435\u0440 \u043E\u0442\u0432\u0435\u0442\u0430 \u043F\u0440\u0435\u0432\u044B\u0448\u0430\u0435\u0442 \u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043B\u0438\u043C\u0438\u0442."), { statusCode: 413 });
    }
    return Buffer.from(arr);
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw Object.assign(new Error("\u0420\u0430\u0437\u043C\u0435\u0440 \u043E\u0442\u0432\u0435\u0442\u0430 \u043F\u0440\u0435\u0432\u044B\u0448\u0430\u0435\u0442 \u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043B\u0438\u043C\u0438\u0442."), { statusCode: 413 });
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}
var ScrapeParseRequestSchema = z.object({
  url: z.string().min(4).max(2048),
  useDataSaver: z.boolean().optional().default(false)
});
var ScrapeImageRequestSchema = z.object({
  url: z.string().min(4).max(2048),
  referer: z.string().max(2048).optional()
});
async function fetchMangaDexChapter(chapterId, sourceUrl, useDataSaver) {
  const [metaResp, serverResp] = await Promise.all([
    fetch(`https://api.mangadex.org/chapter/${encodeURIComponent(chapterId)}?includes[]=manga`, {
      headers: { "User-Agent": "InkShift-ManhwaPDF/1.0", Accept: "application/json" },
      signal: AbortSignal.timeout(12e3)
    }),
    fetch(`https://api.mangadex.org/at-home/server/${encodeURIComponent(chapterId)}`, {
      headers: { "User-Agent": "InkShift-ManhwaPDF/1.0", Accept: "application/json" },
      signal: AbortSignal.timeout(12e3)
    })
  ]);
  if (!serverResp.ok) {
    throw Object.assign(
      new Error(`\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A \u0441\u043A\u0430\u043D\u043E\u0432 \u0438\u0437 MangaDex (HTTP ${serverResp.status}).`),
      { statusCode: serverResp.status === 404 ? 404 : 502 }
    );
  }
  const serverJson = await serverResp.json();
  const baseUrl = serverJson.baseUrl;
  const hash = serverJson.chapter?.hash;
  const list = useDataSaver && serverJson.chapter?.dataSaver?.length ? serverJson.chapter.dataSaver : serverJson.chapter?.data || [];
  const folder = useDataSaver && serverJson.chapter?.dataSaver?.length ? "data-saver" : "data";
  if (!baseUrl || !hash || list.length === 0) {
    throw Object.assign(new Error("\u0412 \u044D\u0442\u043E\u0439 \u0433\u043B\u0430\u0432\u0435 MangaDex \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B\u0445 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0439."), { statusCode: 404 });
  }
  let seriesTitle = "\u041C\u0430\u043D\u0445\u0432\u0430";
  let chapterNumber = "1";
  let pageTitle = "";
  if (metaResp.ok) {
    const metaJson = await metaResp.json();
    const chNum = metaJson.data?.attributes?.chapter;
    if (chNum) chapterNumber = String(chNum);
    const chTitle = metaJson.data?.attributes?.title || "";
    const mangaRel = metaJson.data?.relationships?.find((r) => r.type === "manga");
    const titles = mangaRel?.attributes?.title || {};
    const ruAlt = mangaRel?.attributes?.altTitles?.find((t) => t.ru)?.ru;
    seriesTitle = ruAlt || titles.ru || titles.en || Object.values(titles)[0] || "\u041C\u0430\u043D\u0445\u0432\u0430";
    pageTitle = chTitle ? `${seriesTitle} \u2014 \u0413\u043B\u0430\u0432\u0430 ${chapterNumber}: ${chTitle}` : `${seriesTitle} \u2014 \u0413\u043B\u0430\u0432\u0430 ${chapterNumber}`;
  }
  const digits = Math.max(3, String(list.length).length);
  const pages = list.map((file, idx) => {
    const imageUrl = `${baseUrl.replace(/\/$/, "")}/${folder}/${hash}/${file}`;
    return {
      id: `md-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
      index: idx,
      url: imageUrl,
      fileName: deriveFileNameFromUrl(imageUrl, idx, digits),
      sourceKind: "mangadex",
      selected: true
    };
  });
  return {
    sourceUrl,
    siteType: "mangadex",
    seriesTitle,
    chapterNumber,
    pageTitle: pageTitle || `${seriesTitle} \u2014 \u0413\u043B\u0430\u0432\u0430 ${chapterNumber}`,
    pages
  };
}
app.post("/api/scrape/parse", async (req, res) => {
  const parsed = ScrapeParseRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0443\u044E \u0441\u0441\u044B\u043B\u043A\u0443 \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443 \u0433\u043B\u0430\u0432\u044B." });
    return;
  }
  const { url: rawUrl, useDataSaver } = parsed.data;
  try {
    const safeUrl = await assertSafePublicDestination(rawUrl);
    const mangaDexId = parseChapterIdFromMangaDexUrl(safeUrl.toString());
    if (mangaDexId) {
      const result = await fetchMangaDexChapter(mangaDexId, safeUrl.toString(), useDataSaver);
      res.json(result);
      return;
    }
    const { response, finalUrl } = await safeFetchWithRedirects(safeUrl.toString(), {
      method: "GET",
      headers: {
        "User-Agent": SCRAPE_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        Referer: `${safeUrl.origin}/`
      }
    });
    const contentType = response.headers.get("content-type") || "";
    if (isAllowedImageContentType(contentType)) {
      const fileName = deriveFileNameFromUrl(finalUrl, 0, 3);
      res.json({
        sourceUrl: finalUrl,
        siteType: "html",
        seriesTitle: "\u041C\u0430\u043D\u0445\u0432\u0430",
        chapterNumber: "1",
        pageTitle: fileName,
        pages: [
          {
            id: `direct-1-${Math.random().toString(36).slice(2, 6)}`,
            index: 0,
            url: finalUrl,
            fileName,
            sourceKind: "img",
            selected: true
          }
        ]
      });
      return;
    }
    const bodyBuffer = await readResponseBytesWithLimit(response, MAX_HTML_BYTES);
    const html = bodyBuffer.toString("utf8");
    if (detectAntiBotChallenge(html, response.status)) {
      res.status(403).json({
        error: "\u0421\u0430\u0439\u0442 \u0437\u0430\u0449\u0438\u0449\u0451\u043D \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u043E\u0439 Cloudflare / \u0430\u043D\u0442\u0438\u0431\u043E\u0442\u043E\u043C. \u0412\u044B \u043C\u043E\u0436\u0435\u0442\u0435 \u0441\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0441\u044B\u043B\u043A\u0438 \u043D\u0430 \u0441\u043A\u0430\u043D\u044B \u0438\u043B\u0438 \u0438\u0441\u0445\u043E\u0434\u043D\u044B\u0439 HTML \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B \u0438 \u0432\u0441\u0442\u0430\u0432\u0438\u0442\u044C \u0438\u0445 \u0432 \u0440\u0435\u0436\u0438\u043C\u0435 \xAB\u0412\u0440\u0443\u0447\u043D\u0443\u044E / HTML\xBB."
      });
      return;
    }
    if (!response.ok) {
      res.status(response.status >= 400 && response.status < 600 ? response.status : 502).json({
        error: `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443 (HTTP ${response.status}). \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443 \u0438\u043B\u0438 \u0432\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u0441\u043A\u0430\u043D\u044B \u0432\u0440\u0443\u0447\u043D\u0443\u044E.`
      });
      return;
    }
    const pageTitle = extractPageTitleFromHtml(html);
    const meta = inferChapterMetaFromTitleAndUrl(pageTitle, finalUrl);
    const pages = extractImagesFromHtml(html, finalUrl);
    if (pages.length === 0) {
      res.status(422).json({
        error: "\u041D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0439 \u0441\u043A\u0430\u043D\u043E\u0432. \u0412\u043E\u0437\u043C\u043E\u0436\u043D\u043E, \u0441\u0430\u0439\u0442 \u043F\u043E\u0434\u0433\u0440\u0443\u0436\u0430\u0435\u0442 \u0433\u043B\u0430\u0432\u044B \u0447\u0435\u0440\u0435\u0437 JavaScript \u2014 \u0441\u043A\u043E\u043F\u0438\u0440\u0443\u0439\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0438 \u043D\u0430 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0438 \u0438\u043B\u0438 HTML-\u043A\u043E\u0434 \u0447\u0438\u0442\u0430\u043B\u043A\u0438 \u0432 \u0440\u0435\u0436\u0438\u043C \xAB\u0412\u0440\u0443\u0447\u043D\u0443\u044E / HTML\xBB."
      });
      return;
    }
    res.json({
      sourceUrl: finalUrl,
      siteType: "html",
      seriesTitle: meta.seriesTitle,
      chapterNumber: meta.chapterNumber,
      pageTitle: pageTitle || `${meta.seriesTitle} \u2014 \u0413\u043B\u0430\u0432\u0430 ${meta.chapterNumber}`,
      pages,
      warning: pages.length > 150 ? "\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043E\u0447\u0435\u043D\u044C \u043C\u043D\u043E\u0433\u043E \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0439 \u2014 \u043E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u043B\u0438\u0448\u043D\u0438\u0435 \u0438\u043A\u043E\u043D\u043A\u0438 \u0438\u043B\u0438 \u043E\u0431\u043B\u043E\u0436\u043A\u0438 \u043F\u0435\u0440\u0435\u0434 \u0441\u0431\u043E\u0440\u043A\u043E\u0439 PDF." : void 0
    });
  } catch (err) {
    const statusCode = typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number" ? err.statusCode : 500;
    const message = err instanceof Error ? err.message : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443.";
    res.status(statusCode).json({ error: message });
  }
});
async function fetchScrapedImageBinary(imageUrl, referer) {
  const safeImgUrl = await assertSafePublicDestination(imageUrl);
  let safeRefererOrigin = `${safeImgUrl.origin}/`;
  if (referer && referer.trim()) {
    const refCheck = validateExternalHttpUrl(referer);
    if (refCheck.ok) {
      safeRefererOrigin = refCheck.url.toString();
    }
  }
  const { response } = await safeFetchWithRedirects(
    safeImgUrl.toString(),
    {
      method: "GET",
      headers: {
        "User-Agent": SCRAPE_USER_AGENT,
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
        Referer: safeRefererOrigin
      }
    },
    18e3
  );
  if (!response.ok) {
    throw Object.assign(new Error(`\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u0441\u043A\u0430\u043D (HTTP ${response.status}).`), { statusCode: 502 });
  }
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!isAllowedImageContentType(contentType)) {
    throw Object.assign(new Error(`\u0421\u0435\u0440\u0432\u0435\u0440 \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0435 (${contentType || "\u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u0439 \u0442\u0438\u043F"}).`), {
      statusCode: 415
    });
  }
  const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES);
  const normalizedMime = contentType === "image/jpg" ? "image/jpeg" : contentType;
  return { buffer, mimeType: normalizedMime };
}
app.post("/api/scrape/image", async (req, res) => {
  const parsed = ScrapeImageRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0430\u0434\u0440\u0435\u0441 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u044F." });
    return;
  }
  try {
    const { buffer, mimeType } = await fetchScrapedImageBinary(parsed.data.url, parsed.data.referer);
    res.json({
      mimeType,
      bytes: buffer.byteLength,
      dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`
    });
  } catch (err) {
    const statusCode = typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number" ? err.statusCode : 500;
    const message = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u044F.";
    res.status(statusCode).json({ error: message });
  }
});
app.get("/api/scrape/image-proxy", async (req, res) => {
  const rawUrl = typeof req.query.url === "string" ? req.query.url : "";
  const rawReferer = typeof req.query.referer === "string" ? req.query.referer : void 0;
  if (!rawUrl) {
    res.status(400).json({ error: "\u041E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440 url." });
    return;
  }
  try {
    const { buffer, mimeType } = await fetchScrapedImageBinary(rawUrl, rawReferer);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(buffer);
  } catch (err) {
    const statusCode = typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number" ? err.statusCode : 502;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u043A\u0441\u0438 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u044F." });
  }
});
async function startServer() {
  if (!IS_PROD) {
    process.env.DISABLE_HMR = "true";
    app.get("/@vite/client", (_req, res) => {
      res.type("application/javascript; charset=utf-8").send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.resolve(distDir, "index.html"));
      });
    }
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`InkShift Studio server running on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
