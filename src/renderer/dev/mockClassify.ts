/*
  The mock's copy of the website's rules for apps and sites (docs/API.md "How chatting is decided"): the built-in word
  lists, whole-word matching, and the app-or-site key. Only the mock uses it; the real decision is the website's.
*/
import type { AppCategory, AppRule } from '../../shared/api';

export const BUILT_IN_CHAT = [
  'fanvue', 'onlyfans', 'fansly', 'infloww', 'creatorhero', 'creator hero', 'supercreator', 'onlymonster', 'only monster',
  'loyalfans', 'manyvids', 'justfor.fans', 'justforfans', 'fancentro', 'mym.fans', 'fanfix', '4based', 'fanhouse',
  'admireme', 'unfiltrd', 'fanplace', 'slushy', 'fanspicy', 'chatpersona',
];

export const BUILT_IN_OTHER = [
  'youtube', 'netflix', 'tiktok', 'facebook', 'instagram', 'twitter', 'reddit', 'twitch', 'kick.com', 'spotify', 'disney+',
  'hbo max', 'prime video', 'hulu', 'crunchyroll', 'bilibili', '9gag', 'shopee', 'lazada', 'temu', 'aliexpress', 'amazon',
  'ebay', 'steam', 'epic games', 'roblox', 'minecraft', 'valorant', 'league of legends', 'dota', 'mobile legends',
  'genshin', 'fortnite', 'chess.com', 'messenger', 'whatsapp', 'telegram', 'viber', 'discord', 'snapchat', 'wechat', 'viu',
  'iwanttfc', 'pinterest', 'tinder', 'bumble', 'chatterops',
];

/** A word or name matched whole: "line" doesn't match "online". */
export function matchesWord(text: string, pattern: string): boolean {
  const p = pattern.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${p}($|[^a-z0-9])`).test(text);
}

export interface Category {
  category: AppCategory | 'unlisted';
  source: 'rule' | 'built-in' | 'unlisted';
  ruleId: number | null;
  matched: string | null;
}

export function categorize(app: string | null, title: string | null, rules: AppRule[]): Category {
  const text = `${app ?? ''} ${title ?? ''}`.toLowerCase();
  const byLength = [...rules].sort((a, b) => b.pattern.length - a.pattern.length);
  for (const rule of byLength) {
    if (matchesWord(text, rule.pattern)) return { category: rule.category, source: 'rule', ruleId: rule.id, matched: rule.pattern };
  }
  for (const word of BUILT_IN_CHAT) if (matchesWord(text, word)) return { category: 'chat', source: 'built-in', ruleId: null, matched: word };
  for (const word of BUILT_IN_OTHER) if (matchesWord(text, word)) return { category: 'other', source: 'built-in', ruleId: null, matched: word };
  return { category: 'unlisted', source: 'unlisted', ruleId: null, matched: null };
}

const BROWSER_APP = /^(google chrome|chrome|microsoft edge|edge|firefox|mozilla firefox|safari|brave|brave browser|opera|vivaldi|arc|chromium)$/i;
const BROWSER_SUFFIX = /\s+[-—–]\s+(google chrome|mozilla firefox|microsoft edge|brave|opera|vivaldi|chromium|safari)$/i;

/** The app-or-site key and label (docs/API.md "App or site key"). */
export function appKey(app: string | null, title: string | null): { key: string; label: string; kind: 'app' | 'site' } | null {
  if (!app) return null;
  if (BROWSER_APP.test(app.trim()) && title) {
    const rest = title.replace(BROWSER_SUFFIX, '').replace(/^\(\d+\)\s*/, '').replace(/\s+and \d+ more pages?$/i, '').trim();
    const parts = rest.split(/\s+(?:\||-|—|–|·|•)\s+/);
    const last = (parts[parts.length - 1] ?? '').trim();
    const label = last && last.length <= 40 ? last : rest.slice(0, 40);
    return { key: `site:${label.toLowerCase()}`, label, kind: 'site' };
  }
  return { key: `app:${app.toLowerCase()}`, label: app, kind: 'app' };
}
