import { useSyncExternalStore } from "react";
import { DICTS } from "./i18n-dicts";

export type LocaleCode = "zh-CN" | "en" | "ja" | "ko" | "zh-TW";
export type LocalePreference = "system" | LocaleCode;

export interface LocaleOption {
  id: LocalePreference;
  nativeLabel: string;
  labelKey: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { id: "system", nativeLabel: "System", labelKey: "跟随系统" },
  { id: "zh-CN", nativeLabel: "简体中文", labelKey: "简体中文" },
  { id: "zh-TW", nativeLabel: "繁體中文", labelKey: "繁體中文" },
  { id: "en", nativeLabel: "English", labelKey: "English" },
  { id: "ja", nativeLabel: "日本語", labelKey: "日本語" },
  { id: "ko", nativeLabel: "한국어", labelKey: "한국어" },
];

export function isLocalePreference(value: unknown): value is LocalePreference {
  return (
    value === "system" ||
    value === "zh-CN" ||
    value === "zh-TW" ||
    value === "en" ||
    value === "ja" ||
    value === "ko"
  );
}

export function detectSystemLocale(): LocaleCode {
  try {
    const nav =
      typeof navigator !== "undefined"
        ? (navigator.languages?.[0] ?? navigator.language ?? "")
        : "";
    const tag = (
      nav ||
      Intl.DateTimeFormat().resolvedOptions().locale ||
      "zh-CN"
    ).toLowerCase();
    if (tag.startsWith("zh")) {
      if (
        tag.includes("tw") ||
        tag.includes("hk") ||
        tag.includes("mo") ||
        tag.includes("hant")
      ) {
        return "zh-TW";
      }
      return "zh-CN";
    }
    if (tag.startsWith("ja")) return "ja";
    if (tag.startsWith("ko")) return "ko";
    if (tag.startsWith("en")) return "en";
    return "en";
  } catch {
    return "zh-CN";
  }
}

export function resolveLocale(pref: LocalePreference): LocaleCode {
  if (pref === "system") return detectSystemLocale();
  return pref;
}

let currentPref: LocalePreference = "system";
let currentResolved: LocaleCode = detectSystemLocale();
const listeners = new Set<() => void>();

export function getLocalePreference(): LocalePreference {
  return currentPref;
}

export function getResolvedLocale(): LocaleCode {
  return currentResolved;
}

export function setLocalePreference(pref: LocalePreference) {
  const nextPref: LocalePreference = isLocalePreference(pref) ? pref : "system";
  const nextResolved = resolveLocale(nextPref);
  if (nextPref === currentPref && nextResolved === currentResolved) return;
  currentPref = nextPref;
  currentResolved = nextResolved;
  if (typeof document !== "undefined") {
    document.documentElement.lang = nextResolved;
  }
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocale(): LocaleCode {
  return useSyncExternalStore(subscribe, getResolvedLocale, getResolvedLocale);
}

export function useLocalePreference(): LocalePreference {
  return useSyncExternalStore(
    subscribe,
    getLocalePreference,
    getLocalePreference,
  );
}

export function formatTemplate(
  template: string,
  params?: Record<string, string | number | undefined | null>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const val = params[key];
    return val === undefined || val === null ? match : String(val);
  });
}

export function t(
  key: string,
  params?: Record<string, string | number | undefined | null>,
): string {
  const locale = currentResolved;
  let text = key;
  if (locale !== "zh-CN") {
    const dict = DICTS[locale];
    text = dict?.[key] ?? DICTS.en?.[key] ?? key;
  }
  return formatTemplate(text, params);
}

export function useI18n() {
  const locale = useLocale();
  const pref = useLocalePreference();
  return { locale, pref, t, setLocale: setLocalePreference };
}

export function getIntlLocale(): string {
  switch (currentResolved) {
    case "zh-CN":
      return "zh-CN";
    case "zh-TW":
      return "zh-TW";
    case "ja":
      return "ja-JP";
    case "ko":
      return "ko-KR";
    default:
      return "en-US";
  }
}

export function localeDisplayName(pref: LocalePreference): string {
  if (pref === "system") {
    const resolved = resolveLocale("system");
    const native =
      LOCALE_OPTIONS.find((o) => o.id === resolved)?.nativeLabel ?? resolved;
    return `${t("跟随系统")} (${native})`;
  }
  return LOCALE_OPTIONS.find((o) => o.id === pref)?.nativeLabel ?? pref;
}
